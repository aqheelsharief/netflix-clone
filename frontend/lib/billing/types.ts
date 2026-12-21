// Shapes of the billing API (backend serializers in services/billing/serializers.js). Type-only: no runtime code.

export type QualityValue = 480 | 720 | 1080;

export type BillingMode = "simulated" | "razorpay";

export type BillingConfig = {
  mode: BillingMode;
  /** Only in razorpay mode. The key ID, never a secret. */
  razorpayKeyId: string | null;
  currency: "INR";
  leaseHeartbeatSeconds: number;
  leaseTtlSeconds: number;
  graceDays: number;
  simulateEnabled: boolean;
};

export type Plan = {
  code: string;
  name: string;
  pricePaise: number;
  currency: string;
  maxStreams: number;
  maxQuality: QualityValue;
  rank: number | null;
  features: string[];
};

export type SubscriptionStatus = "incomplete" | "active" | "past_due" | "canceled" | "expired";

export type Subscription = {
  id: string;
  planCode: string;
  status: SubscriptionStatus;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  pendingPlanCode: string | null;
  pendingChangeAt: string | null;
  priceSnapshotPaise: number;
  pastDueSince: string | null;
};

export type Entitlement = {
  allowed: boolean;
  reason: string | null;
  planCode: string | null;
  maxStreams: number;
  maxQuality: QualityValue | null;
  inGrace: boolean;
  accessEndsAt: string | null;
};

/** GET /billing/me. `subscription` is null for a user who never subscribed. */
export type Me = {
  subscription: Subscription | null;
  plan: Plan | null;
  pendingPlan: Plan | null;
  entitlement: Entitlement | null;
};

export type PaymentStatus = "created" | "authorized" | "captured" | "failed" | "refunded" | string;

export type Payment = {
  id: string;
  kind: string;
  planCode: string;
  amountPaise: number;
  refundedPaise: number;
  currency: string;
  status: PaymentStatus;
  method: string | null;
  capturedAt: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  receiptNumber: string | null;
};

export type PaymentsPage = { payments: Payment[]; page: number; limit: number; total: number; hasMore: boolean };

export type Receipt = {
  number: string | null;
  issuedAt: string | null;
  status: string;
  customer: { name: string | null; email: string | null };
  plan: { code: string; name: string };
  periodStart: string | null;
  periodEnd: string | null;
  amountPaise: number;
  currency: string;
  method: string | null;
  kind: string;
  isTestMode: boolean;
};

/** What the browser needs to open a payment window. Never holds a secret or a signature. */
export type Checkout =
  | {
      mode: "razorpay";
      keyId: string;
      subscriptionId?: string;
      orderId?: string;
      amountPaise: number;
      currency: "INR";
      name: string;
      description: string;
      prefill: { name: string; email: string };
    }
  | { mode: "simulated"; subscriptionId?: string; orderId?: string; amountPaise: number; currency: "INR"; planName: string };

export type SubscribeResult = { subscription: Subscription; checkout: Checkout };

/** The fields Razorpay Checkout (or the simulated dialog) hands back after a payment. */
export type VerifyPayload =
  | { kind: "subscription"; razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string }
  | { kind: "order"; razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };

export type VerifyResult = { status: "active" | "processing"; subscription: Subscription | null; entitlement: Entitlement | null };

export type UpgradeQuote = Record<string, unknown> & { amountPaise: number; toPlanCode: string };
export type UpgradeResult = { checkout: Checkout; paymentId: string; amountPaise: number; toPlanCode: string };

export type ActiveStream = { profileName: string; deviceLabel: string; contentTitle: string; lastSeenAt: string; isThisDevice: boolean };
export type StreamsOverview = { maxStreams: number; streams: ActiveStream[] };

export type LeaseTarget = { profileId: string; contentType: "movie" | "episode"; contentId: string };
export type LeaseHeartbeat = { ok: boolean; expiresAt: string; maxStreams: number };

export type BillingErrorView = { title: string; message: string; action: { label: string; href: string | null } | null };
