# Open Decisions

This directory records the original Phase 3A decisions. The verified baseline below reflects the current Product B implementation.

## Status labels

| Label                          | Meaning                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------- |
| **Verified implementation**    | Present in `apps/audit` source; cited to a repository file and line.                          |
| **Existing Product A pattern** | Source-verified behavior in another app or package; context only, not automatically reusable. |
| **Proposed**                   | Phase 3A design recommendation; not implemented and not approved.                             |
| **Unverified assumption**      | Plausible but not checked against source, infrastructure, or vendor documentation.            |
| **Decision required**          | Needs explicit approval before Phase 3B implementation.                                       |

## Verified implementation baseline

- `AuditProvider` holds `brandDetails` (website URL, country, contact email), website-derived `brandProfile`, the discovered page, `competitors`, and `prompts` in React state (`apps/audit/src/lib/audit-state.tsx`, `apps/audit/src/lib/audit-types.ts`).
- The only required intake fields are website URL, target country, and contact email. Brand name, category, description, products, and services are derived from homepage title, metadata, Open Graph, structured data, and visible text (`apps/audit/src/routes/brand-details.tsx`, `apps/audit/src/server/services/brand-discovery.ts`).
- Discovery never infers identity from the domain alone. It uses the existing SSRF-safe fetch, rejects cross-site redirects, and exposes a correction panel when discovery fails or is incomplete (`apps/audit/src/server/services/brand-discovery.ts`, `apps/audit/src/routes/api/brand-discovery.ts`).
- Current client limits are five competitors and twenty prompts (`apps/audit/src/lib/audit-validation.ts`).
- Example prompts use the discovered category, target country, and first detected product or service; no separate AI generation call occurs (`apps/audit/src/lib/example-prompts.ts`).
- The review screen submits the audit and shows a checkout placeholder; no payment is created (`apps/audit/src/routes/review.tsx`).
- Product B has an isolated database, API server routes, and a standalone execution worker (`apps/audit/src/server/`).

## Decisions requiring approval

### Commercial choices

| Decision                                  | Proposed starting point                                                 | Why it matters                                                                     | Status            |
| ----------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------- |
| One-time price and currency               | Decision required; do not derive from Product A subscriptions           | Drives Stripe amount, cost ceiling, and refund policy                              | Decision required |
| Included prompt count                     | Configurable cap; do not assume the current client value of 20 is final | Controls paid fan-out and report scope                                             | Decision required |
| Included platform count and platform list | Configurable allowlist                                                  | Controls vendor mix, cost, and report comparability                                | Decision required |
| Runs per prompt                           | Configurable, starting proposal must be approved                        | Linear multiplier for paid requests                                                | Decision required |
| Research, judge, and crawl request limits | Separate configurable caps                                              | These can dominate cost even when prompt count is small                            | Decision required |
| Refund policy and refund window           | Decision required                                                       | Determines whether execution stops on refund and whether reports remain accessible | Decision required |
| Duplicate audit re-order policy           | Allow only after an explicit new submission with a new dedupe bucket    | Prevents accidental double charging                                                | Decision required |

### Execution choices

| Decision                               | Proposed starting point                                                    | Why it matters                                                      | Status            |
| -------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------- |
| Maximum estimated cost per audit       | Must be lower than approved price; exact value deferred                    | Hard commercial guardrail                                           | Decision required |
| Maximum actual recorded cost per audit | Same cap as estimate, with explicit manual override process                | Prevents unbounded spend if pricing tables are stale                | Decision required |
| Per-audit concurrency                  | Small fixed cap, separate from global worker concurrency                   | Avoids cost spikes and vendor rate limits                           | Decision required |
| Maximum retries per external operation | Small bounded number; no whole-audit queue retry                           | Product A avoids queue retries for fan-out jobs for the same reason | Proposed          |
| Supported countries and locales        | Allowlist; free-text current intake must be mapped or rejected server-side | Affects provider options and report wording                         | Decision required |
| AI platform list and model versions    | Versioned allowlist in execution configuration                             | Required for reproducible paid runs                                 | Decision required |
| Research settings                      | Configurable depth and request ceiling                                     | Untrusted fetching and cost exposure                                | Decision required |
| Citation-analysis settings             | Configurable crawl/judge ceilings                                          | Determines report evidence and cost                                 | Decision required |
| Composite score weighting              | Decision required                                                          | Affects report semantics, not execution legality                    | Decision required |

