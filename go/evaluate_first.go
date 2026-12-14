// Evaluate first: AbuseZero evaluates the claim, and API credits are added only on allow. This is
// the pattern the AbuseZero docs recommend for credits.

package main

import (
	"log"
	"net/http"

	abusezero "github.com/abusezero/abusezero-go"
)

const (
	addedMessage    = "Your API credits are ready."
	tryAgainMessage = "Your credits couldn't be added right now. Try again in a minute."
	reloadMessage   = "Reload this page and try again."

	// A retried report sends the same body with the same key, so this text never changes.
	notGrantedReason = "The credit ledger couldn't add the credits."
)

func (a *app) evaluateFirst(w http.ResponseWriter, r *http.Request) {
	u := currentUser(r)

	// The claim ID comes back from the browser. Accept only one issued to this user, on the route
	// this claim started on.
	body, ok := readClaim(w, r)
	if !ok {
		writeMessage(w, http.StatusConflict, reloadMessage)
		return
	}
	c, ok := findClaim(body.ClaimID, u.ID, routeEvaluateFirst)
	if !ok {
		writeMessage(w, http.StatusConflict, reloadMessage)
		return
	}

	attempt, err := newEvaluationAttempt(r, u, c.ID, body.DeviceToken)
	if err != nil {
		writeMessage(w, http.StatusConflict, reloadMessage)
		return
	}
	// A retry must send the same idempotency key with the same body. A later submission can differ
	// from the first, so the route stores the first attempt and sends it every time.
	attempt = saveClaimAttempt(c, attempt)

	result, err := a.routeClient.Evaluate(r.Context(), attempt.Input,
		&abusezero.CallOptions{IdempotencyKey: attempt.IdempotencyKey})
	if err != nil {
		callFailed(w, c, err)
		return
	}
	evaluation, _ := result.(map[string]any)

	// Skipped: AbuseZero decided nothing, and the outage setting doesn't apply. New skip reasons can
	// appear, so handle every skip the same way. Nothing is added. The same key can return this skip
	// again, so the claim is released and the next page render issues a new claim ID.
	if evaluation["status"] == "skipped" {
		reason, _ := evaluation["reason"].(string)
		alertWorkspaceOwner(reason)
		releaseClaim(c)
		writeMessage(w, http.StatusServiceUnavailable, reloadMessage)
		return
	}

	// Local outage: AbuseZero couldn't be reached, and this client's "deny" setting answered. It
	// isn't a decision about the person, so test for it before reading result. Trying again sends
	// the stored key and body, and returns AbuseZero's own result.
	if evaluation["source"] == "local_outage" {
		failure, _ := evaluation["error"].(map[string]any)
		log.Printf("AbuseZero outage: claim=%s code=%v", c.ID, failure["code"])
		writeMessage(w, http.StatusServiceUnavailable, tryAgainMessage)
		return
	}

	// Deny: nothing is added. Act on result. The person sees one neutral message, and the reason code
	// is logged for your team.
	if evaluation["result"] != "allow" {
		logDenied(c.ID, evaluation)
		writeMessage(w, http.StatusForbidden, notAvailableMessage)
		return
	}

	// Allow: add the credits. This benefit uses assume_granted, so a grant needs no report.
	err = transaction(func(t *tx) error {
		_, err := grantCredits(t, u.ID, c.ID)
		return err
	})
	if err == nil {
		writeMessage(w, http.StatusOK, addedMessage)
		return
	}

	// A replayed allow can reach this point after an earlier attempt added the credits. Those credits
	// exist, so there's nothing to report.
	if creditStatus(c.ID) == creditsAdded {
		writeMessage(w, http.StatusOK, addedMessage)
		return
	}

	// The allow couldn't be delivered. Report not_granted, so the claim stops counting and the person
	// can claim again. The same key would return this allow again, so the claim is released and the
	// next page render issues a new claim ID.
	log.Printf("Credit grant failed: evaluation=%v claim=%s error=%v", evaluation["id"], c.ID, err)
	evaluationID, _ := evaluation["id"].(string)
	if _, err := reportOutcome(r.Context(), a.routeClient, evaluationID, "not_granted", notGrantedReason); err != nil {
		callFailed(w, c, err)
		return
	}
	releaseClaim(c)
	writeMessage(w, http.StatusServiceUnavailable, reloadMessage)
}

// callFailed answers a failed AbuseZero call. Nothing was added.
func callFailed(w http.ResponseWriter, c *claim, err error) {
	logCallError(c.ID, err)

	// Retryable errors include rate limits, which are always returned as errors, whatever the outage
	// setting. Only these keep the claim. Trying again sends the stored key and body, so nothing runs
	// twice.
	if retryable(err) {
		writeMessage(w, http.StatusServiceUnavailable, tryAgainMessage)
		return
	}

	// A non-retryable error, such as an invalid request. The stored body would fail the same way, so
	// the claim is released and the next page render issues a new claim ID.
	releaseClaim(c)
	writeMessage(w, http.StatusInternalServerError, reloadMessage)
}
