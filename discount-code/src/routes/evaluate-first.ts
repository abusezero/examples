import express from "express";
import { AbuseZeroError, type Evaluation } from "abusezero/server";
import { routeClient } from "../abusezero.js";
import {
  NOT_AVAILABLE_MESSAGE,
  RELOAD_MESSAGE,
  TRY_AGAIN_MESSAGE,
  captureClaim,
  evaluateDiscount,
  startNewClaim,
} from "../discount-claim.js";
import { reportNotGranted } from "../jobs/report-outcomes.js";
import {
  alertWorkspaceOwner,
  applyDiscount,
  cartView,
  currentUser,
  findDiscountCode,
  openCart,
  reviewClaim,
  transaction,
} from "../stand-ins.js";

export const evaluateFirstRoutes = express.Router();

// Evaluate first, the recommended pattern: the discount is applied only on allow.
evaluateFirstRoutes.post("/evaluate-first/discount", async (req, res) => {
  const user = currentUser(req);
  const cart = openCart(user);
  const { claimId, code, deviceToken } = req.body as {
    claimId: string;
    code: string;
    deviceToken: string;
  };

  const discount = findDiscountCode(code);
  if (!discount) {
    res.status(422).json(cartView(cart, "That code isn't valid."));
    return;
  }

  // The page must send this cart's claim ID. A cart being paid can't change, and
  // one claim stays on one route.
  if (
    claimId !== cart.claimId ||
    cart.status !== "open" ||
    (cart.claim && cart.claim.pattern !== "evaluate-first")
  ) {
    res.status(409).json(cartView(cart, RELOAD_MESSAGE));
    return;
  }

  // Save the claim before the call. When the person presses Apply again, the route
  // sends the same idempotency key and body, and AbuseZero returns the original result.
  const claim = cart.claim ?? captureClaim(req, cart, user, deviceToken, "evaluate-first");
  cart.claim = claim;

  let evaluation: Evaluation;
  try {
    evaluation = await evaluateDiscount(routeClient, claim);
  } catch (error) {
    if (!(error instanceof AbuseZeroError)) throw error;
    console.error("AbuseZero request failed", {
      claimId: claim.claimId,
      code: error.code,
      requestId: error.requestId,
    });

    if (error.retryable) {
      // With outage "deny", a rate limit is the only retryable error thrown here.
      // Other retryable failures return as local_outage, below. The claim stays
      // saved, so the next try uses the same key and body.
      res.status(503).json(cartView(cart, TRY_AGAIN_MESSAGE));
      return;
    }

    // A retry can't fix this request. Your team reviews it, and a new claim keeps
    // the person from being stuck with it.
    await reviewClaim(claim.claimId, error.code, error.requestId);
    startNewClaim(cart);
    res.status(502).json(cartView(cart, TRY_AGAIN_MESSAGE));
    return;
  }

  if ("status" in evaluation) {
    // AbuseZero decided nothing. Treat every skip reason the same way, including
    // ones this code doesn't know yet. The fallback here is no discount.
    await alertWorkspaceOwner(evaluation.reason);
    startNewClaim(cart);
    res.status(503).json(cartView(cart, TRY_AGAIN_MESSAGE));
    return;
  }

  if (evaluation.source === "local_outage") {
    // AbuseZero couldn't be reached, so this result is the client's outage setting.
    // The claim stays saved, and the next try gets AbuseZero's own result.
    console.error("AbuseZero unreachable", {
      claimId: claim.claimId,
      code: evaluation.error.code,
      requestId: evaluation.error.requestId,
    });
    res.status(503).json(cartView(cart, TRY_AGAIN_MESSAGE));
    return;
  }

  if (evaluation.result === "deny") {
    // The person sees one neutral message. Log the reason code for your team.
    console.info("Discount claim denied", {
      evaluationId: evaluation.id,
      reasonCode: evaluation.reason?.code,
    });
    res.status(403).json(cartView(cart, NOT_AVAILABLE_MESSAGE));
    return;
  }

  // allow. The person may have canceled or paid while this call ran. That checkout
  // never got the discount, so the claim is released. A replayed allow on a cart
  // that already holds this evaluation changes nothing.
  const evaluationId = evaluation.id;
  if (cart.status !== "open") {
    if (cart.evaluationId !== evaluationId) {
      transaction((tx) =>
        reportNotGranted(tx, evaluationId, "Checkout ended before the discount was applied."),
      );
      startNewClaim(openCart(user));
    }
    res.status(409).json(cartView(openCart(user)));
    return;
  }

  // Apply the discount. The evaluation ID is kept for the outcome report, which
  // waits for the payment in routes/checkout.ts.
  applyDiscount(cart, discount);
  cart.evaluationId = evaluationId;
  res.json(cartView(cart, "Discount applied."));
});
