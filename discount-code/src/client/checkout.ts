// The checkout page's script. It imports the AbuseZero browser SDK from the
// package, so your bundler builds it. Browser code only uses a publishable key.

import { forgetBrowser, init, observe } from "abusezero/browser";

const PUBLISHABLE_KEY = "pk_…";

// Your consent tool, loaded on the page before this script. The page uses two parts
// of it: its check for a purpose, and its event for a withdrawn consent. Use your
// tool's own names for both.
declare const consentTool: {
  allows(purpose: string): boolean;
  onWithdraw(listener: () => void): () => void;
};

type CartView = {
  id: string;
  claimId: string;
  status: "open" | "paying" | "paid" | "abandoned";
  evaluating: boolean;
  subtotal: number;
  discount: number;
  total: number;
  notice: string | null;
};

const form = document.querySelector<HTMLFormElement>("#discount-form")!;
const payButton = document.querySelector<HTMLButtonElement>("#pay")!;
const cancelButton = document.querySelector<HTMLButtonElement>("#cancel")!;

let cart: CartView;

function setText(selector: string, value: string): void {
  document.querySelector(selector)!.textContent = value;
}

function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function show(view: CartView): void {
  cart = view;
  setText("#subtotal", money(view.subtotal));
  setText("#discount", money(view.discount));
  setText("#total", money(view.total));
  setText("#notice", view.notice ?? "");
  payButton.disabled = view.evaluating || view.status !== "open";

  // A grant-first job or a payment is still running, so read the cart again.
  if (view.evaluating || view.status === "paying") setTimeout(() => void loadCart(), 1000);
}

async function loadCart(): Promise<void> {
  const response = await fetch("/api/cart");
  show((await response.json()) as CartView);
}

async function post(path: string, body: unknown): Promise<void> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  show((await response.json()) as CartView);
}

// Reports once per page load that the SDK is installed on this site.
init({ key: PUBLISHABLE_KEY });

// When a visitor withdraws consent, forgetBrowser() removes what the SDK stored in
// this browser.
consentTool.onWithdraw(forgetBrowser);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  // Off while Apply runs, so the person can't pay a total that's about to change.
  payButton.disabled = true;
  const pattern = (event.submitter as HTMLButtonElement).value;
  const code = String(new FormData(form).get("code"));

  // observe() takes the same claim ID the server evaluates and always resolves.
  // Send deviceToken to your server whatever its status.
  const { deviceToken } = await observe({
    key: PUBLISHABLE_KEY,
    claimId: cart.claimId,
    // Collection runs unless this resolves to false. Then the SDK sends no browser
    // data for this claim, and the device token is unavailable:consent_declined.
    consent: () => consentTool.allows("security"),
  });

  await post(`/api/${pattern}/discount`, { claimId: cart.claimId, code, deviceToken });
});

payButton.addEventListener("click", () => {
  // Off while the request runs. The server refuses a second payment either way.
  payButton.disabled = true;
  void post("/api/checkout/pay", { cartId: cart.id, expectedTotal: cart.total });
});

cancelButton.addEventListener("click", () => {
  void post("/api/checkout/abandon", {});
});

void loadCart();
