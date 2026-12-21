# Subscriptions and billing: design notes (Task 4)

A reviewer's copy of the design, so the roadmap documents are not needed. The short version is in the README section "Subscriptions and billing".

**Changes made after the decisions below were first written** (these win over the table):
- D10: confirmed, there is NO free trial. No plan means browsing works and playback returns 402 `SUBSCRIPTION_REQUIRED`.
- The stream-limit error is `409 STREAM_LIMIT_REACHED` (doc 1 said 429; the HTTP contract in doc 3 decided on 409).
- D21: the grant script is `npm run billing:grant -- --plan standard --all --yes` (not `grant-plan`).
- D41: the first activation sends ONE email (`billing_subscription_started`); `billing_payment_success` is for renewals only.

## 1. Plans

| Plan | Price (INR / month) | Streams at once | Max quality |
|---|---|---|---|
| Basic | 149 | 1 | 480p |
| Standard | 299 | 2 | 720p |
| Premium | 499 | 4 | 1080p |

Seed values live in `config/plans.js`. Money is stored in integer paise everywhere.

## 2. States

```
                     pay (activated / captured)
   incomplete ─────────────────────────────────────────► active ◄──────────────┐
      │  │                                                │  │                  │ renewal charged
      │  └─ abandoned 24 h (sweep) ─► canceled            │  │                  │ (new period)
      │                                                   │  └─ renewal fails ─► past_due ──┘
      └─ gateway cancels ───────────► canceled            │                       │
                                                          │ cancel at period end   │ grace over (default 3 days)
                                                          ▼ (flag, still active)   ▼
                                              period ends ► canceled            expired
```

Live statuses (one per user, enforced by a unique partial index): `incomplete`, `active`, `past_due`. Ended statuses: `canceled`, `expired`.

Access is DERIVED, never stored: allowed when the subscription is `active`, or `past_due` and now is before `currentPeriodEnd + grace`. A cancelled-at-period-end subscription keeps access until the period end.

## 3. Transition table (what `services/billing/pure.js` does)

| Event | From | Result | Side effects |
|---|---|---|---|
| `subscription.activated` / `payment.captured` (initial) | incomplete | active, period set from the event | receipt number, email `subscription_started` |
| `subscription.charged` | active, past_due | active, new period, `pastDueSince` cleared; a scheduled downgrade is applied here | receipt number, email `payment_success`; price snapshot refreshed if the plan changed |
| `payment.captured` for an upgrade order | active | `planCode` becomes the target plan, pending change cleared | receipt number, price snapshot, email `plan_changed` |
| `payment.failed` | active | past_due, `pastDueSince` = now | email `payment_failed` |
| `payment.failed` | past_due | unchanged (repeat) | email (deduped by key) |
| `payment.failed` | incomplete / upgrade | ignored (the user can retry checkout) | none |
| `subscription.halted` | active | past_due (grace still applies) | none |
| `subscription.cancelled` / `completed` | active, past_due | canceled; if cancel-at-period-end was set, ended at the period end | revoke stream leases; email `subscription_canceled` only for a gateway-side cancel |
| `subscription.cancelled` | incomplete | canceled | none |
| sweep `end_cancelled` | active/past_due, cancel flag set, period over | canceled | revoke leases |
| sweep `expire_past_due` | active/past_due, now >= period end + grace | expired | revoke leases, email `subscription_expired` |
| sweep `expire_incomplete` | incomplete older than 24 h | canceled | none |
| anything else, or an impossible transition | any | ignored with a reason, never an error | none |

Rules that hold for every event: one write path (`applyEvent`), version-checked writes (compare-and-set, retried), events older than the stored `lastEventAt` never move status backwards, and a webhook that cannot be applied is retried (never answered 200).

## 4. Routes

All under `/api`. Rate limited; every authenticated route takes the user from the token, never from the request.

