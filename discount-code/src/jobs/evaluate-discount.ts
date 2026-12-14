import { AbuseZeroError, type Evaluation } from "abusezero/server";
import { jobClient } from "../abusezero.js";
import {
  NOT_AVAILABLE_MESSAGE,
  TRY_AGAIN_MESSAGE,
  evaluateDiscount,
  startNewClaim,
  type DiscountClaim,
} from "../discount-claim.js";
import { reportGranted } from "./report-outcomes.js";
import {
  MAX_JOB_ATTEMPTS,
  alertWorkspaceOwner,
  findCart,
  findOrder,
  removeDiscount,
  retryLater,
  reviewClaim,
  transaction,
  type Cart,
} from "../stand-ins.js";

export type DiscountJob = { cartId: string; claim: DiscountClaim; attempts: number };

// Ends the payment hold. An unpaid cart loses the discount and reprices.
function takeBackDiscount(cart: Cart, notice: string): void {
  cart.evaluationPending = false;
  if (cart.status !== "open") return;
  removeDiscount(cart);
  cart.notice = notice;
}

function paidOrder(cart: Cart) {
  return cart.orderId ? findOrder(cart.orderId) : undefined;
}

function keepDiscount(cart: Cart, evaluationId: string): void {
  cart.evaluationPending = false;
  cart.evaluationId = evaluationId;

  // An open cart reports its outcome from routes/checkout.ts. An order paid while
  // the job was running has no report yet, so the job sends it.
  const order = paidOrder(cart);
  if (order) transaction((tx) => reportGranted(tx, order, evaluationId));
}

function onDeny(cart: Cart, evaluationId: string): void {
  // Payment waits for this job, so an order here is one your team took outside the
  // pay route. The discount was delivered, so record a grant after a deny. An unpaid
  // cart or a full-price order has nothing to report, because a denied evaluation has
  // no outcome.
  const order = cart.discount ? paidOrder(cart) : undefined;
  if (order) {
    transaction((tx) =>
      reportGranted(tx, order, evaluationId, "Order was paid before the result arrived."),
    );
  }

  // Report first and notify last, so the person hears once everything is saved.
  takeBackDiscount(cart, NOT_AVAILABLE_MESSAGE);
}

export async function evaluateDiscountJob(job: DiscountJob): Promise<void> {
  const cart = findCart(job.cartId);
  if (!cart) return;

  let evaluation: Evaluation;
  try {
    // Every run sends the stored key, so a retry never runs a second evaluation.
    evaluation = await evaluateDiscount(jobClient, job.claim);
  } catch (error) {
    if (!(error instanceof AbuseZeroError)) throw error;

    if (error.retryable && job.attempts < MAX_JOB_ATTEMPTS) {
      retryLater("evaluate-discount", { ...job, attempts: job.attempts + 1 });
      return;
    }

    // A retry can't fix this, or the attempts ran out. Without an answer, the job
    // takes the discount back so the person can still pay.
    await reviewClaim(job.claim.claimId, error.code, error.requestId);
    takeBackDiscount(cart, TRY_AGAIN_MESSAGE);
    startNewClaim(cart);
    return;
  }

  if ("status" in evaluation) {
    // AbuseZero decided nothing. Treat every skip reason the same way, including
    // ones this code doesn't know yet. The fallback here is no discount.
    await alertWorkspaceOwner(evaluation.reason);
    takeBackDiscount(cart, TRY_AGAIN_MESSAGE);
    startNewClaim(cart);
    return;
  }

  if (evaluation.source === "local_outage") {
    // Only a client with outage "allow" or "deny" returns this. The job's client
    // throws instead, so this stays a retry if the setting ever changes.
    retryLater("evaluate-discount", { ...job, attempts: job.attempts + 1 });
    return;
  }

  if (evaluation.result === "deny") {
    // The person sees one neutral message. Log the reason code for your team.
    console.info("Discount claim denied", {
      evaluationId: evaluation.id,
      reasonCode: evaluation.reason?.code,
    });
    onDeny(cart, evaluation.id);
    return;
  }

  keepDiscount(cart, evaluation.id);
}
