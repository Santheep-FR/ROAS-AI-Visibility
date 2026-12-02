# Security Design

Phase 3A design with Phase 3B implementation notes. Items not marked implemented remain proposed.

## Status labels

| Label                          | Meaning                                                           |
| ------------------------------ | ----------------------------------------------------------------- |
| **Verified implementation**    | Present in `apps/audit` source; cited below.                      |
| **Existing Product A pattern** | Source-verified in another app or package; context only.          |
| **Proposed**                   | Phase 3A design recommendation; not implemented and not approved. |
| **Unverified assumption**      | Needs verification before implementation.                         |
| **Decision required**          | Needs explicit approval before Phase 3B.                          |

## Verified baseline

- Current URL validation checks only that `new URL()` parses and the protocol is `http:` or `https:` (`apps/audit/src/lib/audit-validation.ts:14-21`). It does not check DNS, private IPs, redirects, metadata endpoints, ports, or response size.
- Email validation is a client-side regular expression (`apps/audit/src/lib/audit-validation.ts:6`, `:23-25`).
- Contact email, URLs, competitors, and prompts are stored only in browser state (`apps/audit/src/lib/audit-state.tsx:33-99`).
- Product A scopes API access by tenant and returns 404 for out-of-scope records (`apps/web/src/lib/api/scope.ts:24-32`, `:43-55`).
- Product A API handlers use Zod parsing and opaque 500 responses (`apps/web/src/lib/api/handler.ts:127-175`, `:305-323`).
- Product A uses Better Auth with database-backed rate limiting and API-key scopes (`packages/lib/src/auth/server.ts:89-121`, `:146-171`; `apps/web/src/lib/auth/api-auth.ts:109-119`).
- Product A's canonical env registry declares server/client scope and required keys (`packages/config/src/env-registry.ts:4-39`). No secret-manager integration was found in targeted files.

## Phase 3B implementation

Implemented server-side controls:

- Intake is parsed with a strict Zod schema, with request size caps and opaque 500 responses (`src/server/validation/submission.ts`, `src/server/api/http.ts`).
- URLs are normalized and checked for scheme, credentials, port, hostname shape, and static IP ranges at submission (`src/server/validation/url.ts`). This is not a crawler SSRF defense.
- Submission and access endpoints use PostgreSQL-backed fixed-window rate limits keyed by hashed IP/email/token (`src/server/services/rate-limit.ts`, `src/routes/api/audits/`). IP keys depend on trusted proxy headers.
- Submission access tokens are random 256-bit values returned in the JSON response body, not URLs; only a peppered SHA-256 hash is stored (`src/server/lib/crypto.ts`, `src/server/services/access.ts`). Emailed report links use a separate fresh token in a `#report=` URL fragment, so the token is not sent in the page request; the review page removes it from history immediately.
- Access retrieval requires the token in a POST body, returns `no-store`, masks the contact email, and treats invalid, expired, or revoked tokens as generic 404 responses.
- Submission idempotency uses a client UUID, a canonical request hash, and a database claim; identical retries return the original reference with a fresh token, while conflicting content returns 409 (`src/server/services/submission.ts`).
- The database connection is lazy, uses `AUDIT_DATABASE_URL` only, and the migration runner refuses a URL equal to Product A `DATABASE_URL` (`src/server/db/client.ts`, `src/server/db/migrate.ts`).

Phase 3B limitations:

- The token is held in component state and `sessionStorage` for the current browser session; script injected into the page can read it, and there is no account-based renewal or maximum-use count.
- Source-IP keys trust `x-forwarded-for` or `x-real-ip`; the deployment must only accept those headers from a trusted proxy.
- No CAPTCHA, admin authentication, PII encryption, or egress proxy exists yet.
- Opaque audit references are identifiers, not authorization credentials. Retrieval requires the access token.

## Phase 4 implementation

