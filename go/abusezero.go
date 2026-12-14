// The AbuseZero Go SDK clients, and the helpers both routes, the job and the webhook share.

package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"os"

	abusezero "github.com/abusezero/abusezero-go"
)

// benefitKey is the benefit every evaluation names. cmd/setup creates it.
const benefitKey = "api_credits"

// appOrigin is the origin your app is served from, set in APP_ORIGIN. The incoming request sent
// with each evaluation uses it for an absolute URL, so the URL never comes from a header the
// visitor sent.
var appOrigin = os.Getenv("APP_ORIGIN")

// Two clients with one key, because the right outage behavior depends on who is waiting. main
// creates both when the server starts, reuses them for every request and closes them at shutdown.
// The secret key stays on your server.

// newRouteClient is for the evaluate-first route. A person is waiting, and API credits can be used
// up at once. With "deny", nothing is granted until AbuseZero answers.
func newRouteClient() (*abusezero.Client, error) {
	return abusezero.New(abusezero.Options{Key: os.Getenv("ABUSEZERO_SECRET_KEY"), Outage: "deny"})
}

// newJobClient is for background work. No one is waiting, so a job runs again instead of deciding
// the claim locally.
func newJobClient() (*abusezero.Client, error) {
	return abusezero.New(abusezero.Options{Key: os.Getenv("ABUSEZERO_SECRET_KEY"), Outage: "throw"})
}

// retryable says whether the same call, with the same idempotency key, can succeed later.
func retryable(err error) bool {
	var apiErr *abusezero.Error
	if errors.As(err, &apiErr) {
		return apiErr.Retryable
	}
	// context.Canceled: the call ended before AbuseZero answered. The same key is safe to send again.
	return true
}

// logCallError keeps the code and request ID of a failed call for your team. Include the request
// ID when you contact support.
func logCallError(claimID string, err error) {
	var apiErr *abusezero.Error
	if errors.As(err, &apiErr) {
		log.Printf("AbuseZero call failed: claim=%s code=%s status=%d retryable=%t request=%s",
			claimID, apiErr.Code, apiErr.Status, apiErr.Retryable, apiErr.RequestID)
		return
	}
	log.Printf("AbuseZero call failed: claim=%s error=%v", claimID, err)
}

// logDenied logs a denied claim for your team. The reason code says why. The person never sees it.
func logDenied(claimID string, evaluation map[string]any) {
	reason, _ := evaluation["reason"].(map[string]any)
	log.Printf("Claim denied: evaluation=%v claim=%s reason=%v", evaluation["id"], claimID, reason["code"])
}

// reportOutcome reports one outcome on an evaluation and returns the outcomes its conflicts list.
// The key is outcome:<evaluation id>:<outcome>, so reporting the same outcome again changes nothing.
func reportOutcome(ctx context.Context, client *abusezero.Client, evaluationID, outcome, reason string) ([]string, error) {
	report, err := client.Outcome(ctx,
		abusezero.OutcomesReportInput{Outcome: outcome, Reason: abusezero.Some(reason)},
		&abusezero.CallOptions{
			Path:           map[string]any{"id": evaluationID},
			IdempotencyKey: "outcome:" + evaluationID + ":" + outcome,
		})
	if err != nil {
		return nil, err
	}

	// conflicts stays in the report's Extra as raw JSON, so decode it with encoding/json.
	var conflicts []string
	if raw, ok := report.Extra["conflicts"]; ok {
		if err := json.Unmarshal(raw, &conflicts); err != nil {
			return nil, err
		}
	}
	return conflicts, nil
}