### Security and data choices

| Decision                                      | Proposed starting point                                                                  | Why it matters                                     | Status            |
| --------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------- | ----------------- |
| CAPTCHA or equivalent abuse prevention        | Decision required before public launch                                                   | Public checkout endpoints are an abuse target      | Decision required |
| Customer accounts versus token-only access    | Token-only initially, with admin recovery                                                | Simplifies launch but affects self-service reissue | Decision required |
| Report link lifetime and renewal              | Short-lived opaque token; renewal path requires approval                                 | Balances security with customer convenience        | Decision required |
| PII encryption at rest                        | Decision required; DB-level encryption plus application-level email protection candidate | Contact email and report access are sensitive      | Decision required |
| Data retention and deletion window            | Decision required; keep financial records longer than operational data                   | Conflicts with complete deletion requests          | Decision required |
| Allowed website URL domains                   | Public HTTP/HTTPS only; optional allowlist decision                                      | SSRF risk remains even with protocol checks        | Decision required |
| Use of an egress proxy or Cloud NAT allowlist | Proposed requirement for worker egress                                                   | Needed to enforce private-IP and metadata blocking | Proposed          |

### Infrastructure and operations choices

| Decision                                                     | Proposed starting point                                                                                                        | Why it matters                                             | Status            |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- | ----------------- |
| Separate logical database versus separate Cloud SQL instance | Separate logical database on the existing instance initially; separate instance if isolation requirements demand it            | Cost versus blast-radius isolation                         | Decision required |
| Worker hosting                                               | Dedicated Cloud Run worker service with one minimum instance; reconsider scheduled Cloud Run Jobs if idle cost is unacceptable | pg-boss workers need a long-running process                | Decision required |
| Queue storage                                                | pg-boss schema inside the audit database                                                                                       | Avoids a new queue service at low volume                   | Proposed          |
| Object storage bucket and region                             | Private GCS bucket in the same region as the app                                                                               | Affects latency, residency, and cost                       | Decision required |
| Email sender and templates                                   | Decision required                                                                                                              | Needed for payment receipts and report links               | Decision required |
| Stripe account and webhook endpoint                          | Decision required                                                                                                              | Checkout and webhook secrets are environment-specific      | Decision required |
| Error and observability destination                          | Isolated audit project or dataset in the existing tool                                                                         | Avoids mixing Product B customer data into Product A views | Decision required |
| Recovery SLA for failed executions                           | Decision required                                                                                                              | Determines reconciliation cadence and alerting             | Decision required |

## Assumptions requiring verification

- **Unverified assumption:** the current repository has no Product B payment, queue, database, or AI provider code. This was observed in Phase 1–2 source and in the database conventions investigation, but must be re-checked immediately before implementation.
- **Unverified assumption:** Product A provider adapters can be reused only after being made configuration-injective and independent of Product A secrets, database state, and job policy. No refactor is authorized in Phase 3A.
- **Unverified assumption:** GCP Cloud SQL, Cloud Run, GCS, and Secret Manager are available to the team. They are preferences from prior discussion, not verified infrastructure in this phase.
- **Unverified assumption:** vendor pricing can be represented by configurable unit-rate tables. Actual invoice reconciliation behavior depends on each vendor and must be verified before a cost table is trusted.
- **Unverified assumption:** the existing client-side limits of five competitors and twenty prompts are product decisions rather than temporary UI values.

## Approval gate

Phase 3B must not begin until the following are approved in writing:

1. Price, currency, and refund policy.
2. Prompt, platform, run, research, judge, and crawl limits.
3. Estimated and actual cost ceilings.
4. Customer access model and report-link lifetime.
5. Retention and deletion policy.
6. Worker hosting model and database isolation level.
7. Stripe account, email sender, and provider credentials ownership.
