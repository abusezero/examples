// Receives AbuseZero webhooks, and applies each grant-first result. cmd/setup adds the endpoint for
// evaluation.completed, limited to this benefit.

package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	abusezero "github.com/abusezero/abusezero-go"
)

// The largest webhook body this route reads.
const maxWebhookBytes = 1 << 20

// A retried report sends the same body with the same key, so this text never changes.
const partlyUsedReason = "Some credits were used before the result arrived."

func (a *app) receiveWebhook(w http.ResponseWriter, r *http.Request) {
	// The signature covers the exact bytes AbuseZero sent, so read them before anything parses the
	// body.
	payload, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxWebhookBytes))
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	// VerifyWebhook checks the signature with the current and previous signing secrets, and refuses a
	// request more than 5 minutes old. It returns the event only when the request is from AbuseZero.
	event, err := abusezero.VerifyWebhook(payload, r.Header, a.webhookSecrets, 300*time.Second, time.Now())
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	// Reply within 10 seconds and do the work afterwards. Other event types get the same 2xx, because
	// new types can be added within v1.
	enqueue(nil, fmt.Sprint("handle-event:", event["id"]), func(ctx context.Context) error {
		return a.handleEvent(ctx, event)
	})
	w.WriteHeader(http.StatusNoContent)
}

func (a *app) handleEvent(ctx context.Context, event map[string]any) error {
	// A test event's data is a sample, so it never reaches your records.
	if event["test"] == true {
		return nil
	}

	// Delivery is at least once, and a repeat carries the same event ID.
	eventID, _ := event["id"].(string)
	if eventAlreadyHandled(eventID) {
		return nil
	}

	if event["type"] == "evaluation.completed" {
		evaluation, _ := event["data"].(map[string]any)
		if err := a.applyEvaluationResult(ctx, evaluation); err != nil {
			return err
		}
	}

	// Recorded after the work, so an event that fails partway runs again.
	markEventHandled(eventID)
	return nil
}

func (a *app) applyEvaluationResult(ctx context.Context, evaluation map[string]any) error {
	if evaluation["benefit"] != benefitKey {
		return nil
	}

	// Find the claim by the claim_id you sent. A claim with no job went through the evaluate-first
	// route, which already acted on its result.
	claimID, _ := evaluation["claim_id"].(string)
	job, ok := findCreditsJob(claimID)
	if !ok {
		return nil
	}

	// Allow: the credits stay. This benefit uses assume_granted, so there's nothing to report.
	if evaluation["result"] == "allow" {
		return nil
	}

	// Deny: act on result. The reason code is logged for your team.
	logDenied(claimID, evaluation)

	// Take back what you can. When every credit comes back, a denied evaluation has no outcome and
	// there's nothing to report.
	if fullyTakenBack := removeUnusedCredits(claimID); !fullyTakenBack {
		// Some credits were already spent, so the person kept part of the benefit. Record a grant after
		// a deny, so the claim counts in your claim history like any granted claim.
		evaluationID, _ := evaluation["id"].(string)
		conflicts, err := reportOutcome(ctx, a.jobClient, evaluationID, "granted", partlyUsedReason)
		if err != nil {
			logCallError(claimID, err)
			var apiErr *abusezero.Error
			if !errors.As(err, &apiErr) || apiErr.Retryable {
				return err
			}
			reviewClaim(claimID, apiErr.Code, apiErr.RequestID)
		}

		// Outcomes recorded in the meantime that share identifiers with this claim. Review each one
		// before you act on it.
		if len(conflicts) > 0 {
			reviewClaim(claimID, "conflicts:"+strings.Join(conflicts, ","), "")
		}
	}

	// Every step above is safe to run again, and the once key keeps the notice to one, so telling the
	// person comes last, with one neutral message.
	notifyUser(job.UserID, notAvailableMessage, "credits-denied:"+claimID)
	return nil
}
