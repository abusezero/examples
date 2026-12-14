// The application: one page, the two claim routes and the webhook route, on net/http.

package main

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"html/template"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	abusezero "github.com/abusezero/abusezero-go"
)

//go:embed templates/claim_credits.html
var templates embed.FS

// app holds what every handler shares. main creates it once.
type app struct {
	routeClient    *abusezero.Client
	jobClient      *abusezero.Client
	page           *template.Template
	publishableKey string
	webhookSecrets []string
}

func main() {
	if appOrigin == "" {
		log.Fatal("Set APP_ORIGIN to the origin your app is served from.")
	}

	routeClient, err := newRouteClient()
	if err != nil {
		log.Fatalf("Couldn't create the route client: %v", err)
	}
	jobClient, err := newJobClient()
	if err != nil {
		log.Fatalf("Couldn't create the job client: %v", err)
	}

	a := &app{
		routeClient: routeClient,
		jobClient:   jobClient,
		page:        template.Must(template.ParseFS(templates, "templates/claim_credits.html")),
		// A publishable key is safe in page code. It can only send browser data.
		publishableKey: os.Getenv("ABUSEZERO_PUBLISHABLE_KEY"),
		// The endpoint's signing secret, and the previous one for 24 hours after a rotation.
		// VerifyWebhook skips a secret that isn't set.
		webhookSecrets: []string{os.Getenv("ABUSEZERO_WEBHOOK_SECRET"), os.Getenv("ABUSEZERO_WEBHOOK_SECRET_PREVIOUS")},
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /credits", a.claimCreditsPage)
	mux.HandleFunc("POST /api/credits/evaluate-first", a.evaluateFirst)
	mux.HandleFunc("POST /api/credits/grant-first", a.grantFirst)
	mux.HandleFunc("POST /webhooks/abusezero", a.receiveWebhook)

	server := &http.Server{Addr: ":8080", Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	stopped, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	<-stopped.Done()

	// Finish the requests in flight, then close both clients.
	shutdown, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdown); err != nil {
		log.Printf("Shutdown: %v", err)
	}
	routeClient.Close()
	jobClient.Close()
}

// claimCreditsPage renders the page where a signed-in person claims the API credits.
func (a *app) claimCreditsPage(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)

	// Your server issues the claim ID and renders it into the page, so the browser and your server
	// use the same one. A reloaded page gets the same claim ID until the claim is released.
	c := claimFor(u.ID)

	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	data := struct{ ClaimID, PublishableKey string }{c.ID, a.publishableKey}
	if err := a.page.Execute(w, data); err != nil {
		log.Printf("Page failed: %v", err)
	}
}

// writeMessage replies with the one message the page shows.
func writeMessage(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(map[string]string{"message": message}); err != nil {
		log.Printf("Reply failed: %v", err)
	}
}
