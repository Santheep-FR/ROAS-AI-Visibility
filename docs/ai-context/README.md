# AI context

Agent-only working notes for this repository. Not user-facing documentation: this directory is not listed in `packages/docs/content/docs/developer-guide/meta.json` and is not rendered by `apps/www`. Keep it short, cited, and current.

## Trust order

1. Committed source (`apps/`, `packages/`, `e2e/`, config files)
2. This directory
3. `graphify-out/` (local, uncommitted graph output)
4. User-facing docs in `packages/docs/`

When surfaces disagree, source wins. See `verification.md`.

## Router

| Question | Read |
|---|---|
| Where does X live, what owns a package, which files are generated? | `repo-map.md` |
| How does a prompt run reach a provider, and where is the answer stored? | `scraping-pipeline.md` |
| Which table, queue, handler, or cron is involved? | `data-and-jobs.md` |
| Is a structural or cross-cutting question worth a graph traversal? | `graphify.md` |
| How do I verify a claim or handle doc drift? | `verification.md` |

Read one module, not all of them. For anything not covered, use targeted grep/read on source, then add a short entry here only if the answer will be needed again.

## Maintenance

Update the routed module in the same change that alters its subject. Triggers:

- a new or removed app, package, entry point, or generated file
- a schema, migration, table, queue, job, or cron change
- a provider or external-integration change
- a deployment-mode or auth change
- a correction to these notes or to user-facing docs

Steps: change only the relevant module; keep prose minimal and cite `file:line`; do not copy whole files or whole user-facing doc sections here; record the verification date on flow descriptions; leave `pnpm lint` to changes it actually gates (these are Markdown files).
