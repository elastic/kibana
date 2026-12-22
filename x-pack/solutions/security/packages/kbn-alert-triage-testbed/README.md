# @kbn/alert-triage-testbed

A labelled alert corpus for evaluating first-line alert filters. Dev only; makes no model calls.

Events are generated from rule definitions, indexed, and turned into alerts by running the real prebuilt rules through Rule Preview. Labels (`attack`, `benign`, `expected_middle`) come from how each scenario is constructed, not from a model. Each record carries its provenance (`authored`, `replay`, `replay-edit`, `generated`, `llm-drafted`, `real`) and a split (`dev` or `test`, assigned by rule so a rule never appears in both).

## CLI

`node x-pack/solutions/security/packages/kbn-alert-triage-testbed/scripts/testbed.js <command>`

| Command | What it does |
|---|---|
| `render-pack <corpus dir>` | Index the pack events and run the rules in Rule Preview. `--reset-streams` first deletes the whole standard data streams the pack writes to (for example the CloudTrail, Okta, GitHub and Kubernetes streams), including data that is not the test bed's, and clears preview alerts for the pack rules. It prints the stream names first. Use it on a local stack only. Without it, only events labelled as the test bed's are removed. |
| `render-replay <corpus dir>` | Replay recorded events against the stack. Changes the stack (clones hosts). |
| `validate <corpus dir>` | Check the manifest and records. |
| `report <corpus dir>` | Print the acceptance criteria and the shortcut gates (exact-value and field-presence giveaways), plus a crude no-model indicator rule for reference. `--family <variant kind>` scopes the gates to one twin family. |
| `merge`, `review-sample`, `import-legacy`, `export-legacy` | Combine corpora, draw a sample for label review, and convert the earlier sample format. |

Connection flags default to a local stack (`--es`, `--kibana`, `--user`, `--password`). The user is `elastic` and the default password is the local dev one. To use an API key instead, set `ES_API_KEY` (or `ELASTIC_API_KEY`) in the environment; it replaces the user and password and is never taken from a flag.

A command that writes to a stack (`render-pack`, `render-replay`) refuses a non-local `--es` or `--kibana` address unless `--allow-remote` is given. `render-pack --reset-streams` on a non-local address also needs `--allow-remote-reset`, because it deletes whole data streams. Whether the commands work against a hosted deployment (Rule Preview, the internal prebuilt-rules API) has not been verified.

This is a separate tool from the data generator in `security_solution/scripts/data`, which has its own `--packs` concept (technology-watch packs); the two are unrelated.

## Limits

The corpus is synthetic and its labels are not reviewed by a person. The `report` gates catch some shortcuts a filter could use; passing them does not show the corpus is realistic.