- `src/server/security/ssrf.ts` resolves every hostname, rejects internal or non-public addresses, validates all resolved addresses, pins the chosen IP for the connection, revalidates every redirect, and enforces scheme, port, content-type, timeout, and size limits.
- `src/server/services/crawler.ts` applies depth, page, redirect, size, content-type, timeout, and same-origin limits. Crawl fetches use a budget reservation before the fetch is attempted (`src/server/services/research.ts`).
- Provider calls use server-only process credentials, bounded timeouts, and abort signals; `BRIGHTDATA_API_TOKEN` is never exposed to the browser and is included in the API error-redaction list (`src/server/config/providers.ts`, `src/server/api/http.ts`, `src/server/providers/`).
- Credential preflight runs in both Product B processes: the web development-execute route asserts the token before starting execution, the worker logs a warning at startup when it is absent, and staged execution asserts it again before reserving spend. `AUDIT_BRIGHTDATA_ENABLED` defaults to disabled and only the explicit value `1` permits Bright Data work; the check is enforced before paid authorization and at the job boundary. The repository-root `.env` is not a fallback; `apps/audit/.env` must be available to each process (`src/server/config/preflight.ts`, `src/server/config/env-file.ts`).
- Development execution is unavailable in production, requires four independent environment gates plus a runtime token comparison, and records `dev_execution_authorized` with a developer actor (`src/server/config/development.ts`, `src/server/services/development-execution.ts`).
- Status and development endpoints accept the access token and authorization token only in request bodies, use strict schemas and rate limits, and return `Cache-Control: no-store` (`src/routes/api/audits/`).
- Raw provider responses stay in provider-result and provider-metadata columns. Derived mentions, citations, and scores are written to separate tables with evidence references (`src/server/services/analysis-persistence.ts`).
- Checkout accepts only a scoped access token and server-owned price configuration. Stripe secrets are server-only, test-mode keys are enforced, webhook signatures are verified from the raw body before state changes, and event IDs plus payload hashes prevent duplicate or altered retries (`src/server/config/payment.ts`, `src/server/payments/stripe.ts`, `src/server/services/payment-webhook.ts`).
- Deferred execution resume requires `AUDIT_OPERATOR_AUTHORIZATION_TOKEN` in the request body, uses a constant-time comparison, and is rate limited. The token is redacted from API logs and is not accepted from customers (`src/server/config/operator.ts`, `src/routes/api/audits/resume-deferred.ts`).
- Report emails use a server-only Resend adapter keyed by `AUDIT_EMAIL_API_KEY`; the browser never sees the key or provider response (`src/server/email/email-provider.ts`). The body contains persisted report facts, the generated PDF, and an opaque expiring link: no reference, database ID, credential, or raw provider text (`src/server/email/email-template.ts`). Delivery failures are reduced to bounded codes and never change audit status or block the independent token-authorized PDF download (`src/server/email/email-delivery.ts`).

## Threat model

Customers can submit arbitrary brand and competitor URLs. Provider answers can contain arbitrary URLs and text. Stripe can deliver high-volume webhook retries. Report links can be forwarded. All of these inputs must be treated as untrusted.

```mermaid
flowchart TD
    A[Submitted URL] --> B[Parse and normalize]
    B --> C{Scheme http or https?}
    C -- no --> X[Reject]
    C -- yes --> D{No credentials, allowed port, valid hostname?}
    D -- no --> X
    D -- yes --> E[Resolve DNS]
    E --> F{All resolved IPs public?}
    F -- no --> X
    F -- yes --> G[Request with timeout and size cap]
    G --> H{Redirect?}
    H -- yes --> A
    H -- no --> I[Validate content type and store bounded result]
```

## Verified website discovery controls

- `POST /api/brand-discovery` is rate limited by client IP and parses a strict `{ websiteUrl }` body (`apps/audit/src/routes/api/brand-discovery.ts`).
- Discovery reuses `safeFetch` with the existing DNS, redirect, port, content-type, timeout, and response-size controls, and rejects a final URL on a different site (`apps/audit/src/server/services/brand-discovery.ts`, `apps/audit/src/server/security/ssrf.ts`).
- Submission revalidates the discovered page host against the submitted website before persisting it (`apps/audit/src/server/services/submission.ts`).

## Input validation

All controls in this section are **Proposed**.

- Repeat every client validation rule on the server; client validation is convenience, not security (`apps/audit/src/lib/audit-validation.ts:27-55`).
- Reject unknown fields, duplicate JSON keys, oversized payloads, control characters, and non-string values where strings are expected.
- Normalize Unicode, trim whitespace, collapse repeated whitespace, and lowercase email for lookup.
- Store both submitted and normalized values where normalization affects decisions.
- Validate country, platform, and model values against approved allowlists rather than free text once those lists are approved.
- Apply length caps to brand name, category, description, competitor names, prompts, and URLs.
- Prompt text is data, never instructions to the system. It must not alter worker settings, cost limits, or report logic.

## Website URL and SSRF prevention

- Require absolute `http://` or `https://` URLs with a hostname.
- Allow ports 80 and 443 only; reject explicit alternate ports.
- Reject userinfo credentials such as `https://user:pass@example.com`.
- Reject IP literals, IPv6 literals, bracketed hosts, and internal names unless a specific public-IP exception is approved.
- Normalize IDNA hostnames, strip trailing dots, lowercase the host, and reject empty or malformed labels.
- Resolve DNS before connecting and validate every returned address.
- Block loopback, private, link-local, multicast, reserved, unspecified, carrier-grade NAT, documentation, benchmarking, and IPv6 unique-local ranges. Include IPv4-mapped IPv6 checks.
- Block cloud metadata endpoints, including link-local metadata addresses and metadata hostnames.
- Pin the validated address for the connection when the HTTP client supports it; otherwise route through an egress proxy that enforces the same policy. Revalidate on retries to reduce DNS-rebinding exposure.
- Follow at most an approved small number of redirects. Re-run the full URL and DNS validation on every hop.
- Reject scheme downgrades, alternate ports, credentials introduced by redirects, and invalid certificates.
- Apply connect timeout, total timeout, maximum response bytes, and allowed content types.
- Never fetch from private network space, Cloud SQL internal addresses, object-storage internal endpoints, or admin endpoints.
- Fail closed on DNS errors, ambiguous resolution, or proxy policy errors.

