# System Architecture

Phase 3A design with Phase 3B and Phase 4 implementation notes. PDF and report-ready email delivery are implemented; Stripe/webhook payment and deployment remain proposed.

## Status labels

| Label                          | Meaning                                                           |
| ------------------------------ | ----------------------------------------------------------------- |
| **Verified implementation**    | Present in `apps/audit` source; cited below.                      |
| **Existing Product A pattern** | Source-verified in another app or package; context only.          |
| **Proposed**                   | Phase 3A design recommendation; not implemented and not approved. |
| **Unverified assumption**      | Needs verification before implementation.                         |
| **Decision required**          | Needs explicit approval before Phase 3B.                          |

## Verified implementation baseline

- The audit app is a standalone TanStack Start app on port 3002 with an isolated Drizzle/`pg` client (`apps/audit/vite.config.ts`, `apps/audit/package.json`, `apps/audit/src/server/db/client.ts`).
- It has five page routes plus `POST /api/brand-discovery` and the audit APIs for submission, access, status, report, checkout, webhook, dev execution, and deferred-execution resume (`apps/audit/src/routeTree.gen.ts`, `apps/audit/src/routes/api/`).
- Intake state is client-side React state containing `brandDetails` (website URL, country, contact email), website-derived `brandProfile`, the discovered page, `competitors`, and `prompts` (`apps/audit/src/lib/audit-types.ts`, `apps/audit/src/lib/audit-state.tsx`).
- Client validation requires a valid HTTP/HTTPS URL, email, and country; brand name and category are required only after website discovery or manual correction. Competitors are capped at five and prompts at twenty (`apps/audit/src/lib/audit-validation.ts`).
- Example prompts use the discovered category, target country, and first detected product or service; no separate AI generation call occurs (`apps/audit/src/lib/example-prompts.ts`).
- The review page submits intake, shows the returned reference and status, and can retrieve scoped details; it does not create checkout (`apps/audit/src/routes/review.tsx`).

## Phase 3B implementation

- Submission and access are server handlers using strict Zod parsing, method guards, request-size caps, PostgreSQL-backed fixed-window rate limits, and opaque errors (`apps/audit/src/routes/api/audits/`, `apps/audit/src/server/api/http.ts`).
- Server errors keep safe client messages for expected failures. Local logs include the operation, error class, safe code, configuration key, and dev-only redacted stack traces (`apps/audit/src/server/api/http.ts`, `apps/audit/src/lib/audit-api.ts`).
- `AUDIT_DATABASE_URL` is mandatory. The client and migration runner never use Product A `DATABASE_URL` as a fallback, and the migration runner refuses an identical URL (`apps/audit/src/server/config/env.ts`, `apps/audit/src/server/db/`). Local development supplies it in the gitignored `apps/audit/.env`; Vite/Nitro loads that app-scoped file.
- Submission freezes execution config, records idempotency, initializes budget counters, and ends at `pending_payment`. No public path exists to `paid` (`apps/audit/src/server/services/submission.ts`, `apps/audit/src/server/lifecycle/rules.ts`).
- Access uses a random 256-bit token returned in the JSON body, stores only a peppered hash, accepts the token in a POST body, and keeps it out of URLs (`apps/audit/src/server/lib/crypto.ts`, `apps/audit/src/server/services/access.ts`).
- Budget reservations, releases, and consumption use conditional SQL updates inside transactions; usage records keep units and a pinned cost-table version without invented prices (`apps/audit/src/server/services/budget.ts`).
- Enabled platforms are centralized as `chatgpt`, `google-ai-mode`, and `gemini`; `perplexity` is present but disabled (`apps/audit/src/server/config/platforms.ts`).

## Phase 4 implementation

