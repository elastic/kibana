# @kbn/alert-triage-eval-runner

Runs a labelled alert corpus (from `@kbn/alert-triage-testbed`) through the first-line alert filters Jina (`.jina-decision-v1_decision`) and Jev (`.typesafe-jev-1.14_decision`) and scores the answers. Dev only. The testbed package makes no model calls; this package does, and only when `--send` is given.

## CLI

`node x-pack/solutions/security/packages/kbn-alert-triage-eval-runner/scripts/eval.js <command>`

| Command | What it does |
|---|---|
| `plan <corpus dir> <out dir>` | Dry run (the default). Prints the number of calls and tokens per variant. No network. |
| `run <corpus dir> <out dir> --send --es <url> --endpoint <id> --confirm-calls <n> --max-calls <n>` | Sends the planned calls. `--confirm-calls` must equal the planned count. Results are appended to `<out dir>/results.jsonl` and a rerun skips finished calls. Credentials come from `ES_API_KEY`, or `ES_USER` and `ES_PASSWORD`, in the environment only. |
| `summarize <corpus dir> <out dir>` | Per slice: attacks and harmless alerts in the benign lane, attacks in the attack lane, repeat spread, pair ranking (attack against its own benign twin), and the every-repeat rule. |
| `compare`, `sweep` | Which alerts flip between two variants, and the benign lane against the cutoff. |
| `calibrate`, `make-profile`, `replay` | An offline simulator of an alert triage worker (budget, severity-first ordering, verdict cache) under a load profile. It makes no calls. `calibrate` and `make-profile` read the data directory of a replay harness that is not part of this repository. |

Run `eval.js` without arguments for every option. The main ones are `--fields` (which alert fields are sent), `--contexts`, `--definition input|choices` (where the attack definition goes), `--repeats`, `--back-to-back` (send the repeats of one request one after the other), `--batch-size`, and the sensitivity options `--history`, `--enrichment` and `--priors`, which add synthetic context and are never a measurement.

## Lanes

An attack probability of at most 0.05 with confidence of at least 0.9 puts an alert in the benign lane, which is the only lane that skips further analysis. A probability of at least 0.98 is the attack lane. Everything else is the middle lane.

## Guards

- A call is sent only with `--send`, an explicit `--es` and `--endpoint`, and a `--confirm-calls` equal to the planned count within `--max-calls`.
- The `test` split needs `--frozen <file of variant keys>`, so a variant is fixed before it sees held-back alerts.
- Result rows are keyed by variant and record ids, so reruns do not repeat calls.

## Limits

The corpus is synthetic and its labels are not reviewed by a person. The sensitivity options inject signal on purpose; their results show how a model uses a fact when it is present, not how real alerts look.
