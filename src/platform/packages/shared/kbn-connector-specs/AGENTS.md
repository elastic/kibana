# AGENTS.md

Guidance for agents adding or changing connector specs in this package (`src/specs/<vendor>/`, `src/auth_types/`). Pooled client types in `src/lib/clients/` have their own [AGENTS.md](./src/lib/clients/AGENTS.md).

## Read first

- The package [README.md](./README.md).
- The skills in `.claude/skills/`: `create-connector`, `build-connector`, or `update-connector` while writing, and `review-connector` on your own diff before opening the PR, including the contract tests it runs.

## Additional hard rules

`review-connector` and the contract tests cover most connector review checks. Also enforce these gaps they do not check:

1. **Bound what the tests don't.** Give numbers and page sizes explicit limits, bound the combined serialized payload in UTF-8 bytes, and reject blank strings where the vendor treats an empty value as "omit" or "no condition".
2. **Use the framework's limits and metering.** Rely on its timeouts and response-size limits instead of adding custom ones, bound total work for multi-request actions (paging, polling), and meter egress (see clients [AGENTS.md](./src/lib/clients/AGENTS.md) rule 6).
3. **Ids are permanent.** Use a descriptive, non-abbreviated connector id.
