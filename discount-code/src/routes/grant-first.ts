// The AbuseZero docs recommend evaluating first for promotional codes, because they
// can be used up at once. Prefer routes/evaluate-first.ts. This route shows the
// discount in the cart at once, and payment waits until the job has the result.

import express from "express";
import { RELOAD_MESSAGE, captureClaim } from "../discount-claim.js";
import type { DiscountJob } from "../jobs/evaluate-discount.js";
import {
  applyDiscount,
  cartView,
  currentUser,
  enqueue,
  findDiscountCode,
  openCart,
  transaction,
} from "../stand-ins.js";

export const grantFirstRoutes = express.Router();

grantFirstRoutes.post("/grant-first/discount", (req, res) => {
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
    (cart.claim && cart.claim.pattern !== "grant-first")
  ) {
    res.status(409).json(cartView(cart, RELOAD_MESSAGE));
    return;
  }

  // identifiers.device_token accepts up to 4,096 characters. The job sends it later,
  // so refuse a bad value before the discount shows.
  if (typeof deviceToken !== "string" || deviceToken.length > 4096) {
    res.status(422).json(cartView(cart, RELOAD_MESSAGE));
    return;
  }

  // A repeated Apply changes nothing, because this claim already has its job.
  if (cart.claim) {
    res.json(cartView(cart));
    return;
  }

  // Capture the request details now. The job runs on your server, where an address
  // read from the connection is your server's. The idempotency key is saved with
  // them, so every run of the job sends the same key.
  const claim = captureClaim(req, cart, user, deviceToken, "grant-first");
  const job: DiscountJob = { cartId: cart.id, claim, attempts: 0 };

  // Save the discount, the payment hold and the job together, so every discount in
  // a cart is evaluated. The job starts at once because the device token expires.
  transaction((tx) => {
    cart.claim = claim;
    cart.evaluationPending = true;
    applyDiscount(cart, discount);
    enqueue(tx, "evaluate-discount", job);
  });

  res.json(cartView(cart, "Discount applied."));
});
