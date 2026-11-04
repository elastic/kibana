---
name: kibana-ui-verification
description: Prove a Kibana UI change works by driving a live dev instance through chrome-devtools-mcp. Use after changing UI code, when asked to show that a feature works or that a bug is fixed, or to reproduce a reported UI problem. Verification closes against an oracle, never against a screenshot alone.
---

# Kibana UI verification

A screenshot shows that something rendered, not that it is right. Every claim here closes against an **oracle**: a source of truth that is not the rendered page. Name the oracle before you drive, or you will end up asserting that the screen looks plausible.

## Not this skill

- Behaviour that should be guarded from now on: write a Scout test (`scout-ui-testing`).
- Page load cost or a bundle limit: `optimize-bundle-size`.
- A test that already fails in CI: `flaky-test-investigator`.
- Why something is slow, leaking, or re-rendering: `kibana-runtime-forensics`.

## Check the instance

Run `references/live_instance.md` first and stop on any failure. Its second check, one optimizer per checkout, catches a failure mode that otherwise reads as an application bug and costs hours.

## Name the oracle

Write down, before acting, what will prove the change and where that proof comes from. Pick the highest one that applies.

| Claim | Oracle |
| --- | --- |
| Data shown is correct | Query Elasticsearch directly and compare counts or values |
| A saved object changed | Read it back with `kibana_curl` |
| The app reached a state | The URL, which holds Kibana app state |
| A request was or was not sent | `list_network_requests` |
| An error path was taken | `list_console_messages` against the recorded baseline |
| Only appearance changed | `get_css_styles` computed values, plus a screenshot for the human |

No available oracle means the result is **inconclusive**. Say so. Do not substitute a screenshot.

## Drive

Follow `references/driving.md`. Its first rule, prefer a tool the page registered, is what makes this cheap; its second, prefer `data-test-subj` over accessible names, is what makes it survive translation.

## Report

1. **Claim.** What you set out to prove.
2. **Oracle.** The source of truth and the value it returned.
3. **Path.** How you reached the state, with the handles used.
4. **Artifacts.** Full absolute paths.
5. **Baseline and gaps.** Pre-existing console noise, and anything inconclusive.
