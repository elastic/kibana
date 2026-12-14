# Kibana review guidance

- When reviewing authorization and data isolation, treat Kibana Spaces isolation and Saved Objects security as explicit security boundaries.
- Read the root `AGENTS.md` sections "Test quality", "Data and Privilege Safety" and "Contribution Hygiene", and apply them to the diff as review checks. They list the problems reviewers raise most often. Report a violation only when you can point to the line and the concrete consequence.
- Tests: for each new guard, branch, limit or error path, check that a test would fail if that line were removed or inverted. Report tests that assert only keys, counts or call presence, that mock the path under change, or that pass without the fix.
- Elasticsearch calls: check that `timed_out`, `_shards.failed`, bulk `errors` and `updateByQuery` / `deleteByQuery` failures are handled before a result is treated as complete, and before any destructive step.
- Internal-user paths: for code that runs as the internal user (event, cascade, task or background handlers), check that the caller's privilege and space are re-checked. In a touched route file, compare `security.authz` across all routes in the file.
- Documentation drift: when behavior, limits or names change, check that docs, READMEs, OpenAPI text, comments and the PR description still match the code. Report claims the code does not guarantee (for example "idempotent", "always", "any").
- Bounds: new schemas for non-HTTP input (workflow steps, connector specs, tasks, agent tools) need the same bounds as HTTP request schemas.
- Do not report formatting, naming or ordinary lint issues.
