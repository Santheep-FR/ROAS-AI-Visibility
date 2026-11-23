# AGENTS.md

## What this is

Elmo tracks how AI answer engines mention, cite, and describe brands (AEO). pnpm + Turborepo monorepo, Node.js 24 (`engines`), TypeScript, PostgreSQL.

`apps/web` product dashboard (TanStack Start + Vite, port 3000) · `apps/worker` pg-boss jobs (AI runs, citations, reports) · `apps/www` marketing site, docs, blog (port 3001) · `apps/cli` `@elmohq/cli` deployment CLI · `packages/lib` shared logic, Drizzle schema/migrations · `packages/ui` shared shadcn-based UI components · `packages/docs` user-facing MDX rendered by `apps/www` · `packages/deployment` deployment-mode config, per-mode auth hooks, cloud billing/email · `packages/config` env validation, constants/types · `packages/api-spec` OpenAPI · `e2e/` Playwright.

Full setup instructions: `packages/docs/content/docs/developer-guide/`.

## AI context

- Start at `docs/ai-context/README.md` and load one routed module, not all of them.
- Trust order: committed source → `docs/ai-context/` → Graphify output → user-facing docs. Verify code claims against source, cite `file:line`, and label graph-derived findings.
- Consult Graphify only as described in `docs/ai-context/graphify.md`. Never rebuild, re-extract, recluster, or regenerate the graph without explicit instruction; its output is local and uncommitted.
- Keep searches targeted. No full-repository reads or repeated broad scans.
- After a meaningful change, update the relevant `docs/ai-context/` module in the same change; triggers are in its `README.md`.

## Commands

`pnpm dev` all servers · `pnpm test` unit tests · `pnpm build` all packages · `pnpm format` Biome format · `pnpm lint` Biome check (errors only; warnings not gated) · `pnpm lint:fix` autofix.

- Don't run formatting, linting, type checks, or tests after every change — only to diagnose or when asked. Before handing work back or opening a PR, `pnpm lint` must pass; CI fails on it. Fix errors; never silence one with `biome-ignore`.
- Migrations: from `packages/lib`, `pnpm exec drizzle-kit migrate` — NEVER RUN UNLESS EXPLICITLY INSTRUCTED. E2E tests need Playwright browsers (`pnpm exec playwright install`) and a running app; they are separate from unit tests.
- shadcn components: install via CLI (`pnpm dlx shadcn@latest add <component>`) from `packages/ui` or `apps/www` (each has its own `components.json`) — never hand-create.

## Tests

Test purpose and externally observable behavior, not implementation shape. Don't test internal helpers, component structure, configuration objects, or incidental markup unless that form is a supported contract. Prefer user outcomes, public APIs, business rules, failure modes, regressions. A refactor that preserves behavior should not require test changes.

## Package management and supply-chain security

- Always pnpm. Never install or run dependencies with npm, yarn, or npx. A dependency used by more than one package is versioned once in the `catalog` of `pnpm-workspace.yaml` and consumed as `"catalog:"`; peer dependency ranges stay as written.
- Never weaken or bypass supply-chain controls (`minimumReleaseAge`, `trustPolicy: no-downgrade`, `blockExoticSubdeps`, `allowBuilds`): no `minimumReleaseAgeExclude` entries, no flipping `allowBuilds` to `true`, no suppressed audit advisories, no removed `overrides`. If an install fails because of them, that is the system working — report it, don't work around it.

## Environment

`.env` must exist at the repo root and `apps/web/.env` (Vite reads its project root; the worker reads the latter via `--env-file`). Local minimum: `DATABASE_URL`, `DEPLOYMENT_MODE=local`, `BETTER_AUTH_SECRET`, `ELMO_ENCRYPTION_KEY` (`openssl rand -base64 32`), `APP_URL`/`VITE_APP_URL`, `DISABLE_TELEMETRY=1`, `SCRAPE_TARGETS` plus its provider keys. One direct LLM key (`OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `MISTRAL_API_KEY`) is required for onboarding and Opportunities; the worker needs `TYPESAFE_API_KEY` or `OPENROUTER_API_KEY` to call Jev. UI-only work needs no keys: `SCRAPE_TARGETS=stub:stub`, `ONBOARDING_LLM_TARGET=stub:stub`, `TYPESAFE_API_KEY=stub`.

## Git workflow

Work in PRs against `main`. Commit as you go in small atomic commits; never rewrite history (amend, rebase, force-push). Commit subjects are plain imperative sentences with no conventional-commit prefix: `paginate top cited domains`, not `feat(web): paginate top cited domains`. Don't bump package versions; releases go through Changesets. No coding-agent attribution in commits or PR descriptions.

## Private data

Unless explicitly authorized, never put identifying information or non-public stats into PR descriptions, commit messages, or committed text (code, comments, tests, fixtures, docs, changesets), including anything from MCP servers, databases, or APIs: customer or user names, emails, domains, conversion rates, revenue, billing, cloud usage, traffic, or other non-public figures. Describe generally or use placeholders.

## Comments and docs

Comments should be rare; default to none. Add one only for a non-obvious why (workaround, surprising constraint, external quirk). Never restate code, add section labels or signature-echoing docstrings, or narrate a change. The same applies to docs and this file: nothing derivable from the repo, no prior-behavior descriptions, no issue references in code.

## Copy and UI text

Use APA Style title case for non-prose text (titles, headings, buttons, nav items, tabs, labels, table headers, chart titles); sentences stay in sentence case. No dark mode.

## Changesets

Add one only for user-facing changes (something an end user would notice): one short product-focused sentence, default `patch`, scoped to affected packages. If a non-package directory breaks Changesets tooling, fix the tooling rather than inventing versions. Never for `apps/www`.
