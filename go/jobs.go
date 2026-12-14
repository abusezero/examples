// The background half of the grant-first pattern. Credits are already added, so this job evaluates
// the claim. Errors and skipped evaluations reach only this response, so the job handles them. The
// evaluation.completed webhook in webhooks.go applies allow and deny.

package main

import (
	"context"
	"errors"

	abusezero "github.com/abusezero/abusezero-go"
)

// creditsJob is everything the job needs, captured from the request that carried the claim.
type creditsJob struct {
	ClaimID string
	UserID  string
	// Stored with the job, so every run sends the same key and body.
	Attempt evaluationAttempt
}

// errLocalOutage runs the job again when a client answers locally during an outage.
var errLocalOutage = errors.New("AbuseZero couldn't be reached")

// evaluateCreditsJob sends the stored evaluation. When it returns an error, your queue runs the job
// again after its backoff.
func (a *app) evaluateCreditsJob(ctx context.Context, job creditsJob) error {
	result, err := a.jobClient.Evaluate(ctx, job.Attempt.Input,
		&abusezero.CallOptions{IdempotencyKey: job.Attempt.IdempotencyKey})
	if err != nil {
		logCallError(job.ClaimID, err)

		// Retryable errors run the same job again. It sends the stored key, so a retry never runs or
		// bills a second evaluation.
		var apiErr *abusezero.Error
		if !errors.As(err, &apiErr) || apiErr.Retryable {
			return err
		}

		// A non-retryable error, such as an invalid request. No result will arrive for this claim, so
		// take back what's unused and send the claim to your review.
		removeUnusedCredits(job.ClaimID)
		reviewClaim(job.ClaimID, apiErr.Code, apiErr.RequestID)
		return nil
	}
	evaluation, _ := result.(map[string]any)

	// Skipped: no allow or deny was decided, and the credits are already added. Decide in advance
	// what a skipped claim gets. This job keeps the credits and sends the claim to your review.
	if evaluation["status"] == "skipped" {
		reason, _ := evaluation["reason"].(string)
		alertWorkspaceOwner(reason)
		reviewClaim(job.ClaimID, "skipped:"+reason, "")
		return nil
	}

	// Only with outage "allow" or "deny". This client returns the error instead, so the branch stays
	// for a client whose setting changes later.
	if evaluation["source"] == "local_outage" {
		return errLocalOutage
	}

	// Allow and deny: the evaluation.completed event applies the result, in webhooks.go.
	return nil
}
