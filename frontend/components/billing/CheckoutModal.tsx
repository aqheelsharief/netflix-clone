"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useReturnFocus } from "@/hooks/useReturnFocus";
import SimulatedCheckout from "@/components/billing/SimulatedCheckout";
import TestModeBadge from "@/components/billing/TestModeBadge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { billingApi } from "@/lib/api/billingApi";
import { billingDevApi } from "@/lib/api/billingDevApi";
import { describeBillingError } from "@/lib/billing/billingErrors";
import { createCheckoutMachine, type CheckoutMachine, type CheckoutRequest } from "@/lib/billing/checkoutMachine";
import { formatINR } from "@/lib/billing/money";
import { pollUntil } from "@/lib/billing/pollUntil";
import { createRazorpayLauncher } from "@/lib/billing/razorpayLauncher";
import type { BillingConfig, Entitlement, Plan, Subscription } from "@/lib/billing/types";

type Props = {
  plan: Plan;
  config: BillingConfig;
  request: CheckoutRequest;
  onClose: () => void;
  /** Server state after a success; the caller applies it to the app-wide billing store. */
  onSettled: (r: { subscription: Subscription | null; entitlement: Entitlement | null }) => void;
};

// One launcher per page: the Razorpay script is loaded once, on the first Pay click.
let sharedLauncher: ReturnType<typeof createRazorpayLauncher> | null = null;
const getLauncher = () => (sharedLauncher ??= createRazorpayLauncher());

const primary = "min-h-11 rounded bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const secondary = "min-h-11 rounded bg-white/10 px-4 py-2 text-sm font-semibold text-white hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

/*
| Mount this only while a checkout is open (conditional render): each mount is one fresh checkout.
| The machine is created in an effect and destroyed in its cleanup, so React strict mode's mount/unmount/mount
| gets a fresh machine instead of a destroyed one.
*/
export default function CheckoutModal(props: Props) {
  useReturnFocus();
  const { config, request } = props;
  const settledRef = useRef(props.onSettled);
  settledRef.current = props.onSettled;
  const [machine, setMachine] = useState<CheckoutMachine | null>(null);

  useEffect(() => {
    const m = createCheckoutMachine({
      api: billingApi,
      simulate: billingDevApi.simulatePay,
      launcher: getLauncher(),
      config,
      request: { kind: request.kind, planCode: request.planCode },
      onSettled: (r) => settledRef.current(r),
      poll: pollUntil,
      describeError: (e) => describeBillingError(e),
    });
    setMachine(m);
    return () => m.destroy();
  }, [config, request.kind, request.planCode]);

  return machine ? <CheckoutView {...props} machine={machine} /> : null;
}

function CheckoutView({ plan, config, request, onClose, machine }: Props & { machine: CheckoutMachine }) {
  const s = useSyncExternalStore(machine.subscribe, machine.getState, machine.getState);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingRef.current?.focus(), [s.phase]); // move focus to the heading on every state change

  const isUpgrade = request.kind === "upgrade";
  const amount = s.amountPaise ?? plan.pricePaise;
  const titles: Record<string, string> = {
    idle: isUpgrade ? `Switch to ${plan.name}` : `Subscribe to ${plan.name}`,
    creating: "Preparing checkout",
    awaiting: "Complete your payment",
    verifying: "Confirming your payment",
    confirming: "Confirming your payment",
    success: isUpgrade ? `Plan changed to ${plan.name}` : `You're subscribed to ${plan.name}`,
    delayed: "Still confirming",
    failed: "Payment failed",
    error: s.error?.title ?? "Something went wrong",
  };

  const requestClose = () => machine.canClose() && onClose();
  const simulated = config.mode === "simulated";
  const e = s.error;

  return (
    <Dialog open onOpenChange={(next: boolean) => !next && requestClose()}>
      <DialogContent showCloseButton={false} className="bg-[#181818] text-white sm:max-w-md" aria-busy={!machine.canClose()}>
        <DialogHeader>
          <div className="mb-1"><TestModeBadge /></div>
          <DialogTitle ref={headingRef} tabIndex={-1} className="text-lg outline-none">{titles[s.phase]}</DialogTitle>
          <DialogDescription className="sr-only">Payment for the {plan.name} plan</DialogDescription>
        </DialogHeader>

        <div aria-live="polite" className="text-sm text-white/80">
          {s.phase === "idle" && (
            <div className="space-y-3">
              <p>
                {plan.name}: <span className="font-semibold text-white">{formatINR(amount)}</span>
                {isUpgrade ? " today, prorated for the rest of this period." : " per month."}
              </p>
              <p className="text-white/60">Test Mode: no real money is charged.</p>
              {s.note && <p role="status" className="rounded bg-white/10 px-3 py-2">{s.note}</p>}
            </div>
          )}
          {s.phase === "creating" && <p>One moment…</p>}
          {s.phase === "awaiting" && !simulated && <p>Finish the payment in the payment window.</p>}
          {(s.phase === "verifying" || s.phase === "confirming") && <p>Confirming your payment. Please keep this window open.</p>}
          {s.phase === "success" && <p>{isUpgrade ? "Your new plan is active." : "Your subscription is active. Enjoy watching."}</p>}
          {s.phase === "delayed" && (
            <p>We received your payment but confirmation is taking longer than usual. You will get an email and your billing page will update.</p>
          )}
          {s.phase === "failed" && <p>The payment did not go through. Nothing was charged.</p>}
          {s.phase === "error" && e && <p>{e.message}</p>}
        </div>

        {s.phase === "awaiting" && simulated && (
          <SimulatedCheckout
            planName={plan.name}
            amountPaise={amount}
            busy={s.simBusy}
            showDeveloperOptions={config.simulateEnabled}
            onPay={(outcome, webhook) => void machine.simulate(outcome, webhook)}
            onCancel={machine.dismissAwaiting}
          />
        )}

        <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {s.phase === "idle" && (
            <>
              <button type="button" className={secondary} onClick={requestClose}>Cancel</button>
              <button type="button" className={primary} onClick={() => void machine.pay()}>Pay {formatINR(amount)}</button>
            </>
          )}
          {s.phase === "creating" && <button type="button" disabled className={primary}>Working…</button>}
          {s.phase === "failed" && (
            <>
              <button type="button" className={secondary} onClick={requestClose}>Close</button>
              <button type="button" className={primary} onClick={machine.retry}>Try again</button>
            </>
          )}
          {s.phase === "error" && (
            <>
              <button type="button" className={secondary} onClick={requestClose}>Close</button>
              {e?.action?.href ? (
                <Link href={e.action.href} className={`${primary} inline-flex items-center justify-center`}>{e.action.label}</Link>
              ) : e?.action ? (
                <button type="button" className={primary} onClick={machine.retry}>{e.action.label}</button>
              ) : null}
            </>
          )}
          {s.phase === "delayed" && (
            <>
              <button type="button" className={secondary} onClick={requestClose}>Close</button>
              <Link href="/account/billing" className={`${primary} inline-flex items-center justify-center`}>Go to billing</Link>
            </>
          )}
          {s.phase === "success" && (
            <>
              <Link href="/account/billing" className={`${secondary} inline-flex items-center justify-center`}>Go to billing</Link>
              <Link href="/browse" className={`${primary} inline-flex items-center justify-center`}>Start watching</Link>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
