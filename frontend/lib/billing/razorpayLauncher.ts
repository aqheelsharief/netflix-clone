import type { Checkout } from "@/lib/billing/types";

/*
| Opens Razorpay's own payment window. Framework-free; the browser globals are injected so tests can fake them.
| The payment id, subscription/order id and signature handed to onSuccess go straight to the verify call:
| this file never logs, stores or sends them anywhere else.
*/
export const RAZORPAY_SCRIPT_URL = "https://checkout.razorpay.com/v1/checkout.js";

export type RazorpaySuccess = {
  razorpay_payment_id: string;
  razorpay_signature: string;
  razorpay_subscription_id?: string;
  razorpay_order_id?: string;
};

type RazorpayInstance = { open: () => void; on: (event: string, cb: () => void) => void };
type RazorpayCtor = new (options: Record<string, unknown>) => RazorpayInstance;

export type LauncherEnv = {
  getRazorpay: () => RazorpayCtor | undefined;
  /** Adds the script tag; resolves on load, rejects on error. Called at most once per page. */
  injectScript: (url: string) => Promise<void>;
};

export type OpenHandlers = { onSuccess: (r: RazorpaySuccess) => void; onFailed: () => void; onDismiss: () => void };

export const browserEnv = (): LauncherEnv => ({
  getRazorpay: () => (window as unknown as { Razorpay?: RazorpayCtor }).Razorpay,
  injectScript: (url) =>
    new Promise<void>((resolve, reject) => {
      const tag = document.createElement("script");
      tag.src = url;
      tag.async = true;
      tag.onload = () => resolve();
      tag.onerror = () => {
        tag.remove(); // a failed tag must not block the next try
        reject(new Error("script"));
      };
      document.head.appendChild(tag);
    }),
});

export function createRazorpayLauncher(env: LauncherEnv = browserEnv()) {
  let loading: Promise<void> | null = null;

  /** Loads the checkout script on first use only. Concurrent callers share one load; a failure is not cached. */
  const load = (): Promise<void> => {
    if (env.getRazorpay()) return Promise.resolve();
    if (!loading) {
      loading = env
        .injectScript(RAZORPAY_SCRIPT_URL)
        .then(() => {
          if (!env.getRazorpay()) throw new Error("script");
        })
        .catch((e) => {
          loading = null;
          throw e;
        });
    }
    return loading;
  };

  const open = (checkout: Extract<Checkout, { mode: "razorpay" }>, handlers: OpenHandlers) => {
    const Ctor = env.getRazorpay();
    if (!Ctor) throw new Error("script");
    const options: Record<string, unknown> = {
      key: checkout.keyId,
      name: checkout.name,
      description: checkout.description,
      currency: checkout.currency,
      prefill: checkout.prefill,
      handler: (r: RazorpaySuccess) => handlers.onSuccess(r),
      modal: { ondismiss: () => handlers.onDismiss() },
    };
    if (checkout.subscriptionId) options.subscription_id = checkout.subscriptionId;
    if (checkout.orderId) {
      options.order_id = checkout.orderId;
      options.amount = checkout.amountPaise;
    }
    const rzp = new Ctor(options);
    rzp.on("payment.failed", () => handlers.onFailed()); // the gateway's failure text is deliberately dropped
    rzp.open();
  };

  return { load, open };
}
export type RazorpayLauncher = ReturnType<typeof createRazorpayLauncher>;
