// The claim both routes receive, and the evaluation both routes send.

package main

import (
	"encoding/json"
	"net/http"

	abusezero "github.com/abusezero/abusezero-go"
)

// The longest values the evaluation accepts for these fields, and the largest body the page posts.
const (
	claimIDLimit     = 128
	deviceTokenLimit = 4096
	userAgentLimit   = 512
	claimBodyLimit   = 16 << 10
)

// claimRequest is what the page posts: the claim ID it was given and the device token.
type claimRequest struct {
	ClaimID     string `json:"claim_id"`
	DeviceToken string `json:"device_token"`
}

// readClaim reads the posted claim. A claim the evaluation couldn't accept is refused before
// anything is granted.
func readClaim(w http.ResponseWriter, r *http.Request) (claimRequest, bool) {
	var body claimRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, claimBodyLimit)).Decode(&body); err != nil {
		return body, false
	}
	ok := body.ClaimID != "" && len(body.ClaimID) <= claimIDLimit &&
		body.DeviceToken != "" && len(body.DeviceToken) <= deviceTokenLimit
	return body, ok
}

// evaluationAttempt is what one claim sends: the idempotency key and the evaluation input. A claim
// keeps its first attempt and sends it on every retry.
type evaluationAttempt struct {
	IdempotencyKey string
	Input          abusezero.EvaluationsCreateInput
}

// newEvaluationAttempt builds the attempt from the request that carries the claim. It's built while
// that request is in hand, so a background job can send it later with the visitor's details instead
// of your server's.
func newEvaluationAttempt(r *http.Request, u user, claimID, deviceToken string) (evaluationAttempt, error) {
	// The incoming request, without its credential headers. Send it for every claim.
	incoming, err := abusezero.IncomingRequest(r.Method, appOrigin+r.URL.RequestURI(), r.Header)
	if err != nil {
		return evaluationAttempt{}, err
	}

	details := map[string]any{}
	// The visitor's address from your trusted proxy chain. Without one, the evaluation still runs.
	if ip := clientIP(r); ip != "" {
		details["ip"] = ip
	}
	if userAgent := r.Header.Get("User-Agent"); userAgent != "" {
		details["user_agent"] = truncate(userAgent, userAgentLimit)
	}

	return evaluationAttempt{
		// One key per claim, so a retry returns the original result instead of evaluating twice.
		IdempotencyKey: "evaluate:" + claimID,
		Input: abusezero.EvaluationsCreateInput{
			Benefit: benefitKey,
			ClaimID: claimID,
			Subject: abusezero.EvaluationsCreateInputSubject{
				ExternalID: abusezero.Some(u.ID),
				Email:      u.Email,
				// True only when your app has verified the address.
				EmailVerified: abusezero.Some(u.EmailVerified),
			},
			Context: abusezero.Some[any](details),
			// The token the page sent, unchanged: the one the AbuseZero browser SDK returned, whatever
			// its status, or unavailable:not_loaded when the script didn't load on the page.
			Identifiers: abusezero.Some(abusezero.EvaluationsCreateInputIdentifiers{DeviceToken: abusezero.Some(deviceToken)}),
			Request:     abusezero.Some(incoming),
		},
	}, nil
}

// truncate keeps at most limit characters.
func truncate(value string, limit int) string {
	characters := []rune(value)
	if len(characters) <= limit {
		return value
	}
	return string(characters[:limit])
}