| Method and path | Auth | Purpose |
|---|---|---|
| GET `/billing/config` | no | mode, public key id, currency, grace days (no secrets) |
| GET `/billing/plans` | no | active plans |
| GET `/billing/me` | yes | current subscription, plan, pending plan, entitlement |
| GET `/billing/upgrade-quote?plan=` | yes | prorated amount for an upgrade |
| GET `/billing/streams` | yes | devices currently streaming on my plan |
| GET `/billing/payments` | yes | my payment history (paged) |
| GET `/billing/payments/:paymentId/receipt` | yes | one receipt |
| POST `/billing/subscribe` | yes | start checkout for a plan |
| POST `/billing/verify` | yes | verify a finished checkout (signature, then fetch from the gateway) |
| POST `/billing/cancel`, `/undo-cancel` | yes | cancel at period end / undo |
| POST `/billing/upgrade` | yes | immediate upgrade with prorated payment |
| POST `/billing/downgrade`, DELETE `/billing/downgrade` | yes | schedule / cancel a downgrade for the period end |
| POST `/billing/webhook` | signature | gateway events (raw body, mounted before the JSON parser) |
| POST `/billing/simulate/{pay,renewal,cancel,halt,advance}` | yes | dev only: act as the fake gateway. NOT mounted in production or razorpay mode (404) |
| POST `/stream/token` | yes | mint a stream token (checks plan, quality, stream limit) |
| POST `/stream/lease/heartbeat`, `/stream/lease/release` | yes | keep / free a stream slot (75 s lease, 30 s heartbeat) |
| GET `/stream/:id` | stream token | the video file; re-checks the lease |

Webhook answers: processed, duplicate, ignored and in-progress events all get an identical `200 {"received":true}`; a bad signature or empty body is 400 `WEBHOOK_SIGNATURE_INVALID`; signed but unparseable JSON is 400 `VALIDATION_ERROR`; a processing failure is 500 (the gateway retries); over 1 MB is 413.

## 5. Background jobs (`jobs/billingJobs.js`)

Started by `src/server.js` after the database connects. Single server instance only.

| Job | First run | Then |
|---|---|---|
| Maintenance sweep (expiry, cancel-at-end, abandoned checkouts, simulated auto-renew) | 10 s | every `BILLING_SCHEDULER_INTERVAL_MS` (5 min) |
| Webhook retry (failed events, expired locks) | 20 s | 60 s |
| Renewal reminders (3 days before the period end) | 60 s | 1 hour |
| Reconciliation (Razorpay mode only) | 2 min | every `RECONCILE_INTERVAL_HOURS` (6 h) |

`BILLING_SCHEDULER_INTERVAL_MS=0` turns every job off. Each run logs one JSON line `{job, durationMs, checked, changed, errors}`.

## 6. Decisions

