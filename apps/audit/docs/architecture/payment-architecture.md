# Payment architecture

Product B uses a dedicated one-time Stripe Checkout flow in test mode only. It does not import Product A's subscription plugin, organization billing, promotion codes, or price lookup. The customer never supplies price, currency, product identifiers, or execution limits at checkout.

## Server-only configuration

| Variable                                 | Required                     | Purpose                                                                            |
| ---------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------- |
| `STRIPE_SECRET_KEY`                      | Yes                          | Stripe test secret or restricted key; must start with `sk_test_` or `rk_test_`.    |
| `STRIPE_WEBHOOK_SECRET`                  | Yes                          | Signing secret; must start with `whsec_`.                                          |
| `AUDIT_STRIPE_CURRENCY`                  | Yes                          | Three-letter ISO currency code, normalized to lowercase.                           |
| `AUDIT_STRIPE_AMOUNT_MINOR_UNITS`        | Yes                          | Non-negative integer in the currency's minor unit.                                 |
| `AUDIT_STRIPE_FREE_CHECKOUT`             | Only for zero-value checkout | Must be `1`; zero amount is rejected without it, and a positive amount rejects it. |
| `AUDIT_APP_BASE_URL`                     | Yes                          | Origin used for Checkout success/cancel URLs and emailed report links.             |
| `AUDIT_STRIPE_WEBHOOK_TOLERANCE_SECONDS` | No                           | Signed-event timestamp tolerance; defaults to `300`.                               |
| `AUDIT_STRIPE_CHECKOUT_TTL_MS`           | No                           | Local checkout-record lifetime; defaults to `1800000`.                             |

These values are read only by server code (`src/server/config/payment.ts`). None may use a `VITE_` prefix or be passed through route loaders into the browser. API logging redacts configured Stripe secret values (`src/server/api/http.ts`).

## Checkout creation

`POST /api/audits/checkout` accepts only the scoped access token. It redeems that token, requires `pending_payment` or `payment_failed`, and requires the audit's frozen configuration hash to match the frozen `audit_execution_configs` row. It reuses an unexpired active checkout instead of calling Stripe again.

The server creates an `audit_payments` row with a generated idempotency key, then asks Stripe for a one-time `mode: payment` session carrying `client_reference_id`, `audit_id`, `payment_id`, and `config_hash` metadata. Amount and currency come only from server configuration. The Stripe session ID and URL are stored on the payment row; the browser receives only the redirect URL. Success and cancel redirects return to the review page and are never treated as payment proof (`src/server/services/checkout.ts`, `src/server/payments/stripe.ts`).

## Webhook verification

`POST /api/audits/webhook` reads the raw request body and signature header before any parsing or state change. Verification uses the configured signing secret and bounded timestamp tolerance. Invalid signatures stop processing before the event is recorded (`src/server/services/payment-webhook.ts`, `src/server/payments/stripe.ts`).

After verification, the handler claims `audit_webhook_events` by `(provider, event_id)` and records the raw-body hash. A duplicate processed event returns immediately without starting execution or sending email. A reused event ID with different content is rejected.

For `checkout.session.completed`, the handler verifies the session ID, payment mode, metadata, audit reference, audit ID, frozen config hash, amount, and currency against the payment row and current configuration. It handles `paid` and `no_payment_required` separately; zero-value completion additionally requires the explicit free-checkout switch and a zero-amount payment row. Expired, async-failed, and payment-intent-failed events move a still-pending audit to `payment_failed` without downgrading a paid audit.

## Payment to execution

A verified completion updates the payment row, transitions `pending_payment → paid` with trusted payment proof, and writes the exact `payment_verified` event required by worker authorization. The webhook then starts execution once through `startPaidExecution`: it rechecks authorization, spend-policy preflight, loads the frozen config, estimates work, asserts budget coverage, and calls `createExecutionJob`. That path preserves preflight, budget locking, reservation, lease, recovery, and job dedupe controls; it never calls the executor directly (`src/server/services/paid-execution.ts`, `src/server/services/execution-jobs.ts`).

When `AUDIT_BRIGHTDATA_ENABLED` is disabled, the payment and webhook still complete successfully. The webhook records a durable `execution.deferred` event, returns HTTP 200, and creates no execution job or provider reservation. No background process promotes deferred audits when the flag later changes.

`POST /api/audits/resume-deferred` is the explicit operator resume path. It requires `AUDIT_OPERATOR_AUTHORIZATION_TOKEN`, rechecks Bright Data preflight and spend policy, then reuses payment authorization, budget checks, and `createExecutionJob` dedupe. An already queued audit returns its existing job without creating another (`src/server/services/resume-deferred-execution.ts`, `src/server/services/deferred-execution.ts`).

Development execution remains a separate non-production-only path with its own environment gates and authorization event. It does not authorize real payments.

## Report delivery

Completion queues one `audit.email` job keyed by `(audit_id, job_type, stage_key)`. The email job rebuilds the full PDF from persisted analysis results, attaches the generated bytes through Resend, and always creates a fresh expiring access token for a secure `/review#report=<token>` fallback. PDF render failure degrades to link-only delivery; non-retryable attachment rejection gets one bounded link-only resend with a distinct idempotency key. Email status exposes only `status` and `sentAt`; the PDF stays downloadable through token authorization if delivery fails (`src/server/email/`).

## Test-mode runbook

1. Apply migration `0004` to the Product B database.
2. Put the server-only variables above in `apps/audit/.env` for the web process and the worker process; use test-mode Stripe credentials only.
3. Configure Stripe CLI forwarding to `/api/audits/webhook` and set `STRIPE_WEBHOOK_SECRET` to the printed test signing secret.
4. Start `pnpm --filter @workspace/audit dev`; start the worker only when execution is intended.
5. Submit an audit and click the checkout button; Stripe redirects back to the review page.
6. For payment-only verification, leave `AUDIT_BRIGHTDATA_ENABLED` disabled and confirm `execution.deferred` without an execution job. Resume explicitly only after the operator token, Bright Data token, enabled flag, and spend policy are configured.
7. Treat database status, payment, webhook event, execution job, and email delivery records as authoritative; the browser redirect is only a status refresh.

## Boundary

Refund policy, reconciliation by session lookup, self-service payment history, and live-mode operation remain outside this test-mode flow. Product A's billing implementation is not a dependency.
