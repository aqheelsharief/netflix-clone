# Task 4 (billing): manual acceptance run

About 25 minutes, simulated mode (`PAYMENT_MODE=simulated`, `NODE_ENV=development`). Mark each line PASS or FAIL.
Steps that use the "simulate" buttons or calls need the frontend (doc 5); until then use curl against `/api/billing/simulate/*`
with your login token (`Authorization: Bearer ...`).

Before you start: `npm run billing:seed-plans`, `npm run check:billing-indexes`, then start the server. Use a fresh account.

| # | Do this | Expect | Result |
|---|---------|--------|--------|
| 1 | Fresh account, no subscription. Browse, search, open a title, press play. | Browsing works. Play gives the subscription-required state (402 `SUBSCRIPTION_REQUIRED`). | |
| 2 | Subscribe to Basic, pay with the simulated success. | Access opens. Receipt number looks like `NFX-2026-000001`. Success email appears in the outbox log. | |
| 3 | Open the same account in a second browser session (Basic). Press play in both. | The second play is refused with the stream-limit message naming 1 stream (409 `STREAM_LIMIT_REACHED`, `maxStreams: 1`). | |
| 4 | Upgrade to Premium. | Quote shows a prorated amount. Payment succeeds. The second session can now play. Quality choices go up to 1080 where renditions exist. | |
| 5 | Schedule a downgrade, check limits, then cancel the scheduled downgrade. | Limits stay Premium until the period ends. After cancelling, the pending change clears. | |
| 6 | Cancel the subscription, then undo. | Status shows access until the period end. One cancel email. Undo works. | |
| 7 | `POST /simulate/renewal {"outcome":"failure"}`. | Status turns past due. Access continues inside grace. Failed-payment email queued once. | |
| 8 | `POST /simulate/advance {"days": 40}` (past the grace days), with a video playing in another tab. | Access stops. The open player stops within about 30 seconds (next heartbeat, 402). Expiry email queued once. | |
| 9 | Pay with webhook `now`, then `delayed`, then `never` (recover with the reconciliation job or a later /verify), each on a fresh subscription. | The end state is identical every time: one receipt, one email each time. | |
| 10 | Tamper with the verify call: change one character of the signature in dev tools. | 400, no access granted. | |
| 11 | curl the webhook with a good signature, again, then with one byte changed. (`npm run billing:sign -- event.json` prints the signature and the curl command.) | 200, 200 (duplicate), 400. | |
| 12 | Start the server with `NODE_ENV=production` (or `PAYMENT_MODE=razorpay`), call any `/api/billing/simulate/*`. | 404. | |
| 13 | Razorpay Test Mode, only with test keys: repeat 2, 6 and 7 with Razorpay's test card and UPI values. Confirm those values from Razorpay's current docs at that moment. | Same results as the simulated run. | NOT RUN unless keys exist |

Pass line: 1 to 12 pass. Report 13 as "not run" if there are no keys.
