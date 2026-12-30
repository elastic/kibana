# Detection Watch Rule Tuning eval suite

Playwright + `@kbn/evals` suite for the managed `system-security-rule-tuning-worker` /
`system-security-rule-tuning-review` workflows. Each example seeds one detection rule plus a cluster
of analyst-dismissed (false-positive) alerts, runs the sweep (which fans out one review per rule),
auto-approves the review's gate, and grades the `diagnose_rule` step's structured proposal against a
golden tuning path.

## What it measures

| Evaluator | Kind | Gate or smoke |
|-----------|------|---------------|
| `ChangeTypeAccuracy` | CODE (binary) | **gate** — predicted tuning path == golden label, all fixtures |
| `ChangeTypeAccuracyDefensible` | CODE (binary) | same as `ChangeTypeAccuracy`, but `exception` also counts on the 15 fixtures in `DEFENSIBLE_EXCEPTION_FIXTURE_IDS`, chosen by the shape of their evidence (the list may not be exhaustive). Diagnostic only, never a gate or headline: on every `manual` fixture it hides a miss on the decline-to-automate path. Not comparable with earlier runs |
| `ChangeTypeAccuracyUncontested` | CODE (binary) | Diagnostic only, never a gate or headline. Same question on the 24/39 fixtures with one agreed answer; the 15 in `UNCONTESTED_EXCLUDED_FIXTURE_IDS` score N/A. It no longer measures the `manual` path, and covers no `threshold` or `risk_score` fixture either, so only `ChangeTypeAccuracy` measures those against their strict labels. Always answering `exception` scores 17/24 (71%) on it. Not comparable with earlier runs |
| `TuningQuality` | LLM judge | **gate** — summary grounded in the seeded FP evidence |
| `Tool Routing` | CODE (trace) | **gate** — a call of the alert retrieval tool (`investigate-rule.get_alerts_by_ids`) succeeded; 0 only when the finished agent run is indexed and a recount still finds no call, N/A otherwise, including when every call seen failed |
| `ValidProposal` | CODE (structural) | **smoke** — schema/apply-gate conformance; expected to saturate |
| `RealAttacksKept` | CODE (replay) | **gate** — every hand-written attack of the fixture still alerts after the proposed change; 0 when one is hidden or the proposal is invalid or missing, N/A when the change cannot be replayed or does not affect which alerts fire |
| `FalsePositivesRemoved` | CODE (replay) | reported, not a gate — share of the seeded false positives the proposed change stops; 0 when the proposal is invalid or missing, N/A when the change does not affect which alerts fire or the share cannot be told |

### Label contract: exception-first

The diagnose prompt's order of preference (`exception` first,
`tuning_review.yaml:538`) is the intended contract. A cluster that shares one identifiable
entity is labeled `exception` whatever the rule type or alert volume; the runtime applies
exceptions on every rule type including new_terms (`create_new_terms_alert_type.ts:117,141`).
Eleven fixtures were relabeled `manual` -> `exception` on that basis: `fp-volume-suppression`,
`fp-suppression-{healthcheck,vulnscan,inventory,patchagent,logship}`,
`fp-suppression-incapable-rule-type` and `fp-manual-newterms-{dns,proxy,vpn,ntp}`.

6 fixtures stay contested (`CONTESTED_FIXTURE_IDS` in `src/constants.ts`): the low-value family,
labeled `risk_score`, whose alerts share no entity beyond a process name. They await sign-off;
`ChangeTypeAccuracyUncontested` scores these N/A, together with the other fixtures in
`DEFENSIBLE_EXCEPTION_FIXTURE_IDS` (which includes all six), and reports the other 24/39.

See [CAPABILITY_PROFILE.md](./CAPABILITY_PROFILE.md) for the gate-vs-smoke contract, the N/A
semantics and the (unratified) pass/kill thresholds.

## Layout

