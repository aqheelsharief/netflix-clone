# Netflix clone: backend

## Run locally
1. `npm install`
2. Copy `.env.example` to `.env` and fill it in. `JWT_SECRET`, `SECURITY_TOKEN_SECRET` and `STREAM_TOKEN_SECRET`: 32+ random characters each:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
3. `MONGO_URI` needs a database that accepts your IP (Atlas: Network Access).
4. `npm run billing:seed-plans`
5. `npm run dev` (port 5000)
6. Register in the app, then `npm run make-admin -- you@example.com`

Demo data: `npm run seed:rec`, `npm run seed:series`. Tests: `npm test`.
Billing details: `docs/BILLING.md`.
