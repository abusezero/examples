// Creates the benefit both routes evaluate, and the webhook endpoint that receives its results. Do
// this once for each workspace. It needs a key with the operations:configuration scope. The routes
// and the job need only operations:general.

package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"

	abusezero "github.com/abusezero/abusezero-go"
)

// The benefit key the server evaluates with, as benefitKey in abusezero.go.
const benefitKey = "api_credits"

// Your app's webhook route, after the origin your app is served from.
const webhookPath = "/webhooks/abusezero"

// Where storeSigningSecret writes the endpoint's signing secret.
const signingSecretFile = "webhook-signing-secret"

func main() {
	if err := run(context.Background()); err != nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context) error {
	// The same origin the server reads. The endpoint's URL must be HTTPS on a public host name.
	origin := os.Getenv("APP_ORIGIN")
	if origin == "" {
		return errors.New("set APP_ORIGIN to the origin your app is served from")
	}

	client, err := abusezero.New(abusezero.Options{Key: os.Getenv("ABUSEZERO_SECRET_KEY"), Outage: "throw"})
	if err != nil {
		return err
	}
	defer client.Close()

	benefit, err := client.CreateBenefit(ctx, abusezero.BenefitsCreateInput{
		Name:           "API credits",
		Key:            benefitKey,
		PolicyKey:      "balanced",
		ProtectionMode: "protect",
		Config: abusezero.BenefitsCreateInputConfig{
			Eligibility: abusezero.Some[any](map[string]any{"kind": "once"}),
			// An allow always leads to a grant, so every allowed claim counts as granted at once and
			// the routes report only exceptions.
			OutcomeTracking: abusezero.Some("assume_granted"),
		},
	}, &abusezero.CallOptions{IdempotencyKey: "create-benefit-api-credits"})
	if err != nil {
		return fmt.Errorf("couldn't create the benefit: %w", err)
	}

	// The response's id stays in Extra as raw JSON, so decode it with encoding/json.
	var benefitID string
	if err := json.Unmarshal(benefit.Extra["id"], &benefitID); err != nil {
		return fmt.Errorf("couldn't read the benefit's ID: %w", err)
	}
	log.Printf("Created benefit %s.", benefitID)

	endpoint, err := client.CreateWebhookEndpoint(ctx, abusezero.WebhookEndpointsCreateInput{
		URL:    origin + webhookPath,
		Events: []string{"evaluation.completed"},
		// Limited to this benefit, so other benefits' events never reach this route.
		BenefitIDs: abusezero.Some([]string{benefitID}),
	}, &abusezero.CallOptions{IdempotencyKey: "create-webhook-endpoint-api-credits"})
	if err != nil {
		return fmt.Errorf("couldn't add the webhook endpoint: %w", err)
	}

	// The signing secret is returned once, in this response. Store it now, where your server reads
	// it as ABUSEZERO_WEBHOOK_SECRET. Reading it again later needs operations:management.
	if err := storeSigningSecret(endpoint.Secret); err != nil {
		return fmt.Errorf("couldn't store the signing secret of endpoint %v: %w", endpoint.ID, err)
	}
	log.Printf("Added webhook endpoint %v. Its signing secret is in %s.", endpoint.ID, signingSecretFile)
	return nil
}

// storeSigningSecret stands for your own secret store. It writes the secret to a new file that only
// your user can read, and never to the log. Move it into your secret store, then delete the file.
func storeSigningSecret(value string) error {
	file, err := os.OpenFile(signingSecretFile, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	if _, err := file.WriteString(value + "\n"); err != nil {
		file.Close()
		return err
	}
	return file.Close()
}
