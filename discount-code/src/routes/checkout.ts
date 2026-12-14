import express from "express";
import {
  reportGranted,
  reportNotGranted,
  reportReversed,
} from "../jobs/report-outcomes.js";
import {
  beginPayment,
  beginRefund,
  cartTotal,
  cartView,
  createOrder,
  currentUser,
  findOrder,
  holdClaim,
  openCart,
  refundPayment,
  takePayment,
  transaction,
  type Cart,
} from "../stand-ins.js";

export const checkoutRoutes = express.Router();

// The cart the page reads. Its claimId is the one the browser passes to observe().
checkoutRoutes.get("/cart", (req, res) => {
  res.json(cartView(openCart(currentUser(req))));
});

checkoutRoutes.post("/checkout/pay", async (req, res) => {
  const cart = openCart(currentUser(req));
  const { cartId, expectedTotal } = req.body as { cartId: string; expectedTotal: number };

  // The total must match what the person saw, because a deny reprices the cart.
  // beginPayment moves the cart to paying in one step, and refuses while a
  // grant-first evaluation is pending, so a second click can't charge twice.
  if (cart.id !== cartId || expectedTotal !== cartTotal(cart) || !beginPayment(cart)) {
    res.status(409).json(cartView(cart));
    return;
  }

  // Your payment processor's own idempotency key, so a repeated charge request for
  // this attempt can't take a second payment.
  const payment = await takePayment(cart, `payment:${cart.id}:${cart.paymentAttempt}`);
  if (!payment.paid) {
    // The person can pay again, so there's nothing to report yet.
    cart.status = "open";
    res.status(402).json(cartView(cart, "Your payment didn't go through. Try another card."));
    return;
  }

  // Save the order and its report together, so a paid order is never left unreported.
  // A cart without an evaluation ID has no allowed claim to report, so it keeps its claim.
  transaction((tx) => {
    const order = createOrder(cart, payment.paymentId);
    if (cart.evaluationId) reportGranted(tx, order, cart.evaluationId);
    else holdClaim(cart);
  });

  res.json(cartView(cart, "Thanks. Your order is confirmed."));
});

// Call this for a canceled checkout, and from your own scheduled job for carts that
// have gone idle. A denied evaluation has no outcome, so only an allowed claim is
// reported. The report releases the claim, so the person can claim again, and any
// other claim passes to the next cart. A cart being paid, or still waiting for its
// job, can't be abandoned, so this returns false for one.
export function abandonCart(cart: Cart): boolean {
  if (cart.status !== "open" || cart.evaluationPending) return false;

  transaction((tx) => {
    cart.status = "abandoned";
    if (cart.evaluationId) {
      reportNotGranted(tx, cart.evaluationId, "Checkout abandoned before payment.");
    } else {
      holdClaim(cart);
    }
  });
  return true;
}

checkoutRoutes.post("/checkout/abandon", (req, res) => {
  const user = currentUser(req);
  const cart = openCart(user);

  if (!abandonCart(cart)) {
    res.status(409).json(cartView(cart, "Your checkout is still processing. Try again in a moment."));
    return;
  }

  // A claim ID changes only after an award or a release.
  res.json(cartView(openCart(user), "Your checkout was canceled."));
});

checkoutRoutes.post("/checkout/refund", async (req, res) => {
  const { orderId } = req.body as { orderId: string };
  const order = findOrder(orderId);
  if (!order || order.userId !== currentUser(req).id) {
    res.status(404).json({ refund: "not_found" });
    return;
  }

  // One atomic step, so a second request can't refund twice. The key gives your
  // payment processor the same protection.
  if (!beginRefund(order)) {
    res.json({ refund: "completed" });
    return;
  }

  const refund = await refundPayment(order, `refund:${order.id}`);
  if (!refund.refunded) {
    order.refunded = false;
    res.status(502).json({ refund: "failed" });
    return;
  }

  transaction((tx) => reportReversed(tx, order, "Refunded at the customer's request."));
  res.json({ refund: "completed" });
});
