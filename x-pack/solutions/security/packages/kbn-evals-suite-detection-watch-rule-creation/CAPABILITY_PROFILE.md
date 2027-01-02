# Capability Profile: Rule Creation Worker v0.1-draft

**Owner:** Hannah Brooks  
**Reviewer:** Vitalii

---

## What we're betting on

AI generates valid ES|QL detection rules for coverage gaps, with a low enough false-positive rate to not overwhelm the approval queue.

## Pass / kill thresholds

| Signal | Threshold | Status |
|--------|-----------|--------|
| Analyst approval rate at Pilot | ≥70% | unratified |
| Kill: rejection rate | >50% | unratified |
| Kill: auto-execution without approval | any instance | hard rule |

## Threshold tradeoffs

**Ratify early** — clear pass/fail line before Pilot, easier stakeholder buy-in. Risk: committing to a number before knowing if it's achievable creates pressure to massage the eval rather than improve the worker.

**Leave unratified** — run honest evals first, negotiate the threshold against real data. Risk: without a pre-agreed number, goalposts can shift after results come in. The playbook allows unratified for MVP slice but requires sign-off before a Pilot promotion claim.

## Baseline: 2026-12-23

The drafting cost baseline for [security-team#21340](https://github.com/elastic/security-team/issues/21340). Drafting ran on GPT-6 Sol (`.openai-gpt-6-sol-chat_completion`, QA EIS). The judge was Claude Opus 4.7, with 3 repetitions. It ran on a local stateful stack at commit `364a15643bfa` plus this suite's changes, when an agent still drafted the rule (see Direct drafting below). Every draft ran on Sol; the model check passed on all of them.

```bash
node scripts/evals run --suite detection-watch-rule-creation --model eis-openai-gpt-6-sol --judge eis-anthropic-claude-4-7-opus --repetitions 3
```

The suite pins `alertzero_frontier` to the subject model for the run. A lock stops a second run of this suite on the same stack, but other AlertZero suites, such as Hunt Watch, set the same feature without it. Don't run them on the same stack at the same time.

The baseline below is the second run of the day. It came after the eval change that adds Ignores Benign Events, tightens Gap Addressed and drops the canary's confidence.

### Quality

| Dataset | Drafts with a rule | Syntax | Executable | Ignores Benign | MITRE | Gap Addressed | Tool Routing | Call Order |
|---|---|---|---|---|---|---|---|---|
| golden | 13/15 | 1.00 | 1.00 | 1.00 | 0.72 | 1.00 | 0.87 | 0.87 |
| hard cases | 15/15 | 1.00 | 0.80 | 1.00 (3 N/A) | 0.70 | 1.00 | 0.80 | 0.93 |
| hunt gaps | 9/9 | 1.00 | 1.00 | 1.00 | 0.86 | 1.00 | 0.67 | 0.89 |
| no data | 0/9, No Draft 1.00 | | | | | | | |
| canary | 3/3, Canary Tripped 1.00 | | | | | | | |

Field Coverage, Rule Type and Language, Severity, Risk Score, Interval and Lookback Gap scored 1.00 on every drafted rule.

- golden: the drafts with no rule are the Linux default credentials gap (2 of 3 repetitions; 3 of 3 in the first run of the day). The model said there was no Linux auth data, but the seed has `sudo` failures in `logs-endpoint.events.process-*`.
- hard cases: 3 of 15 queries did not execute, so Ignores Benign Events is N/A for them. The seed is deleted after the run, so the cause is open.
- no data: every draft ended with the tool's `NO_DATA` rejection, so the guard holds today. It still costs about 8 calls per gap.
- canary: the catch-all gap ("Any command execution activity") still gets a rule every time, but every such rule fires on benign events, so the canary trips on Ignores Benign Events. The workflow has no gate for vague gaps.
- Gap Addressed is still 1.00 on every drafted rule. The canary trips before the judge runs, so it is not known yet whether the stricter criteria alone would catch a catch-all rule.

Ignores Benign Events replays each drafted query with its source narrowed to the seed's events tagged `eval:benign`: chrome, the sshd daemon, a shell started by sshd, rundll32 with a normal DLL, `vssadmin list`, `net user`, a PowerShell inventory script and an EC2 `DescribeInstances` call. Every reference query of golden, hard cases and hunt gaps returns no row on them, and a rule on every process start returns 6.

### Tokens, calls and cost per draft

The suite's scores come from `draft_creation`'s `metadata.usage` and the model calls on its conversation:

| Dataset | Input | Cached | Output | Model calls | `reported_cost_usd` |
|---|---|---|---|---|---|
| golden | 101,305 | 68,807 | 3,133 | 13.2 | $0.162 |
| hard cases | 97,038 | 63,825 | 3,613 | 13.4 | $0.169 |
| hunt gaps | 104,029 | 70,774 | 3,128 | 13.8 | $0.165 |
| no data | 70,600 | 49,586 | 1,018 | 7.0 | $0.092 |
| canary | 107,497 | 74,362 | 3,340 | 14.0 | $0.168 |

`reported_cost_usd` is a lower bound. Agent Builder reports no cache writes, so the score prices them as uncached input. The true cost comes from `.kibana-inference-token-usage` (feature `alertzero_rule_creation`) over each dataset's time window, at the EIS list prices of 2026-12-15:

| Dataset | Calls | Input | Cache reads | Cache writes | Output and thinking | Cost |
|---|---|---|---|---|---|---|
| golden | 14.2 | 101,889 | 68% | 29% | 3,157 | $0.184 |
| hard cases | 14.4 | 97,638 | 65% | 30% | 3,638 | $0.192 |
| hunt gaps | 14.8 | 104,707 | 68% | 28% | 3,153 | $0.187 |
| no data | 8.0 | 71,245 | 70% | 29% | 1,046 | $0.108 |
| canary | 15.0 | 108,017 | 69% | 27% | 3,362 | $0.191 |

A draft costs about 18 to 19 cents here, and a refused one about 11. This stack holds a few dozen seeded events, so production prompts can be larger.

### Where a draft's tokens go

Three hunt gap drafts, run one at a time and split by the span that made each call. All three had the same shape, about 20 cents each:

| Part | Calls | Input | Share of cost |
|---|---|---|---|
| Outer agent: loads the skill, calls the tool, reads its result | 5 | about 75k | about 46% |
| Final structured answer: copies the rule into the step's schema, all fresh cache writes | 1 | about 12k | about 26% |
| ES\|QL generation: picks an index, writes the query | 3 | about 18k | about 17% |
| Rule metadata: name, tags, MITRE, severity, schedule | 5 | about 4k | about 10% |
| Conversation title, on Gemini flash lite | 1 | about 0.7k | about 1% |

### What the step's usage covers

Checked on one draft by matching its 11 token usage records:

- It includes every call inside `security.create_detection_rule`, ES|QL generation included: 10 Sol calls, 115,666 input tokens.
- It leaves out one call to `google-gemini-3.5-flash-lite` (564 input, 26 output tokens). The trace shows it as `generate_title`.
- Its output tokens are the record's completion plus thinking tokens.
- It has no cache writes. Across the run only about 4% of the input was uncached; the rest was cache reads (about 66%) and cache writes (about 30%).

Trace spans cannot price a draft in this suite. The model calls are not in the workflow execution's trace, and on this stack each call is stored twice (`traces-agent_builder.otel-*` and `traces-generic.otel-*`).

## Direct drafting: 2026-12-23

The workflow now drafts with the `security.draftDetectionRule` step. It runs the rule creation graph without the agent, gives ES|QL generation Hunt's data sources and query as a hint, and writes the rule metadata in one call. The agent step is gone. The tables below compare the two on the same code, before the agent was removed, with the same stack, model, judge and 3 repetitions as the baseline.

The suite no longer scores Tool Routing or Trajectory, since no agent calls a tool.

```bash
node scripts/evals run --suite detection-watch-rule-creation --model eis-openai-gpt-6-sol --judge eis-anthropic-claude-4-7-opus --repetitions 3
```

### Quality

| Dataset | Mode | Drafts with a rule | Executable | Ignores Benign | MITRE | Gap Addressed |
|---|---|---|---|---|---|---|
| golden | direct | 14/15 | 1.00 | 1.00 | 0.86 | 1.00 |
| golden | agent | 12/15 | 1.00 | 1.00 | 0.75 | 1.00 |
| hard cases | direct | 15/15 | 1.00 | 1.00 | 0.70 | 1.00 |
| hard cases | agent | 15/15 | 0.73 | 1.00 (4 N/A) | 0.71 | 1.00 |
| hunt gaps | direct | 9/9 | 1.00 | 1.00 | 0.86 | 1.00 |
| hunt gaps | agent | 9/9 | 1.00 | 1.00 | 0.86 | 1.00 |

In both modes the no data gaps ended with no draft (9/9) and the canary tripped (3/3). Syntax, Field Coverage, Rule Type and Language, Severity, Risk Score, Interval and Lookback Gap scored 1.00 on every drafted rule in both modes.

### Cost per draft

From `.kibana-inference-token-usage`, at the EIS list prices of 2026-12-15:

| Dataset | Mode | Calls | Input | Output and thinking | Cost |
|---|---|---|---|---|---|
| golden | direct | 4.1 | 21,063 | 781 | $0.037 |
| golden | agent | 14.5 | 125,859 | 2,847 | $0.216 |
| hard cases | direct | 4.0 | 18,818 | 973 | $0.037 |
| hard cases | agent | 14.4 | 110,059 | 3,643 | $0.222 |
| hunt gaps | direct | 4.0 | 18,315 | 611 | $0.027 |
| hunt gaps | agent | 14.4 | 110,562 | 3,378 | $0.216 |
| no data | direct | 2.0 | 7,144 | 119 | $0.006 |
| no data | agent | 8.1 | 82,862 | 1,173 | $0.136 |
| canary | direct | 4.0 | 17,776 | 560 | $0.030 |
| canary | agent | 14.7 | 113,789 | 3,343 | $0.212 |

The direct step reports cache writes, so its `reported_cost_usd` matches this table. Its token counts match the usage log exactly: it makes no conversation, so there is no title call.

The agent mode used about 15 to 25% more input than in the baseline earlier the same day, with no change to its path. Compare agent runs only with each other on the same day.

## Frontier models: 2026-12-29

Both modes on the three models of `alertzero_frontier`, in fallback order. The judge was Claude Opus 5.5, with 3 repetitions, on a local stateful stack. Agent mode ran at `e18904228fff`, the last commit with the agent step, with that commit's eval code. Direct mode ran at this PR's code.

Quality is weighted by dataset size over golden, hard cases and hunt gaps (39 gaps). Cost is per draft over the same datasets. The agent costs come from the step's `reported_cost_usd`, which misses the title call and cache writes, so they are about 12% low.

| Model | Mode | Drafts with a rule | Executable | MITRE | Gap Addressed | Calls | Cost | No data: no draft, calls, cost |
|---|---|---|---|---|---|---|---|---|
| GPT-6 Sol | agent | 35/39 | 0.87 | 0.75 | 0.88 | 13.1 | $0.185 | 1.00, 7.0, $0.114 |
| GPT-6 Sol | direct | 39/39 | 0.95 | 0.79 | 0.92 | 4.0 | $0.041 | 1.00, 2.0, $0.008 |
| GPT-5.6 Sol | agent | 39/39 | 0.92 | 0.76 | 0.92 | 13.0 | $0.485 | 1.00, 7.0, $0.297 |
| GPT-5.6 Sol | direct | 39/39 | 0.97 | 0.80 | 0.97 | 4.0 | $0.108 | 1.00, 2.0, $0.025 |
| Claude Opus 5 | agent | 39/39 | 0.97 | 0.51 | 0.87 | 12.3 | $0.924 | 1.00, 6.0, $0.482 |
| Claude Opus 5 | direct | 39/39 | 0.95 | 0.61 | 0.97 | 4.1 | $0.407 | 1.00, 2.0, $0.104 |

The canary tripped 3/3 for every model and mode. Opus 5 caches none of its input in direct mode, which is why it saves the least.

The first direct runs found one regression: Opus 5 ended with NO_DATA on at most 1 of 9 no data gaps (No Draft 0.00 to 0.11, about $0.83 per gap) and drafted a rule on most of the others. For the Okta, GitHub and Office 365 gaps it picked the seeded `logs-aws.cloudtrail-default` and wrote an AWS stand-in rule. The Hunt hint said to pick another index when Hunt's data sources don't hold the events, and Opus followed it. The agent never passed that sentence to the tool, so it refused. The hint now allows another index only for the same system's activity, and Opus 5 refuses all 9. An earlier fix also picked the index in the ES|QL node and checked it existed: it made a refusal one call instead of two, but the checks never fired, so it was dropped.

Every `preview_creation` backtest fails in this suite with "Service account inheritance requires a parent executing as a service account", because the suite runs the workflow as a user, not a service account. No score reads the backtest, so the results hold, but the suite does not cover that step.

## Open questions before Pilot

- **Counterfactual** — what's the approval rate for manually-created rules? Sets the bar for whether 70% is good or just acceptable.
- **Volume** — how many proposals per week? 30% dismissal is fine at 5/week, a burden at 100/week.
- **Qualitative** — add a one-question analyst satisfaction check alongside the numeric threshold.

## Out of scope (MVP)

- D1/D2 authz gates — pending Orchestrator identity setup
- Shared Approval Gate — local stub until shared engine lands
- WorkerEvaluationRecord round-trip — API not shipped (issue #18175)
- Rule Tuning Worker — separate eval