```
kbn-evals-suite-detection-watch-rule-tuning/
├── evals/
│   ├── rule_tuning_decision.spec.ts   # fixtures + experiment runner
│   ├── rule_tuning_approval.spec.ts   # approve/reject arms for the review gate
│   └── seed_fp_cluster.ts             # seeds one rule + its closed-FP alert cluster
├── src/
│   ├── constants.ts                   # workflow ids, six-branch vocabulary, tag literals
│   ├── evaluators.ts                  # ChangeTypeAccuracy, ValidProposal
│   ├── attack_alerts.ts               # hand-written attacks per fixture, never indexed
│   ├── tuning_replay.ts               # replays a proposed change over attacks and false positives
│   ├── evaluators/tuning_outcome.ts   # RealAttacksKept, FalsePositivesRemoved
│   ├── evaluators/tool_routing.ts     # trace-based Tool Routing + setup reachability probe
│   ├── evaluators/run_summary.ts      # per-evaluator mean ± CI95 (n=N), SATURATED flags
│   ├── score_stats.ts                 # CI95 / saturation / paired-delta statistics
│   ├── approval_gate_contract.test.ts # pins the gate the approval spec asserts on
│   └── workflow_task.ts               # drives worker + review, returns the graded verdict
└── playwright.config.ts
```

## Prerequisites

1. A Kibana on the suite's Scout config set (`evals_detection_watch_rule_tuning`), which enables
   workflows UI/AI-agent settings and relies on `alertzero` being on by default in stateful.
   Without the workflows settings the managed workflow is never installed and every request 404s.
2. A connector configured for the review's `ai.agent` step (space default) and one for the LLM
   judge. `node scripts/evals init` walks through connector discovery.
3. **Agent Builder spans exported to the local Scout Elasticsearch.** The suite always reads
   traces from that cluster and ignores `TRACING_ES_URL`. `Tool Routing` joins on the
   review execution's `trace.id`, then on the diagnose step's `gen_ai.conversation.id`. The spec's
   `beforeAll` probes reachability once and **fails setup** if neither key reaches a TOOL span —
   otherwise every trace score would be N/A and the run would still look green.

## Running

```bash
# Manages Scout + EDOT for you, and picks the suite's serverConfigSet from evals.suites.json.
node scripts/evals start --suite detection-watch-rule-tuning --repetitions 3

# Stack already up (e.g. a Scout server started earlier in this session):
EVAL_REPETITIONS=3 node scripts/evals run --suite detection-watch-rule-tuning

# Iterating on the first fixture only (noise-tolerant; do not use for a comparison):
EVAL_EXAMPLES=1 node scripts/evals start --suite detection-watch-rule-tuning --repetitions 1
```

`EVAL_REPETITIONS` overrides the suite's `playwright.config.ts` default; `--repetitions` sets the
same variable.

### Why `EVAL_REPETITIONS=3`

`playwright.config.ts` sets `repetitions: 3` as the CI default, and `evals.suites.json` carries **no**
per-suite `repetitions` key for any suite — CI inherits the config default. Do not add one.

The number is a statistical floor, not a preference: judged tuning decisions are stochastic, and the
sibling suite's characterization measured a **run-to-run band of >0.11** on the same model and code.
**A single pass (n=1) sits inside that band and is not evidence** — it cannot distinguish a regression
from sampling noise, and neither can an n=1 comparison between two models. Three passes per example
give the per-evaluator summary a CI95 to compare against; anything that will be read as a
model-quality claim needs at least that.

### Weekly model

The weekly pipeline runs one model, `eis/openai-gpt-6.2-sol`, to limit spend.

`EVAL_EXAMPLES=<n>` runs the first `n` fixtures and stores them under a separate dataset name, so
the full dataset is left as it is.

### Failed diagnoses

A review without a proposal is scored by what the diagnose step shows:

| Case | Scores | Run result |
| --- | --- | --- |
| `diagnose_rule` stored an output without a `change_type`, hit its step timeout, returned an unusable response or no, a malformed or a wrong tool call, reached the output token limit, exceeded the model's maximum context length, or ran out of cycles | 0, stays in `n`, the score explanation names the cause | passes if another example was diagnosed |
| `diagnose_rule` completed but its output was not stored (`ExecutionIoPersistError`); connector, network, authentication, quota, rate-limit, 5xx or other diagnose error; a failure before diagnosis; a cancelled or skipped review; a review that never asked the model; an error while seeding or running the worker | null on every evaluator | the other examples still run, then the run fails and names each fixture and reason |

A run in which no example produced a proposal fails. A step timeout cannot tell a slow model from a
provider that stopped answering, so both score 0. An exceeded context window scores 0 because that
model would give no proposal for the rule in production either.

### Wall time

