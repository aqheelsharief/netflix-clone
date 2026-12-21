<!-- Task 4 README section. Paste under your existing README; nothing here replaces existing text. -->

## Subscriptions and billing

**What it is.** Three paid plans (Basic, Standard, Premium) in INR. Streaming needs an active plan; browsing does not. Payments run through Razorpay **Test Mode** or a built-in simulated gateway. Simulated is the default. No real money is ever involved, and a `rzp_live_` key makes the server refuse to start.

### Quick start (simulated, no Razorpay account needed)
```bash
cp .env.example .env            # fill MONGO_URI and the three 32+ character secrets; leave PAYMENT_MODE=simulated
npm install
npm run billing:seed-plans      # creates the three plans
npm run dev                     # backend; start the frontend as usual
```
Sign up, open the pricing page, pick a plan and pay in the fake checkout dialog. Optional: `npm run billing:seed-demo -- --yes` creates five demo accounts in five billing states (password printed by the script).
Existing accounts have no plan after this task; run `npm run billing:grant -- --plan standard --all --yes` once.

### Razorpay Test Mode
1. In the Razorpay dashboard switch to **Test Mode**, enable Subscriptions, and create API keys (`rzp_test_...`).
2. Set `PAYMENT_MODE=razorpay`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`; run `npm run billing:seed-plans` again (it creates the Razorpay plans).
3. Create a webhook in the dashboard pointing to `https://<public-url>/api/billing/webhook` with the same secret. Events: subscription (activated, charged, halted, cancelled, completed) and payment (captured, failed).
4. Razorpay cannot reach `localhost`: use a tunnel (ngrok or similar) and use its URL in step 3.
5. For the current test card and UPI values use Razorpay's own test-payment documentation. They change, so they are not copied here.

### How it works
1. The browser never decides anything: it opens the payment window, then asks the server to **verify** (signature check, then fetch the payment from the gateway, then activate).
2. Every change, from a webhook, a verify call, a sweep or a script, goes through **one write path** (`applyEvent`) with version-checked writes.
3. Webhooks are verified over the raw body and are **idempotent** (event id stored); a replay or duplicate changes nothing.
4. Access is **derived** from the stored period end plus 3 grace days after a failed renewal; nothing flips a flag by timer alone.
5. Concurrent streams are limited with short **leases** (75 s, renewed by a 30 s heartbeat); quality is capped by the plan.

### Plans
| Plan | Price / month | Streams | Quality |
|---|---|---|---|
| Basic | Rs 149 | 1 | 480p |
| Standard | Rs 299 | 2 | 720p |
| Premium | Rs 499 | 4 | 1080p |

### Honest limits
- A quality cap needs **pre-made renditions** (`npm run billing:renditions`). A title with only its original file cannot be downscaled; it plays at its original quality.
- Billing jobs assume **one server instance**.
- The simulated gateway keeps its objects **in memory**. After a server restart it rebuilds a subscription from the database the first time you act on it (cancel, plan change, simulate buttons); one nobody has touched since the restart is reported by reconciliation as `provider_unknown`.
- Test Mode receipts are not tax invoices.

### Scripts
| Command | What it does |
|---|---|
| `npm run billing:seed-plans` | create or update the three plans |
| `npm run billing:grant -- --plan standard --all --yes` | give existing accounts a plan (dry run without `--yes`; no emails unless `--email-users`) |
| `npm run billing:sign -- event.json` | sign a webhook body and print the curl command (`--init` writes samples) |
| `npm run billing:rewind -- --email a@b.com --days 20 --yes` | move a subscription's period back to see grace and expiry |
| `npm run billing:reconcile` | compare local state with the gateway now (exit code 2 on an amount mismatch) |
| `npm run billing:seed-demo -- --yes` | five demo accounts (`demo-*@example.test`), simulated mode only |
| `npm run billing:renditions -- --content movie:<id> --yes` | make 480p/720p/1080p files with ffmpeg |

Every script has `--help`, is a dry run unless `--yes`, and refuses to run with `NODE_ENV=production` without `--allow-production`.

### Troubleshooting
- **Signature mismatch on the webhook:** the raw body was altered (the webhook route must stay mounted before `express.json()`) or the secret is wrong.
- **"Live Razorpay keys are not allowed":** deliberate. Use `rzp_test_` keys.
- **Access denied right after paying:** the webhook or verify has not landed yet. Check the subscription status (`GET /api/billing/me`); wait a few seconds and check again.
- **Script hangs on Windows:** a database connection was left open; the scripts disconnect in a `finally`, so report it if you see this.

Design notes, the full transition table, routes and every decision: `docs/BILLING.md`.
