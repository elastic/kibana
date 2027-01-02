# @kbn/alert-triage-eval-runner

Runs a labelled alert corpus (from `@kbn/alert-triage-testbed`) through the first-line alert filters Jina (`.jina-decision-v1_decision`) and Jev (`.typesafe-jev-1.14_decision`) and scores the answers. Dev only. The testbed package makes no model calls; this package does, and only when `--send` is given.

## Quick start

You need a corpus (see `@kbn/alert-triage-testbed`; `render-pack ./corpus` writes one) and an Elasticsearch cluster that has the inference endpoint you want to test, for example `.jina-decision-v1_decision` or `.typesafe-jev-1.14_decision`. The cluster can be local or hosted. All commands run from the Kibana root.

```bash
E=x-pack/solutions/security/packages/kbn-alert-triage-eval-runner/scripts/eval.js

# 1. Dry run. Prints the number of calls and tokens. Nothing is sent.
node $E plan ./corpus ./out --fields analysis_extended --definition choices --repeats 3 --limit 100

# 2. Send. Credentials come from the environment, never from a flag.
export ES_API_KEY=...            # or ES_USER and ES_PASSWORD
node $E run ./corpus ./out --fields analysis_extended --definition choices --repeats 3 --limit 100 \
  --send --es https://my-cluster:9243 --endpoint .jina-decision-v1_decision \
  --confirm-calls 300 --max-calls 300

# 3. Score. Reads <out>/results.jsonl.
node $E summarize ./corpus ./out
```

Use the same options for `plan` and `run`. `--confirm-calls` must equal the planned count, so you see what you are about to spend. A rerun skips calls that are already in `results.jsonl`, so an interrupted run can continue.

How to read `summarize`: per slice (all alerts, each kind, each provenance) it prints the attacks and the harmless alerts that land in the benign lane. An attack in the benign lane is hidden from further analysis, which is the costly error. A harmless alert in the benign lane is removed, which is the gain. It also prints the largest spread between repeats of one request, how often the answer changes lane, the result under the every-repeat rule, and the pair ranking: the share of attack-against-own-twin pairs where the attack scores higher (50% is a coin flip).

## CLI

`node x-pack/solutions/security/packages/kbn-alert-triage-eval-runner/scripts/eval.js <command>`

| Command | What it does |
|---|---|
| `plan <corpus dir> <out dir>` | Dry run (the default). Prints the number of calls and tokens per variant. No network. |
| `run <corpus dir> <out dir> --send --es <url> --endpoint <id> --confirm-calls <n> --max-calls <n>` | Sends the planned calls. `--confirm-calls` must equal the planned count. Results are appended to `<out dir>/results.jsonl` and a rerun skips finished calls. Credentials come from `ES_API_KEY`, or `ES_USER` and `ES_PASSWORD`, in the environment only. |
| `summarize <corpus dir> <out dir>` | Per slice: attacks and harmless alerts in the benign lane, attacks in the attack lane, repeat spread, pair ranking (attack against its own benign twin), and the every-repeat rule. |
| `population <corpus dir> <out dir> --population <file> --variant <key>` | Closed and leaked alerts per 1,000 for a rule mix. The file lists rules with their share of volume and the share of their alerts that repeat. Benign-lane rates are measured per rule for routine harmless, hard harmless and attack records, and weighted by the mix. The split inside a rule is not measured, so the output is a table over an assumed routine share (capped at the rule's repeat share) and an assumed attack share. Rules without scored harmless records count as nothing closed. It makes no calls. |
| `guard` | Keeps a benign verdict of one variant only when the same repeat of another variant is below a bound on the attack probability, and appends the result as a new variant. It makes no calls; both variants must have been sent. |
| `compare`, `sweep` | Which alerts flip between two variants, and the benign lane against the cutoff. |
| `calibrate`, `make-profile`, `replay` | An offline simulator of an alert triage worker (budget, severity-first ordering, verdict cache) under a load profile. It makes no calls. `calibrate` and `make-profile` read the data directory of a replay harness that is not part of this repository. |

Run `eval.js` without arguments for every option. The main ones are `--fields` (which alert fields are sent), `--contexts`, `--definition input|choices` (where the attack definition goes), `--repeats`, `--back-to-back` (send the repeats of one request one after the other), `--batch-size`, and the sensitivity options `--history`, `--enrichment`, `--known-to-org` (whether the address is known to the organisation and the user is in the identity directory, at assumed rates by label) and `--priors`, which add synthetic context and are never a measurement.

## Lanes

An attack probability of at most 0.05 with confidence of at least 0.9 puts an alert in the benign lane, which is the only lane that skips further analysis. A probability of at least 0.98 is the attack lane. Everything else is the middle lane.

## Guards

- A call is sent only with `--send`, an explicit `--es` and `--endpoint`, and a `--confirm-calls` equal to the planned count within `--max-calls`.
- The `test` split needs `--frozen <file of variant keys>`, so a variant is fixed before it sees held-back alerts.
- Result rows are keyed by variant and record ids, so reruns do not repeat calls.

## Limits

The corpus is synthetic and its labels are not reviewed by a person. The sensitivity options inject signal on purpose; their results show how a model uses a fact when it is present, not how real alerts look.