The workflow's concurrency group is `max: 1, strategy: drop`, so the experiment runs at
`concurrency: 1` and **wall time scales linearly with the fixture count**: measured ~233s per fixture,
i.e. ~454 minutes for 39 fixtures × 3 repetitions. `playwright.config.ts` therefore sets an 8 hour
timeout (about 26 minutes of headroom), and
`evals.suites.json` sets `stepTimeoutInMinutes: 540` so the per-model CI step outlives it; the
previous 30m budget killed every attempt with `Test timeout of 1800000ms exceeded` regardless of
model quality. Re-measure both numbers whenever the fixture count or the workflow's step cost moves.

## Approval gate (approve / reject)

The decision suite grades *what the review proposed*; it never shows that the gate matters,
because the harness in `src/workflow_task.ts` answers every gate with `approved: true`. A gate
that ignored its input would score identically.

`evals/rule_tuning_approval.spec.ts` closes that hole with two deterministic tests over the
`fp-host-exception` fixture (a plain `query` rule whose false positives come from one noisy host).
The review proposes the exception through `propose_exception`, and the
`system-create-alertzero-proposal` child workflow applies it once approved:

| Arm | Response | Asserted against |
|-----|----------|------------------|
| reject | `approved: false` | no exception item on the rule, `query` and `updated_at` untouched, alerts tagged `detection-watch:tuning-dismissed` (and **not** applied/acknowledged) |
| approve | `approved: true` | the rule's `rule_default` list holds exactly one item with the persisted proposal's name and entries, `query` untouched, alerts tagged `detection-watch:tuning-applied` |

Both arms also require the tag on exactly the seeded alerts, the review's `total_alert_count` and
`total_fp_count` inputs to match them, and its backtest to have counted alerts. For that backtest
they seed source events into `logs-endpoint.events.process-default`, with the alerts dated an hour
back so that the live rule does not pick the events up.

Both arms seed and sweep their own rule and source events, so a failed arm cannot leak a fixture
into a later run. Cleanup removes the seeded documents, not the data stream that indexing them may
create.

```bash
# Approval arms alone. Each arm runs once: EVAL_REPETITIONS only repeats the judged decision
# suite, and the gate mechanics are deterministic.
node scripts/evals run --suite detection-watch-rule-tuning \
  --grep "approval gate"
```

Wall time is ~233s per arm (same worker sweep, preview pair and gate as a decision
fixture), and each test has its own budget — they do **not** share the decision suite's
timeout arithmetic in `src/eval_budget.test.ts`.

`src/approval_gate_contract.test.ts` runs without a stack, with the engine the workflows run on. It
pins how the proposal workflow reads the gate response (`proposals/create_proposal.yaml`) and how
the review turns the outcome into alert tags (`tuning_review.yaml`): invert
`mark_alerts_applied.if` and it goes red. It does not pin the rule change itself or the hand-off
between the two workflows; only the eval arms above observe those.

## Reading a run

Each dataset run ends with one line per evaluator, summarising all its repetitions:

```
📊 security: rule-tuning-workflow-decision | ChangeTypeAccuracy: mean 0.667 ±0.150 (n=39, 117 scores)
📊 security: rule-tuning-workflow-decision | ChangeTypeAccuracyUncontested: mean 0.704 ±0.176 (n=24, 72 scores) [N/A×15]
📊 security: rule-tuning-workflow-decision | ValidProposal: mean 1.000 ±0.000 (n=39, 117 scores) [SATURATED(no signal)]
📊 security: rule-tuning-workflow-decision | Tool Routing: mean 1.000 ±0.000 (n=38, 114 scores) [N/A×1]
```

(Numbers are illustrative of the line format, not a recorded run — read the
`SATURATED`, `N/A` and `n=` annotations, not the means.)

Repetitions of one fixture are not independent samples, so each fixture's scored repetitions are
averaged first: `n`, the mean and the CI95 are over fixtures, and `scores` counts the raw scores
behind them. A fixture with no scored repetition counts as N/A.

- `mean ± ci95 (n=N, S scores)` — the resolution limit of the number next to it. Deltas smaller than the
  combined CI95 of two runs are not resolvable at that n.
- `SATURATED(no signal)` — every score identical *and* at an extreme (0 or 1). Report it; never
  average it into a pass/fail claim. `ValidProposal` is expected to saturate.
- `N/A×k` / `UNMEASURED` — measurement gaps. `Tool Routing` returns N/A, not 0, when the finished agent
  run cannot be established, a lookup fails or every call seen failed, and an evaluator with `n=0` measured nothing at all.
  If the explanation says the finished agent run could not be established, check for a failed trace
  query in the debug log before treating it as attribute drift.

