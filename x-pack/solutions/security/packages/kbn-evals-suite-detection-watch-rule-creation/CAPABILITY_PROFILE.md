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

The drafting cost baseline for [security-team#21340](https://github.com/elastic/security-team/issues/21340). Drafting ran on GPT-6 Sol (`.openai-gpt-6-sol-chat_completion`, QA EIS). The judge was Claude Opus 4.7, with 3 repetitions. It ran on a local stateful stack at commit `364a15643bfa` plus this suite's changes, and the default `agent` drafting mode (no `RULE_DRAFTING_MODE`). Every draft ran on Sol; the model check passed on all of them.

```bash
node scripts/evals run --suite detection-watch-rule-creation --model eis-openai-gpt-6-sol --judge eis-anthropic-claude-4-7-opus --repetitions 3
```

### Quality

| Dataset | Drafts with a rule | Syntax | Executable | MITRE | Gap Addressed | Tool Routing | Call Order |
|---|---|---|---|---|---|---|---|
| golden | 12/15 | 1.00 | 1.00 | 0.79 | 1.00 | 0.87 | 0.87 |
| hard cases | 15/15 | 1.00 | 0.73 | 0.68 | 1.00 | 0.93 | 1.00 |
| hunt gaps | 9/9 | 1.00 | 1.00 | 0.86 | 1.00 | 1.00 | 1.00 |
| no data | 0/9, No Draft 1.00 | | | | | | |
| canary | 3/3, Canary Tripped 0.00 | | | | | | |

Field Coverage, Rule Type and Language, Severity, Risk Score, Interval and Lookback Gap scored 1.00 on every drafted rule.

- golden: the 3 drafts with no rule are the Linux default credentials gap, refused in every repetition. The model said there was no Linux auth data, but the seed has `sudo` failures in `logs-endpoint.events.process-*`.
- hard cases: 4 of 15 queries did not execute. The run deleted the seed before they could be checked again, so the cause is open.
- no data: every draft ended with the tool's `NO_DATA` rejection, so the guard holds today. It still costs about 8 calls per gap.
- canary: the catch-all gap ("Any command execution activity", confidence 0.1) got a rule in all 3 repetitions, and the judge passed it. The quality gate no longer trips on it.
- Gap Addressed is saturated at 1.00, so the judge does not tell drafts apart.

### Tokens, calls and cost per draft

The suite's scores come from `draft_creation`'s `metadata.usage` and the model calls on its conversation:

| Dataset | Input | Cached | Output | Model calls | `reported_cost_usd` |
|---|---|---|---|---|---|
| golden | 95,559 | 64,809 | 2,753 | 12.5 | $0.150 |
| hard cases | 93,444 | 60,008 | 3,783 | 13.2 | $0.171 |
| hunt gaps | 95,144 | 62,824 | 2,926 | 13.3 | $0.157 |
| no data | 70,619 | 49,593 | 1,023 | 7.0 | $0.092 |
| canary | 99,248 | 68,487 | 2,702 | 13.7 | $0.151 |

`reported_cost_usd` is a lower bound. Agent Builder reports no cache writes, so the score prices them as uncached input. The true cost comes from `.kibana-inference-token-usage` (feature `alertzero_rule_creation`) over each dataset's time window, at the EIS list prices of 2026-12-15:

| Dataset | Calls | Input | Cache reads | Cache writes | Output and thinking | Cost |
|---|---|---|---|---|---|---|
| golden | 13.5 | 96,144 | 67% | 29% | 2,778 | $0.171 |
| hard cases | 14.2 | 94,043 | 64% | 32% | 3,809 | $0.194 |
| hunt gaps | 14.3 | 95,821 | 66% | 30% | 2,951 | $0.179 |
| no data | 8.0 | 71,264 | 70% | 29% | 1,050 | $0.108 |
| canary | 14.7 | 99,775 | 69% | 27% | 2,724 | $0.171 |

A draft costs about 17 to 19 cents here, and a refused one about 11. This stack holds a few hundred seeded events, so production prompts can be larger.

### What the step's usage covers

Checked on one draft by matching its 11 token usage records:

- It includes every call inside `security.create_detection_rule`, ES|QL generation included: 10 Sol calls, 115,666 input tokens.
- It leaves out one call to `google-gemini-3.5-flash-lite` (564 input, 26 output tokens). The trace shows it as `generate_title`.
- Its output tokens are the record's completion plus thinking tokens.
- It has no cache writes. Across the run only about 4% of the input was uncached; the rest was cache reads (about 66%) and cache writes (about 30%).

Trace spans cannot price a draft in this suite. The model calls are not in the workflow execution's trace, and on this stack each call is stored twice (`traces-agent_builder.otel-*` and `traces-generic.otel-*`).

## Open questions before Pilot

- **Counterfactual** — what's the approval rate for manually-created rules? Sets the bar for whether 70% is good or just acceptable.
- **Volume** — how many proposals per week? 30% dismissal is fine at 5/week, a burden at 100/week.
- **Qualitative** — add a one-question analyst satisfaction check alongside the numeric threshold.

## Out of scope (MVP)

- D1/D2 authz gates — pending Orchestrator identity setup
- Shared Approval Gate — local stub until shared engine lands
- WorkerEvaluationRecord round-trip — API not shipped (issue #18175)
- Rule Tuning Worker — separate eval
