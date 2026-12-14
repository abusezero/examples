// Grant first: API credits are added at once, and a background job evaluates the claim. The
// AbuseZero docs recommend evaluating first for credits, because they can be used up at once,
// before the job has the result. See evaluate_first.go for that pattern.
//
// The job in jobs.go handles errors and skipped evaluations. The evaluation.completed webhook in
// webhooks.go applies allow and deny.

package main

import (
	"context"
	"log"
	"net/http"
)

const alreadyClaimedMessage = "You've already claimed these credits."

func (a *app) grantFirst(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)

	// The claim ID comes back from the browser. Accept only one issued to this user, on the route
	// this claim started on. Credits are added before the job runs, so refuse anything the job
	// couldn't send first.
	body, ok := readClaim(w, r)
	if !ok {
		writeMessage(w, http.StatusConflict, reloadMessage)
		return
	}
	c, ok := findClaim(body.ClaimID, u.ID, routeGrantFirst)
	if !ok {
		writeMessage(w, http.StatusConflict, reloadMessage)
		return
	}

	// Capture everything the job needs now. The IP address, user agent and incoming request come
	// from this request. In the job, an address read from the connection would be your server's.
	attempt, err := newEvaluationAttempt(r, u, c.ID, body.DeviceToken)
	if err != nil {
		writeMessage(w, http.StatusConflict, reloadMessage)
		return
	}
	job := creditsJob{ClaimID: c.ID, UserID: u.ID, Attempt: attempt}

	// Save the grant and the job together, so every claim you grant is evaluated. The ledger adds
	// credits once per claim ID, so a resubmitted form adds no second grant and no second job. The
	// job starts as soon as the transaction commits, because the device token is short-lived.
	var added bool
	err = transaction(func(t *tx) error {
		var err error
		added, err = grantCredits(t, u.ID, c.ID)
		if err != nil || !added {
			return err
		}
		saveCreditsJob(t, job)
		enqueue(t, "evaluate-credits:"+c.ID, func(ctx context.Context) error {
			return a.evaluateCreditsJob(ctx, job)
		})
		return nil
	})
	if err != nil {
		// No evaluation has run yet, so there's nothing to report.
		log.Printf("Credit grant failed: claim=%s error=%v", c.ID, err)
		writeMessage(w, http.StatusServiceUnavailable, tryAgainMessage)
		return
	}
	if added {
		writeMessage(w, http.StatusOK, addedMessage)
		return
	}

	// A resubmitted form. If the webhook already took the credits back, show the same neutral
	// message as a deny.
	if creditStatus(c.ID) == creditsRemoved {
		writeMessage(w, http.StatusOK, notAvailableMessage)
		return
	}
	writeMessage(w, http.StatusOK, alreadyClaimedMessage)
}
