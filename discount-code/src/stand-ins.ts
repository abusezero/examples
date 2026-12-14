// Everything in this file stands in for your own code: your sessions, database, job
// queue, payments and review process. It keeps state in memory so the AbuseZero calls
// in the other files stay in view. NOTES.md says what to replace each part with.

import { randomUUID } from "node:crypto";
import type { Request as ExpressRequest } from "express";
import type { DiscountClaim } from "./discount-claim.js";
import type { OutcomeReport } from "./jobs/report-outcomes.js";

// Your own sessions.

export type User = { id: string; email: string; emailVerified: boolean };

export function currentUser(_req: ExpressRequest): User {
  return { id: "user_4821", email: "buyer@example.com", emailVerified: true };
}

// The visitor's IP address from your trusted proxy chain. Express reports it as
// req.ip, using the "trust proxy" setting in server.ts.
export function clientIp(req: ExpressRequest): string | undefined {
  return req.ip;
}

// Your own catalog of discount codes.

export type DiscountCode = { code: string; percentOff: number };

const DISCOUNT_CODES: DiscountCode[] = [{ code: "LAUNCH", percentOff: 20 }];

export function findDiscountCode(code: string): DiscountCode | undefined {
  return DISCOUNT_CODES.find((entry) => entry.code === code.trim().toUpperCase());
}

// Your own database. One transaction saves its changes and starts its jobs together.

export type Cart = {
  id: string;
  userId: string;
  claimId: string;
  status: "open" | "paying" | "paid" | "abandoned";
  subtotal: number;
  discount: DiscountCode | null;
  evaluationPending: boolean;
  evaluationId: string | null;
  claim: DiscountClaim | null;
  carriedClaim: DiscountClaim | null;
  paymentAttempt: number;
  orderId: string | null;
  notice: string | null;
};

export type Order = {
  id: string;
  cartId: string;
  userId: string;
  paymentId: string;
  amount: number;
  evaluationId: string | null;
  grantReport: OutcomeReport | null;
  refunded: boolean;
};

export type Transaction = { afterCommit: (() => void)[] };

const carts = new Map<string, Cart>();
const orders = new Map<string, Order>();
const heldClaims = new Map<string, { claimId: string; claim: DiscountClaim | null }>();

export function transaction<Result>(work: (tx: Transaction) => Result): Result {
  const tx: Transaction = { afterCommit: [] };
  const result = work(tx);
  for (const start of tx.afterCommit) start();
  return result;
}

export function newClaimId(): string {
  return `discount_${randomUUID()}`;
}

// A cart that ends with no award and no release passes its claim to the user's next
// cart. In your claims table, this is one row per user and benefit.
export function holdClaim(cart: Cart): void {
  heldClaims.set(cart.userId, { claimId: cart.claimId, claim: cart.claim ?? cart.carriedClaim });
}

export function openCart(user: User): Cart {
  for (const cart of carts.values()) {
    if (cart.userId === user.id && (cart.status === "open" || cart.status === "paying")) {
      return cart;
    }
  }
  const held = heldClaims.get(user.id);
  heldClaims.delete(user.id);
  const cart: Cart = {
    id: `cart_${randomUUID()}`,
    userId: user.id,
    claimId: held?.claimId ?? newClaimId(),
    status: "open",
    subtotal: 12000,
    discount: null,
    evaluationPending: false,
    evaluationId: null,
    claim: null,
    carriedClaim: held?.claim ?? null,
    paymentAttempt: 0,
    orderId: null,
    notice: null,
  };
  carts.set(cart.id, cart);
  return cart;
}

// In your database, make this one atomic update that matches only an open cart with
// no evaluation pending.
export function beginPayment(cart: Cart): boolean {
  if (cart.status !== "open" || cart.evaluationPending) return false;
  cart.status = "paying";
  cart.paymentAttempt += 1;
  return true;
}

// In your database, make this one atomic update that matches only an unrefunded order.
export function beginRefund(order: Order): boolean {
  if (order.refunded) return false;
  order.refunded = true;
  return true;
}

export function findCart(cartId: string): Cart | undefined {
  return carts.get(cartId);
}

export function findOrder(orderId: string): Order | undefined {
  return orders.get(orderId);
}

export function applyDiscount(cart: Cart, discount: DiscountCode): void {
  cart.discount = discount;
  cart.notice = null;
}

export function removeDiscount(cart: Cart): void {
  cart.discount = null;
}

function discountAmount(cart: Cart): number {
  return cart.discount ? Math.round((cart.subtotal * cart.discount.percentOff) / 100) : 0;
}

export function cartTotal(cart: Cart): number {
  return cart.subtotal - discountAmount(cart);
}

export function cartView(cart: Cart, notice?: string) {
  return {
    id: cart.id,
    claimId: cart.claimId,
    status: cart.status,
    evaluating: cart.evaluationPending,
    subtotal: cart.subtotal,
    discount: discountAmount(cart),
    total: cartTotal(cart),
    notice: notice ?? cart.notice,
  };
}

export function createOrder(cart: Cart, paymentId: string): Order {
  const order: Order = {
    id: `order_${randomUUID()}`,
    cartId: cart.id,
    userId: cart.userId,
    paymentId,
    amount: cartTotal(cart),
    evaluationId: null,
    grantReport: null,
    refunded: false,
  };
  orders.set(order.id, order);
  cart.status = "paid";
  cart.orderId = order.id;
  return order;
}

// Your own job queue. A job starts as soon as its transaction commits.

export const MAX_JOB_ATTEMPTS = 8;

const RETRY_DELAY_MS = 30_000;

type Worker = (payload: unknown) => Promise<void>;

const workers = new Map<string, Worker>();

export function registerWorker<Payload>(
  name: string,
  worker: (payload: Payload) => Promise<void>,
): void {
  workers.set(name, worker as Worker);
}

function run(name: string, payload: unknown): void {
  workers.get(name)?.(payload).catch(console.error);
}

export function enqueue(tx: Transaction, name: string, payload: unknown): void {
  tx.afterCommit.push(() => setImmediate(run, name, payload));
}

export function retryLater(name: string, payload: unknown): void {
  setTimeout(run, RETRY_DELAY_MS, name, payload);
}

// Your own payments. Use one name for your payment processor on every claim. The
// fingerprint comes from its server-side data.

export function savedPaymentMethod(userId: string) {
  return {
    provider: "card_processor",
    scope: "merchant_account",
    fingerprint: `fingerprint_${userId}`,
  };
}

export async function takePayment(
  _cart: Cart,
  _idempotencyKey: string,
): Promise<{ paid: boolean; paymentId: string }> {
  return { paid: true, paymentId: `payment_${randomUUID()}` };
}

export async function refundPayment(
  _order: Order,
  _idempotencyKey: string,
): Promise<{ refunded: boolean }> {
  return { refunded: true };
}

// Your own review process and alerting.

export async function reviewClaim(
  reference: string,
  code: string,
  requestId?: string,
): Promise<void> {
  console.warn("Claim needs review", { reference, code, requestId });
}

export async function flagForReview(evaluationId: string, conflicts: string[]): Promise<void> {
  console.warn("Outcomes need review", { evaluationId, conflicts });
}

export async function alertWorkspaceOwner(reason: string): Promise<void> {
  console.warn("AbuseZero skipped an evaluation", { reason });
}
