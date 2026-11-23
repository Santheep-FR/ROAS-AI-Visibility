# Source verification

## Trust order

Committed source → `docs/ai-context/` → `graphify-out/` → user-facing docs. A user-facing doc is a description, not an authority.

## Protocol

1. Locate with the router in `README.md`, targeted grep, or a graph query.
2. Open the exact file and read the relevant span. Generated files (`routeTree.gen.ts`, hey-api outputs, migrations) are evidence of generated output, not of source intent.
3. Cite `path:line` for every code claim. Distinguish graph-derived findings from source-verified ones in answers.
4. If a claim cannot be verified, say so rather than filling the gap with inference.

## Known drift

- `packages/docs/content/docs/developer-guide/architecture.mdx:85` lists an `evaluations` table; the schema has `prompt_runs` (`packages/lib/src/db/schema.ts:136`).
- `architecture.mdx:102` describes `ScrapeResult` as carrying `textContent` and `citations`; `packages/lib/src/providers/types.ts:14` defines `rawOutput`, `webQueries`, and `modelVersion`. Text and citations are derived later in `derive-runs`.

When drift is found: trust source, correct the relevant `docs/ai-context/` module, and fix user-facing docs only when in scope or explicitly approved. Record the correction date in the module.

## Scope and privacy

Keep searches bounded: glob or grep a directory before opening files, and cap output. Don't dump whole files or directories into context to answer a narrow question. Never copy identifying information or non-public stats from MCP servers, databases, or APIs into these notes, commits, or PRs; see root `AGENTS.md`.
