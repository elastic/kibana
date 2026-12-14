# AGENTS.md

Guidance for agents adding or changing connector specs in this package (`src/specs/<vendor>/`, `src/auth_types/`). Pooled client types in `src/lib/clients/` have their own [AGENTS.md](./src/lib/clients/AGENTS.md).

## Read first

- The package [README.md](./README.md).
- The skills in `.claude/skills/`: `create-connector`, `build-connector` or `update-connector` while writing, and `review-connector` on your own diff before you open the PR, including the contract tests it runs.

## Hard rules

These are the points reviewers and Libra raised repeatedly on recent connector PRs that the contract tests do not catch.

1. **Bound what the tests don't.** Numbers and page sizes get limits, the combined payload is bounded, and blank strings are rejected where the vendor treats an empty value as "omit" or "no condition".
2. **Pin the boundary in the schema.** Token and auth URLs are HTTPS-only and fixed or validated on the server side, not only hidden in the form. Do not send a credential to a caller-chosen host or let a redirect carry it to another origin. Validate IDs that you put into URL paths or query strings.
3. **Do not return or log secrets.** Action outputs and step inputs can end up in logs and execution history. Do not add actions that return credentials, and ask for the narrowest OAuth scopes the actions need.
4. **Use the framework's limits.** Rely on its timeouts and response-size limits instead of adding custom ones. For actions that make several requests (paging, polling), bound the total. Meter egress (clients [AGENTS.md](./src/lib/clients/AGENTS.md) rule 6).
5. **Check the vendor API.** Verify endpoints, defaults, pagination and field semantics against the vendor's documentation, and link it in the PR.
6. **Say what each action does.** `scope` matches the real side effects. Keep costly or irreversible actions out of agent tools (`isTool: false`), and give a destructive action an inverse where the vendor has one.
7. **Ids are permanent.** Use a descriptive, non-abbreviated connector id.
8. **Keep the docs page in step** with the spec (action names, labels, scopes, the marker for actions agents cannot call); see `docs/AGENTS.md`.