- A standalone worker claims database-backed jobs with leases and heartbeats, checks cancellation, recovers expired leases and reservations, and shuts down gracefully (`src/server/services/worker-loop.ts`, `src/server/worker.ts`).
- The execution service verifies authorization and the frozen config, reserves budget before every external attempt, runs research and bounded provider calls with explicit retries, and persists raw answers, citations, derived analyses, scores, and progress separately (`src/server/services/execution.ts`, `src/server/services/analysis-persistence.ts`).
- Bright Data adapters split trigger from collection: the reservation and snapshot checkpoint precede `POST /datasets/v3/trigger`, and settlement follows progress polling and snapshot retrieval. A resumed execution polls the persisted snapshot instead of triggering it again (`src/server/providers/bright-data-adapter.ts`, `src/server/services/execution.ts`).
- ChatGPT, Google AI Mode, and Gemini use separate Bright Data Scraper API datasets with the shared `BRIGHTDATA_API_TOKEN`. Perplexity remains disabled. The token is read only by server code and is included in the API error-redaction list (`src/server/config/providers.ts`, `src/server/providers/registry.ts`, `src/server/api/http.ts`).
- Vite/Nitro loads `apps/audit/.env` for the web app; the standalone worker loads the same app-scoped file through `src/server/config/env-file.ts`. The repository-root `.env` is not automatically loaded by either process, and production must inject the same secret into both process environments.
- The website crawler validates DNS, every resolved address, redirects, scheme, port, content type, response size, depth, and page count, and pins the validated address for each request (`src/server/security/ssrf.ts`, `src/server/services/crawler.ts`).
- Status and explicit development authorization endpoints accept tokens only in POST bodies, return `no-store`, and keep secrets out of URLs (`src/routes/api/audits/`).
- The review page polls active executions and displays persisted progress.
- Production execution remains closed: no public path to `paid` exists, and development execution requires `AUDIT_ENV=development`, `NODE_ENV !== "production"`, `AUDIT_DEV_EXECUTION=1`, and a token of at least 32 characters (`src/server/config/development.ts`, `src/server/services/authorization.ts`).
- Not implemented: Stripe, webhooks, PDF, email, Perplexity calls, and production deployment.

## Existing Product A patterns relevant to this design

These are **Existing Product A patterns**, not reusable code by default:

- API handlers use TanStack file routes with `server.handlers`, method guards, a shared `createApiHandler()`, and Zod body parsing (`apps/web/src/routes/api/v1/prompts/index.ts:19-61`, `apps/web/src/lib/api/handler.ts:127-175`).
- API authorization is key- or organization-scoped and out-of-scope records are presented as 404s (`apps/web/src/lib/api/scope.ts:24-32`, `:43-55`).
- Better Auth owns sessions and organization/API-key plugins (`packages/lib/src/auth/server.ts:89-121`, `:146-171`).
- Stripe exists only as subscription billing through `@better-auth/stripe`; no one-time checkout model was found (`packages/deployment/src/billing/plugin.ts:1-13`, `:30-35`, `:66-99`).
- Stripe webhook handling is delegated to that dependency; no local event-ID idempotency store was found (`packages/deployment/src/billing/plugin.ts:7-9`, `:69`; `packages/deployment/src/billing/dunning.ts:36-46`).
- Email uses Resend with `RESEND_API_KEY` and `RESEND_FROM_EMAIL` (`packages/deployment/src/email.ts:1-23`).
- Providers are selected through a registry and a common `Provider` interface (`packages/lib/src/providers/types.ts:58-89`, `packages/lib/src/providers/index.ts:29-69`).
- Product A usage events record estimated cost, while Jev token usage is not persisted (`apps/worker/src/jobs/process-prompt.ts:224-251`; `packages/lib/src/usage/cost.ts:15-43`; `apps/worker/src/mention-judge/jev.ts:34`).
- Product A has a separate `generate-report` queue from prompt execution (`apps/worker/src/index.ts:68-75`; `apps/worker/src/jobs/generate-report.ts:33-43`).
- Product A deliberately overrides `process-prompt` queue retries to zero with a 90-minute expiry because a queue retry can re-run already billed fan-out (`apps/worker/src/jobs/process-prompt.ts:35-54`).
- Product A configuration reads secrets from process environment; no secret-manager integration was found in targeted files (`packages/config/src/env-registry.ts:4-39`, `packages/config/src/env.ts:224-235`).

## Proposed component boundaries

All components in this section are **Proposed**.

