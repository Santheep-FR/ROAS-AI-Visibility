# Repository map

Source-verified 2026-12-02. Re-open cited files before relying on line numbers.

## Packages

| Path | Responsibility | Entry points |
|---|---|---|
| `apps/web` | Dashboard and REST API (`/api/v1`), TanStack Start, port 3000 | `src/routes/`, `src/server/`, `src/routeTree.gen.ts` |
| `apps/worker` | pg-boss job runner | `src/index.ts`, `src/handlers.ts`, `src/jobs/` |
| `apps/www` | Marketing site, user docs, blog, port 3001 | `src/routes/`, `public/` |
| `apps/audit` | Standalone audit storefront with three-field intake, website-derived brand discovery, submission/status/report/dev APIs, health check, verified checkout, authenticated execution delegation to Product A, preserved PDF/email delivery, isolated Drizzle schema and migrations, standalone worker, TanStack Start, port 3002 | `src/routes/`, `src/routes/api/health/index.ts`, `src/routes/api/brand-discovery.ts:41`, `src/server/services/product-a-client.ts`, `src/server/services/product-a-execution.ts`, `src/server/services/job-dispatch.ts`, `src/server/reports/`, `src/server/email/`, `src/server/services/`, `src/server/worker.ts`, `src/server/db/migrations/`, `src/routeTree.gen.ts`, `deploy/`, `../docker/Dockerfile.audit`, `../docker/compose.audit.prod.yml`, `../docker/caddy/ai-audit.roas.in.caddy` |
| `apps/cli` | `@elmohq/cli` Docker Compose deployment CLI | `apps/cli/` |
| `packages/lib` | Shared logic, Drizzle schema/migrations, providers | `src/db/schema.ts`, `src/providers/index.ts` |
| `packages/audit-contract` | Dependency-free external-audit request/result Zod schemas shared by Product A and Product B | `src/external-audits.ts` |
| `packages/ui` | Shared shadcn-based components | `packages/ui/` (`components.json`) |
| `packages/docs` | User-facing MDX content | `content/docs/` |
| `packages/deployment` | Deployment-mode config, auth hooks, cloud billing/email | `packages/deployment/` |
| `packages/config` | Env validation, constants/types | `src/env-registry.ts`, `src/plans.ts` |
| `packages/api-spec` | OpenAPI spec | `packages/api-spec/` |
| `e2e/` | Playwright and Bruno API suites | `e2e/` |

Node.js 24 is enforced via `engines`; pnpm workspaces with Turborepo; TypeScript; PostgreSQL.

Don't hand-edit generated files: `apps/web/src/routeTree.gen.ts`, `apps/audit/src/routeTree.gen.ts`, hey-api outputs, Drizzle migrations, `apps/www/.source/`, `apps/www/public/.well-known/agent-skills/`. Change the source and re-run the generator, as described in `packages/docs/content/docs/developer-guide/{commands,ai-policy}.mdx`.

## Runtime topology

`apps/web` writes pg-boss jobs into PostgreSQL → `apps/worker` creates queues and cron schedules (`apps/worker/src/index.ts:31`), registers handlers (`apps/worker/src/handlers.ts:45`) and runs jobs → providers return answers → raw answers and aggregates are written back to PostgreSQL → the dashboard reads them. Paid Product B audits enter through the authenticated `/api/v1/external-audits` routes (`apps/web/src/routes/api/v1/external-audits/`) and execute on the dedicated `external-audit` queue, isolated from tracked-brand reports; Product B polls for completion, imports the result into its own report pipeline, and sends its own PDF email. Product B `audit-web` and `audit-worker` reach Product A over a shared external Docker network, not a public route. Source-verified 2026-12-02.

Production Nitro builds externalize and trace `pg`, and Product B additionally traces `unicode-properties*`: without them, Nitro bundles `pg-pool` into the server chunk (`poolFactory` throws at module load) or omits `data.trie` needed by PDFKit fontkit (`apps/web/vite.config.ts:38`, `apps/audit/vite.config.ts:35`).

## Our Pages analysis

Source-verified 2026-11-23. `getOurPagesMatrixFn` (`apps/web/src/server/our-pages.ts`) reads the latest answer per prompt/model through `resolveCitationScope` (`apps/web/src/server/citation-scope.ts`), a server-only helper kept out of client bundles because its database imports pull Node `pg` into the browser. `buildOurPageAnalysis` (`apps/web/src/lib/our-pages-analysis.ts`) derives statuses from `run_mentions.brand_mentioned` and owned citations matched against `brands.website + additional_domains` via `inDomainSet`. The page (`apps/web/src/components/dashboard-pages/our-pages-page.tsx`) and Excel export (`apps/web/src/lib/our-pages-export.ts`) share that result, so cards, matrix, gaps, and evidence use one dataset. Matrix columns come only from models with scoped runs (`our-pages-analysis.ts:120-131`); the coverage strip compares them with server-derived `brand.trackedTargets` (`server/brands.ts:68-107`) and labels configured platforms with no successful runs as collection gaps rather than zero results.

## External systems

- PostgreSQL holds both application data and pg-boss queue state.
- Eleven provider implementations are registered in `packages/lib/src/providers/index.ts:29`: `searchapi`, `olostep`, `brightdata`, `oxylabs`, `cloro`, `dataforseo`, `openai-api`, `anthropic-api`, `mistral-api`, `openrouter`, `stub`. Product B's paid execution no longer calls providers; it delegates to Product A over an authenticated internal API. Legacy Bright Data adapters remain in `apps/audit/src/server/providers/` behind the disabled kill switch and are not dispatched. Source-verified 2026-11-27.
- Jev (TypeSafe) is pinned to `jev-1.13.0` via `api.typesafe.ai`, or `typesafe/jev-1.13` via OpenRouter (`apps/worker/src/mention-judge/jev.ts:4`).
- Sentry reports errors; `packages/lib/src/secrets` refreshes stored credentials.

Setup and commands: `packages/docs/content/docs/developer-guide/{development-setup,commands,configuration}.mdx`. Product framing: root `README.md`. Contribution workflow and CLA: `CONTRIBUTING.md`.