| ID | Decision | Reason and notes |
|---|---|---|
| D1 | Provider is Razorpay Test Mode, INR, behind a provider interface. Stripe is not built | The todo and the brief allow either; Razorpay fits INR. Confirm: Aqheel has a Razorpay test account with Subscriptions enabled and can supply key id, key secret and webhook secret |
| D2 | PAYMENT_MODE=razorpay or simulated. Simulated is a complete fake gateway with the same interface; it signs its own events and can renew, fail or halt a subscription on demand. Default in development: simulated | A real test subscription cannot renew inside a demo (the shortest billing cycle is days), so simulated mode is the only way to show renewals, failures and grace in minutes |
| D3 | Recurring billing uses the Razorpay Subscriptions API (plan ids stored on each plan). One-time Orders are used only for the prorated upgrade charge | Renewals and failed payments are the point of the task. At build time, verify in current Razorpay docs: the create-subscription fields, plan updates with schedule_change_at, which payment methods allow updates, the published test card and UPI details |
| D4 | Our database is the source of truth. Every provider event is turned into one internal event shape and applied by one pure function (applyEvent) shared by the webhook and the verify endpoint | One code path to test; the provider can be swapped or faked |
| D5 | Never trust the browser: the verify endpoint checks the HMAC signature in constant time and fetches the payment from the provider to confirm status, amount and plan before activating. The signed webhook is an independent second path. Both are idempotent | A forged verify call activates nothing; a user who closes the tab after paying still gets activated by the webhook |
| D6 | Idempotency keys: WebhookEvent.eventId unique (the x-razorpay-event-id header), Payment.providerPaymentId unique. Replays return 200 and change nothing | Provider retries and our reconciliation job can both replay events safely |
| D7 | Money is integer paise in INR. The client sends only a plan key; every amount is computed on the server. Receipt numbers come from an atomic counter (NFX-2026-000123) | No float errors, no client-side price tampering |
| D8 | Concurrent streams use a new StreamLease per user and login session: created at token mint, refreshed by a new POST /api/stream/heartbeat every 30 s while the watch page is open (playing or paused), valid for 75 s. Count = live leases of the user. Insert first, then count, so two devices starting together cannot both slip under the limit. Over the limit: 429 STREAM_LIMIT_REACHED | Task 2's progress rows are not a safe counter (section 1). One login session counts as one device, so two tabs in one browser use one slot (document this) |
| D9 | Quality: each plan has a maximum (480p, 720p or 1080p). Movie gets optional renditions. The stream token carries the plan's cap and the server serves the best rendition at or below it; if none qualifies it serves the lowest and logs it. A movie or episode with only its original file cannot be downscaled, so the cap cannot reduce it (state this limit in the README); the ffmpeg script creates the ladder | The player only ever plays one mp4 today; honest gating needs real files |
| D10 | No free tier and no trial. No plan means browsing works, playback returns 402 SUBSCRIPTION_REQUIRED, and the UI sends the user to the plans page. Admin preview keeps bypassing | Matches the todo's "no active plan redirects to plans". Confirm |
| D11 | Subscription status is incomplete, active, past_due, canceled or expired, plus a cancelAtPeriodEnd flag and a pendingPlan. One current subscription per user, enforced by a partial unique index on isCurrent | Mongo partial indexes handle equality reliably; isCurrent flips to false in a terminal state |
| D12 | Failed renewal: past_due, access kept for 3 grace days (BILLING_GRACE_DAYS), a warning banner and an email; after that expired. If the provider halts earlier, we still wait for the grace end | Kinder than cutting off at once; the number is a config value. Confirm 3 days |
| D13 | Cancellation is at period end only: access continues until the paid period ends; resume is allowed before then; no refunds | Simple and fair; refunds are a Could item |
| D14 | Upgrade is immediate: the user pays the prorated difference now (remaining days of the current period, computed on the server, shown before paying); entitlements switch when that payment is verified; the next renewal bills the new plan. Downgrade takes effect at period end (pendingPlan, applied by the renewal event). Switching billing interval is not supported | Avoids depending on how the provider prorates. Confirm |
| D15 | Seed prices (editable in config/plans.js, placeholders only): Basic Rs 149, 480p, 1 stream. Standard Rs 299, 720p, 2 streams. Premium Rs 499, 1080p, 4 streams | Real Indian prices vary; Aqheel can change them. Confirm |
| D16 | Emails use the existing outbox and Nodemailer (console transport in development). Seven templates. Every send has a dedupeKey built from the provider event or billing period. Receipts are rebuilt from Payment, never from EmailLog | The outbox clears its payload after sending |
| D17 | One in-process scheduler (same style as the email retry worker), tick every 5 minutes, injectable clock, safe to run twice. Handles expiry, grace end, cancel-at-end, renewal reminders (3 days before, once per period), stale incomplete cleanup (older than 24 h) | Multi-instance deployments would need a lock; documented, not built |
| D18 | Reconciliation every 6 hours and on demand: fetch provider state for current and incomplete subscriptions, replay missing events through applyEvent, record a ReconciliationRun | Fixes missed webhooks; the simulated gateway can force drift to prove it |
| D19 | Webhook answers: bad signature 400, nothing stored; valid and new or duplicate 200; unknown event type stored as ignored with 200; our own processing failure 500 (the provider retries) and the failure is saved on the event | Matches how Razorpay retries non-2xx replies |
| D20 | Card data never touches our server (Checkout.js). Only the key id reaches the browser. Key secret and webhook secret live in env, are never logged, and the server refuses to start if a live key (rzp_live_) is configured outside production | The brief says no real money |
| D21 | Existing accounts have no subscription. A dev script npm run grant-plan -- email standard gives one an active simulated subscription so current accounts keep working | Otherwise the app goes dark for existing users |
| D22 | API stays under /api/... with the app's usual { success, ... } shape and error codes; no new version prefix or envelope | Consistent with the 12 existing route files |
| D23 | Refunds | refund.processed only updates the Payment row (refundedPaise, status refunded when full). Access is not changed. Confirm |
| D24 | Range requests check the lease | The token-only file route calls isLeaseAlive on every request |
| D25 | Plan cap with no rendition at or below it | Serve the lowest available rendition, log quality_cap_unenforceable. Confirm |
| D26 | Admin streaming | role === 'admin' bypasses subscription and lease checks. Confirm |
| D27 | Upgrade while cancelling | Refused. User must undo the cancel first |
| D28 | Cancel email timing | Sent when the user cancels, with the access-until date. Not sent again when the period ends. Provider-initiated cancels (dashboard) send it on the provider event |
| D29 | Simulated renewals | Off by default (SIMULATED_AUTO_RENEW=false) |
| D30 | Receipt year | UTC year of the capture time |
| D31 | Incomplete subscription lifetime | 24 hours, then canceled by the sweep |
| D32 | Provider create calls | Never retried automatically |
| D33 | What a subscription gates: only streaming (mint, heartbeat, file route). Browsing, search, details pages, recommendations and progress reads stay open to any logged-in user. | Task 4 says access control for quality and concurrent streams, and a free catalog makes the pricing page worth visiting. |
| D34 | Webhook age rule: a signed event whose gateway created_at is more than 48 hours old is stored as ignored and left to reconciliation. | Closes replay of old captured bodies after the 30 day dedupe window. Razorpay retries for about 24 hours. |
| D35 | File route denial code: new STREAM_LEASE_EXPIRED (403). | The player cannot read media errors, so one neutral code is enough; the heartbeat then reports the real reason. |
| D36 | Time advance route: included (simulated mode only). | Lets a reviewer see grace and expiry in seconds. |
| D37 | Release on close: fetch with keepalive, 204, best effort. | Works with header auth where sendBeacon cannot. The 75 s TTL is the backstop. |
| D38 | Admin reconcile route: only if a role field exists; otherwise a CLI script. | Do not invent an admin system inside Task 4. (Built as `npm run billing:reconcile`.) |
| D39 | Strict request bodies: unknown keys are a 400 on every billing and lease body. | Stops clients from smuggling userId, amount or status. |
| D40 | Authorized-only payments: /verify returns status 'processing' and changes nothing; the webhook or reconciliation finishes it. | Never activate on a payment that is not captured. |
| D41 | Emails at first activation: One email, billing_subscription_started, carrying the receipt details. billing_payment_success is sent for renewals only. Confirm | Two emails within a second of each other for one purchase look broken. Doc 2's activation effects list changes to drop email:payment_success |
| D42 | Frontend routes the emails link to: /pricing, /account/billing, /account/billing/receipt/<paymentId> | Fixed now so doc 5 and the templates agree |
| D43 | Master job switch: BILLING_SCHEDULER_INTERVAL_MS=0 disables every billing job | One setting for tests and scripts, no second flag |
| D44 | billing:grant emails: None by default, --email-users to opt in | Granting a plan to everyone must not spam everyone |
| D45 | Demo users: demo-*@example.test, simulated mode only, removed and recreated on each seed | Safe to re-run, impossible to confuse with real accounts |
| D46 | Long docs: README section plus docs/BILLING.md | A reviewer sees the design without the roadmap docs |
| D47 | No billing health endpoint: Job health is in the log lines only | Not requested; an extra public endpoint is extra surface |