| Component                                  | Isolation from Product A                                                               | Potential reuse                                                                                           |
| ------------------------------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Public audit website                       | Own app, own routes, own styling, own deployment target                                | TanStack Start/Vite patterns only; no Product A components or auth                                        |
| Audit intake API                           | New server handlers inside `apps/audit` initially                                      | API-handler pattern concept; new schemas, validation, and audit-scoped authorization                      |
| Audit database                             | Dedicated logical database and role; no shared tables or pg-boss schema                | Drizzle/client pattern concept only                                                                       |
| Audit submission and orchestration service | New module that validates intake, freezes config, estimates cost, and creates checkout | No Product A orchestration or run-policy reuse                                                            |
| Payment integration                        | New one-time Stripe Checkout flow                                                      | Stripe SDK knowledge only; do not reuse subscription plugin                                               |
| Audit execution worker                     | New independent worker process, queues, and leases                                     | No Product A worker or job handlers                                                                       |
| AI provider integrations                   | New adapter boundary with injected credentials and explicit limits                     | Potentially reusable pure adapter logic after verification and refactor; no Product A secrets or DB state |
| Usage and cost tracking                    | New budget gate, usage rows, and versioned cost tables                                 | Product A `usage_events` is a pattern only; actual token accounting must be new                           |
| PDF report generation                      | Separate queue and service with no provider credentials                                | Separate-report-job concept from Product A                                                                |
| Email delivery                             | New outbox with independent retries                                                    | Resend adapter concept only; no Product A templates, auth hooks, or billing mail                          |
| Secure report access                       | New opaque token service and private object storage                                    | No Product A session or API-key model                                                                     |

## Proposed system flow

```mermaid
flowchart TD
    A[Public audit website] -->|intake JSON| B[Audit intake API]
    B -->|validate and dedupe| C[(Audit database)]
    B -->|freeze config and estimate| C
    B -->|create one-time session| D[Stripe Checkout]
    D -->|signed webhook| E[Payment verifier]
    E -->|idempotent event write| C
    E -->|paid transition| F[Submission orchestrator]
    F -->|enqueue bounded jobs| G[Audit execution worker]
    G -->|budget gate| H[(Budget and usage tables)]
    G -->|provider calls with limits| I[AI and research providers]
    I -->|raw results and tokens| G
    G -->|structured results| C
    G -->|report job| J[PDF generation worker]
    J -->|private object| K[(Object storage)]
    J -->|report metadata| C
    C -->|email outbox| L[Email worker]
    L -->|secure link| M[Customer]
    M -->|opaque token| N[Secure report access]
    N -->|stream private object| K
```

## Trust boundaries

1. **Browser to intake API:** customer input is untrusted. Server-side validation is authoritative even though the client already validates (`apps/audit/src/lib/audit-validation.ts:14-55`).
2. **Intake API to Stripe:** checkout creation uses a server-only secret and must record an idempotency key. The success redirect is not proof of payment.
3. **Stripe to webhook endpoint:** only signature-verified raw events may change payment state.
4. **Worker to websites and providers:** submitted URLs and provider responses are untrusted. Every redirect and response is bounded and validated.
5. **Worker to cost tables:** cost rates are configuration data, not trusted user input; stale rates must fail closed.
6. **Report link to object storage:** customers never receive direct permanent object URLs; the app authorizes each access.
7. **Admin/internal access:** separate from customer access and recorded in audit events.

## Reuse decision rules

A Product A module may be reused only if all of the following hold:

1. It is pure or configuration-injective, with no Product A database, organization, brand, or secret-store dependency.
2. Its behavior is versioned and covered by tests we are allowed to run.
3. It can be called with Product B's explicit limits and credentials.
4. Reuse does not couple Product B releases to Product A billing or subscription semantics.
5. The dependency is added through the existing pnpm catalog rules without weakening supply-chain controls.

**Do not reuse** Product A prompt scheduling, run policy, process-prompt fan-out, derive/rollup jobs, report worker handlers, auth hooks, organization scoping, subscription billing, or stored-secret refresh. Their assumptions belong to Product A's recurring multi-tenant dashboard, not a one-time isolated audit.

**Potentially reusable after verification:** narrow provider adapters, URL/parsing helpers, and generic rate or token utilities, provided they are exported as pure functions or interfaces. Any adapter that reads Product A settings from the database or decrypts credentials with `ELMO_ENCRYPTION_KEY` must be wrapped or replaced.

## Non-goals for Phase 3A

- No implementation of any component above.
- No Product A behavior changes.
- No new workspace package, dependency, migration, queue, API route, or deployment resource.
- No assumption that the current five-competitor or twenty-prompt client limits are final business rules.