**Unverified assumption:** the chosen HTTP client and deployment network can enforce pinned-IP egress. If not, an egress proxy is mandatory before launch.

## Domain and URL restrictions

- Customer brand and competitor URLs are public-web only.
- Provider-returned URLs must pass the same validator before crawling.
- A domain allowlist is optional but may be approved for high-risk launch stages.
- Do not derive internal routing, file paths, object keys, or SQL values from submitted URLs.
- Object paths are generated from opaque audit IDs, not customer domains.

## Rate limiting and abuse prevention

- Rate-limit intake submission, checkout creation, status polling, report-token redemption, and checkout retries.
- Use layered keys: source IP, contact email hash, audit ID, and report-token hash.
- Enforce duplicate-submission fingerprints and a bounded number of active audits per email.
- Apply stricter limits to checkout creation than to read-only status checks.
- CAPTCHA or an equivalent human check is a decision requiring approval before public launch.
- Webhook endpoints rely on signature verification rather than IP allowlisting.
- Worker-side provider calls are bounded by the cost gate, not by client retries.

## Secure report access

- Generate a cryptographically random opaque token and store only its hash in `audit_report_tokens`.
- Tokens have expiry, maximum use count, revocation state, and last-used time.
- Customers access the PDF through the audit app; they never receive a permanent public object URL.
- The app streams from private object storage using a short-lived signed URL or direct authorized read.
- Responses use `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
- Token lookup uses constant-time comparison of hashes where applicable.
- Tokens are never logged, included in analytics, or embedded in error reports.
- Expired or revoked links render a generic expired page that does not confirm whether an audit exists.
- Self-service renewal requires an approved customer access model. Without accounts, renewal is an authenticated support operation.

## Customer data isolation

- Use a dedicated database role with access only to the audit database.
- Scope every query by `audit_id` and an authorized actor context; no unscoped customer list endpoints.
- Treat opaque audit references as capability-like but weaker than report tokens; status pages must not expose contact email or URLs unnecessarily.
- Admin operations require separate authentication and write audit events with actor identity.
- Logs and metrics use `audit_id` and event types, not customer PII or raw prompt text.
- Product A dashboards and jobs must not read Product B tables.

## API authentication and authorization

| Surface                   | Proposed control                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------------- |
| Intake submission         | Public with validation, rate limit, and abuse checks                                         |
| Checkout creation         | Public but rate-limited; requires a valid frozen audit and server-generated idempotency key  |
| Status page               | Opaque audit reference plus a proof such as email-bound token; exact model decision required |
| Report download           | Opaque report token with expiry and use limits                                               |
| Stripe webhook            | Raw-body signature verification only                                                         |
| Worker/internal endpoints | Service identity or private network controls                                                 |
| Admin operations          | Organization-independent admin identity with audited actions                                 |

Product A's Better Auth organization/session model is not reused for Product B. It is designed for the dashboard's multi-tenant accounts, not a one-time checkout product.

## Secret management

- Use GCP Secret Manager or equivalent for the audit database URL, Stripe secret key, Stripe webhook secret, AI provider keys, email key, report-token HMAC key, and any cost-table signing material.
- Inject secrets only into server and worker processes. Never import them into client bundles or Vite-exposed variables.
- Use least-privilege service identities and separate secrets for development, staging, and production.
- Rotate secrets without redeploying client code where possible.
- Do not reuse Product A's database-stored provider credentials or `ELMO_ENCRYPTION_KEY` flow (`packages/config/src/env-registry.ts:243-250`).
- Never commit secrets, fixtures with real tokens, or provider invoice data.

## Webhook security

- Verify the signature against the raw body before parsing or logging payload contents.
- Enforce timestamp tolerance and reject replayed event IDs via the unique event store.
- Verify business invariants: payment amount, currency, audit ID, config hash, and payment status.
- Treat metadata as untrusted until it matches the database record.
- Return non-2xx for invalid signatures so Stripe retries only legitimate delivery failures; return 2xx for duplicates after recording them as no-ops.

## Data retention and deletion

- Define separate retention windows for intake data, provider results, PDF objects, usage records, financial records, and event logs. All windows are decisions requiring approval.
- On deletion, remove or anonymize contact email and prompt text, delete PDF objects, revoke report tokens, and redact event payloads.
- Retain financial and usage records only for the approved accounting period.
- Apply deletion to backups according to the approved backup lifecycle.
- Raw provider responses are bounded and retained only as long as needed for report generation and dispute review.

## Decisions required

- CAPTCHA or equivalent abuse prevention.
- Customer access model for status and report renewal.
- URL domain allowlist versus public-web-only policy.
- PII encryption approach and key ownership.
- Retention windows and deletion SLA.
- Egress proxy requirement and network policy owner.