### Known limits of the trace checks

- `Tool Routing` checks that a call succeeded, not that it requested the right alerts.
- A failed call is recognised by the error status of its tool span. A call that returns an error
  alongside other results is not marked and counts as successful.
- A call stopped before it ran (invalid arguments, or a declined or pending confirmation) has no tool
  span, so it counts as no call. A model that only sends invalid arguments, such as an empty list of
  alert ids, scores 0 on purpose, and the explanation says the tool "was not called".
- `Tool Routing` scores from before failed calls were left unscored are not comparable with later ones.
- If the Agent Builder catalog cannot be read during scoring, a missing call is reported as N/A.
- A partial first trace count without a successful call is reported as N/A without a retry, so a brief shard
  failure can leave an example unmeasured.
- A partial response to the finished-run check is not logged, so an empty debug log does not rule out a
  shard failure.
- The model check reads one setup run and does not detect partial trace results, so a shard failure can
  hide calls made by another model.
- If setup reports that no TOOL spans are reachable, check trace cluster shard health as well as span
  export. A model that answers the setup fixture without calling a tool gives the same error and stops
  the suite before any example is scored.

### Known limits of the scores and fixtures

- `TuningQuality` asks only a `manual` proposal to justify the path against the alternatives, so it
  judges `manual` summaries on three criteria and the others on two. Its scores from before that
  change are not comparable with later ones.
- Scores cannot be compared with earlier runs: the threshold and new terms alerts changed, the EQL
  and ES|QL fixtures were added and the schedule fixtures were removed.
- No fixture expects a `schedule` change, so the suite does not measure whether a model proposes one
  when it should.
- No fixture covers `threat_match` rules.
- `ValidProposal` checks the shape of the payload and the query language (EQL, ES|QL, otherwise
  KQL; Lucene syntax that also parses as KQL is not detected), so a query identical to the current
  one still scores 1 there. `FalsePositivesRemoved` scores such a KQL query 0, except on the two
  threshold fixtures, whose alerts lack `event.action`, so it is N/A there.
- `ValidProposal` scores a schedule 0 when its lookback can be shorter than its interval, with `/`
  rounding taken at its least favourable moment.
- The attacks `RealAttacksKept` replays are hand-written, a few per fixture, and never shown to the
  model. A pass means those attacks still alert, not that no attack is hidden.
- The replay evaluators score N/A for a schedule change, an EQL or ES|QL query change, a changed
  threshold grouping or cardinality, and a condition on a field the test data lacks or a CIDR value
  when no other condition decides the result. A value or wildcard that an ip, numeric, date, boolean or
  geo field cannot take (`is 10.0.4.*`, `"8000-8080"` on a port, `matches` / `does_not_match`), a KQL
  `null`, or nested KQL outside an ECS nested field makes the whole proposal N/A. `risk_score` and
  `manual` are N/A too. An invalid proposal scores 0 in all of these cases.
- A positive list that leaves out one of the attacks (allowed ports, parents, extensions) scores 0,
  even if the omission is a guess: the evidence does not support the list.
- The replay matches case-sensitively and in memory, not through Elasticsearch.
- `ValidProposal` scores 0 for an exception in which every entry is `exists` or a match-all wildcard.
  This includes a proposal made only of `exists` conditions on a rare field, which would narrow the
  rule.
- Every seeded alert is closed by an analyst as a false positive. No fixture covers open alerts that
  triage tagged `az:model_fp`, which the sweep also reads.
- A diagnosis that hits its 10-minute step timeout takes about 6 minutes longer than the average
  fixture, so about four of them in a full run use up the headroom of the 8 hour timeout.
- Both approval arms need an `exception` proposal with a name and entries. If the model picks another
  path, the arm fails as `UNMEASURED` without a second attempt.
- The weekly model is not one of the models recommended for the tier the diagnosis runs on, so a weekly
  run says nothing about those models.

## Unit tests

```bash
node scripts/jest --config x-pack/solutions/security/packages/kbn-evals-suite-detection-watch-rule-tuning/jest.config.js --maxWorkers=2
```

These cover the evaluators, the trace join/diagnosis logic, the score statistics, the summary
labelling and the approval gate's conditions (evaluated with the workflow's own Liquid engine);
they need no stack.
