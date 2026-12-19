# AD generation time: findings to verify (security-team#20887)

Audience: engineers and their coding agents who will re-run a subset of these measurements. Read this first, then `RUNBOOK.md`.
Everything below was measured on one local stack with a synthetic dataset. The goal of the hand-over is to find out which results hold on other stacks, models and a current Kibana, and which do not.

## 0. Status update (2026-12-17)
- **Short alert ids shipped:** kibana#311120 (merged 2026-12-17, closes security-team#20672) aliases alert ids (`A1`, `A2`, ...) in the Worker path and the legacy generate path. On current main the rows called "Short IDs" below are therefore main's behavior, and "Current" means the long-id behavior before that PR. The open questions are skipping refine (Claim B), conditional refine (Claim C) and the overhead levers (Claim D).
- **Independent re-runs (section 8):** one peer stack reproduced Claims A and B on GPT-6 Sol with this pack's runbook and patch, and added two results: skipping refine split the two-host attack in 3 of 10 GPT-6 Sol runs (0 of 10 with refine), and on Opus 5 refine merged an unrelated third-host attack into the two-host discovery in 4 of 10 runs (0 of 10 without refine).
- The patch in this pack was rebuilt on main after #311120 (`longIds` switch turns the shipped aliases off). The measurements in sections 3 and 6 were made with the earlier, equivalent prototype of the aliases.

## 1. Question and scope
Where does the time of one Attack Discovery (AD) generation go, and what can be dropped or sped up without making the discoveries worse?

- Path measured: the AD Worker's generation step (`security.attack-discovery.run`, started through a small measurement workflow with the Worker's settings: ES|QL retrieval by alert id, ground-truth gate off). Not the Attacks page, not a scheduled AD run.
- Data: 95 synthetic alerts, 8 simulated attacks (episodes 1 to 8 with 9, 11, 32, 16, 5, 5, 6, 11 alerts), answers known. The alerts are vendored in the Kibana repo under `x-pack/solutions/security/plugins/security_solution/scripts/data/episodes/attacks/`.
- Models in the final comparison: the three default frontier models at the time (GPT-6 Sol, GPT-5.6 Sol, Opus 5). Earlier rounds also used Sonnet 5.5 and a few other models.
- Volume: 1,147 run folders in total over 2026-12-01 to 2026-12-07; the final comparison is 10 to 15 runs per model and variant at 95 alerts.

Terms: **step time** = the time of the generation step, i.e. the two model calls (generate, refine) without the fixed queue and polling overhead around them. **Alerts included** = share of the input alerts that appear in at least one discovery. **Found of 8** = attacks found: one discovery holds at least 70% of the alerts of an attack and at least half of that attack's alerts are in it. **Current** = the behavior before #311120 (long 64-character alert ids, refine always on); **Short IDs** = main since #311120 (aliases, refine always on).

## 2. How a run works and where the time goes
1. Setup and queue (permission checks, connector lookup, temporary API key; each later stage is queued as a Task Manager task)
2. Retrieve alerts by id and anonymize (no model call)
3. Generate: model call 1 groups alerts into attacks and writes title, summary, details
4. Refine: model call 2 reviews the discoveries of call 1 (merges pieces of one attack, drops likely false positives, adds detail)
5. Validate and store

GPT-6 Sol, current behavior, 95 alerts, medians: about 10 s outside the model calls (about 7 s waiting in the Task Manager queue, about 3 s polling), generate 33 s, refine 29 s. Every run makes exactly two model calls (no retries or loops at 95 alerts or fewer). Refine is about 47% of the step and mostly repeats the grouping of call 1.
Output length, not input size, drives call time: on GPT-6 Sol a call took about 6.4 s plus 5.3 ms per output token, with no visible effect of input size.

## 3. Results at 95 alerts (10 to 15 runs per cell)
Step time is the median in seconds; tokens are the mean per run in thousands (prompt + output + thinking, all calls).

| Model | Variant | Found of 8 | Alerts included | Step time s | Tokens k |
|---|---|---|---|---|---|
| GPT-6 Sol | Current | 4.9 | 0.46 | 64 | 106 |
| | Short IDs | 7.3 | 0.86 | 56 | 99 |
| | Short IDs + skip refine | 7.1 | 0.80 | 32 | 89 |
| | Short IDs + conditional refine | 7.1 | 0.85 | 34 mean (30 median) | 91 |
| GPT-5.6 Sol | Current | 5.2 | 0.44 | 85 | 108 |
| | Short IDs | 6.4 | 0.65 | 71 | 102 |
| | Short IDs + skip refine | 6.5 | 0.68 | 45 | 90 |
| | Short IDs + conditional refine | 6.4 | 0.64 | 44 mean (43 median) | 90 |
| Opus 5 | Current | 7.9 | 0.97 | 421 | 169 |
| | Short IDs | 7.9 | 0.96 | 281 | 168 |
| | Short IDs + skip refine | 8.0 | 0.97 | 158 | 142 |
| | Short IDs + conditional refine | 7.8 | 0.95 | 224 mean (203 median) | 152 |

Opus 5 current: 2 of 15 runs hit the 10-minute step limit (not in the table). GPT-5.6 Sol rows come from interleaved re-checks (see 6); an earlier batch showed different times.

### Claim A: short alert ids (A1, A2, ... instead of 64-character ids, mapped back afterwards)
- With long ids the two GPT models left more than half of the alerts out of their answer (alerts included 0.46 and 0.44). Short ids raise attacks found from 4.9 to 7.3 (GPT-6 Sol, p < 0.001) and 5.2 to 6.4 (GPT-5.6 Sol, p about 0.03) and alerts included to 0.86 and 0.65. Opus 5 was already complete (7.9 to 7.9).
- Time effect varies by model: GPT-6 Sol -13%, Opus 5 -33%, GPT-5.6 Sol about -16% in the interleaved re-checks (see 6).
- Description quality (blind Claude judges, 1 to 5, short ids against current): overall +0.02 (GPT-6 Sol), +0.10 (GPT-5.6 Sol), +0.17 (Opus 5); pooled +0.10, better in 13 and worse in 5 of 22 model-attack pairs (sign test p = 0.10). No loss; a small gain that is not significant.
- Is part of the gain just validation (a copy slip in one id makes the hallucination filter drop a correct discovery)? Mostly no. This pack's runs: 315 discoveries reported against 311 validated with long ids over 43 runs (GPT-6 Sol 3 lost, GPT-5.6 Sol 1, Opus 5 0), 344 against 344 with short ids over 45 runs. An independent check on GPT-6 Sol: 1 of 64 dropped with long ids. The #311120 description reports 6 of 583 dropped with long ids and 0 of 583 with short ids. At most about 0.08 attacks per run, against a gain of 1 to 2.4 attacks per run on the GPT models: the gain comes mainly from how the model groups and cites alerts. For models with frequent slips (reported for Mistral Large 4 and some older models) the comparison between aliases and near-match recovery is a separate question.
- Open: only the alert-id lines were shortened; about 250 other 64-character hex strings (hashes, file names) remain in the prompt. In 1 of 12 early runs the model wrote an alias into its text. A scrub exists as a prototype only.

### Claim B: skipping refine (short ids with refine against short ids without refine)
- Step time: GPT-6 Sol 56 to 32 s (-43%), GPT-5.6 Sol 71 to 45 s (-37%), Opus 5 281 to 158 s (-44%). Against current behavior the saving is 47% to 63%. Total tokens -16%, output tokens -55% to -60%.
- Attacks found: no significant change (7.3 to 7.1, 6.4 to 6.5, 7.9 to 8.0).
- Description quality (blind judges, short ids with refine against without): +0.13, +0.08, +0.14 overall; pooled +0.12, better in 18 and worse in 4 of 24 pairs (p = 0.004). No loss.
- Cost 1 (the only significant one): Opus 5 returned a two-host attack (episode 3, 32 alerts: 21 alerts on one host, 11 on the other) as two separate discoveries in 9 of 15 runs without refine (5 of 5 at 48 alerts, 4 of 10 at 95 alerts) and in 0 of 20 runs with refine. Refine merges the two pieces. No alerts are lost, so the found metric does not show it (the scorer counts the larger piece as found).
- Cost 1b (not significant, from an independent run): GPT-6 Sol also split the two-host attack without refine, in 3 of 10 runs (0 of 10 with refine). Pooled with this pack's GPT-6 Sol runs (95 and 48 alerts): with refine 3 of 30, without 6 of 25 (Fisher two-sided p about 0.27). Direction consistent, not significant; the split is not only an Opus 5 effect.
- Cost 1c (new, 10 runs per arm, Opus 5): on a scenario modelled on episode 3 (same lure on two hosts without a network link, plus an unrelated attack on a third host and benign noise), refine always on kept the two-host attack whole in 10 of 10 runs but also pulled the unrelated third-host attack into it in 4 of 10; skipping refine kept it whole in 7 of 10 (3 splits) and never merged the unrelated attack (0 of 10). Fisher p about 0.21 for the splits and 0.09 for the over-merge. So refine seems to trade splits for over-merges. This pack's own data had no over-merges, so it is a case this pack did not test. The #311120 description also reports 2 of 15 Mistral Large 4 runs with aliases that returned 3 discoveries instead of 8 (one held 79 alerts), which is the same kind of over-merge without any change to refine.
- Cost 1d (cost of a split is larger in the AD Worker than the found metric shows): each discovery gets its own review, verdict and investigation, so a split doubles downstream work for that attack. Count splits and over-merges as outcomes next to found of 8.
- Cost 2 (not significant): runs with a false-positive discovery on six small false-positive sets (6 to 178 alerts, 5 runs per model and variant): 8 of 90 without refine against 5 of 90 with refine (one-sided p = 0.28).
- Refusals: in the follow-up batches the only failed runs were Opus 5 content-filter refusals in the refine call (2 of 360); skipping refine removes that call. Separately, on main a model refusal in the refine call is rethrown (`handleModelRefusal`), so the run fails and the finished generate result is discarded; other refine errors are retried and fall back to the unrefined results after the maximum attempts. A fallback to the unrefined result on a refusal is a robustness fix that does not depend on the skip decision (tracked in security-team#21561).
- Independent check in the Attack Discovery Worker evaluation suite (Claude 5 Opus, Claude 5.5 Opus, GPT-6 Sol; skip refine against refine on): containment, recall, saved discoveries and verdicts unchanged on the models that pass the suite; cost per run -23% (Opus 5) and -17% (GPT-6 Sol); median Opus 5 run time 130 to 100 s. The smaller time saving than here fits the smaller scenarios and the work outside the model calls. Caveat: both arms ran on top of the open prompt change kibana#310840 (conditional containment advice in both the generate and refine prompts), so "containment kept without refine" holds with that prompt change, not on plain main. Claude 5.5 Opus fails the suite with or without refine (refusals, missed containment).
- Skip refine without short ids was measured only in earlier rounds on Sonnet 5.5 and GPT-6 Sol: about -26% to -37% on its own; the judges found no text loss.

### Claim C: conditional refine (refine runs only when two discoveries share a host.name or a process.parent.command_line, or when no alert carries either field)
- Opus 5 two-host attack left in pieces, 48 and 95 alerts together: refine always on 0 of 20, skip refine 9 of 15, conditional 0 of 19 completed runs (one Opus 5 refusal). At 48 alerts the host-only first version of the rule still split it in 4 of 5 runs, because the two discoveries are on different hosts; the shared parent command line is the link.
- Time (mean, because refine runs in only some runs): GPT-6 Sol 54 to 34 s (refine ran in 2 of 10 runs), GPT-5.6 Sol 77 to 44 s (0 of 10: the rule never fired there, so it behaves like skipping refine), Opus 5 286 to 224 s (4 of 10), i.e. about half of the saving of always skipping on Opus 5. Tokens -10% to -15%.
- Attacks found: no difference to short ids or skip refine (p > 0.1). False-positive sets: 7 of 89 runs (not significant).
- Caveat: the rule was chosen after looking at this one dataset, which has one two-host attack. Description quality of its outputs was not judged.
- Fire rate depends on the data: here refine ran in 0 to 4 of 10 runs. With generic parent processes (cmd.exe, services.exe, launchd) or alerts that mostly share a host, the rule may fire almost every time, which removes the saving but not the quality (a benign failure mode, not measured). It has not been tried on the over-merge scenario in Cost 1c: a rule that runs refine more often could also merge the unrelated attack more often.

### Claim D: fixed overhead (about 10 to 12 s per run outside the model calls)
- Claiming the scheduled task sooner (a Task Manager `runSoon` with `requestImmediateClaim` right after scheduling) and capping the status polling backoff at 300 ms took the overhead from about 12 s to about 4 s per run (GPT-6 Sol, short ids + skip refine, 3 runs per variant; claim nudge alone 4.3 s median, fast polling alone 8.2 s).
- Current upstream has a claim-nudge (`requestImmediateClaim`, config `xpack.task_manager.claim_nudge.enabled`, default true) that workflow child executions use only in a fast-resume context. Checked in the code of main on 2026-12-17: the engine's `scheduleWorkflow` path calls `scheduleRunTaskOrMarkFailed` without that option, and AD's sub-workflow scheduling wraps `scheduleWorkflow`, so AD does not request an immediate claim and the queue wait should remain. This is a code reading, not a measurement on main: run E4.
- Scope: the patch's `nudge` switch makes every workflow run task request an immediate claim, and `fastPoll` caps the status polling back-off at 300 ms (about 10 times more status reads). A product change would scope the claim request to AD's sub-workflow scheduling and keep a sensible polling back-off.

### Claim E: levers that were measured and are not recommended
- Compact output (details limited to 500 characters, no visible reasoning request): another -40% to -50% time on top of short ids + skip refine, but completeness and usefulness fall (overall -0.61 on Sonnet 5.5, -0.52 on GPT-6 Sol).
- Parallel calls (split the alerts into groups, one model call per group): -63% time on Sonnet 5.5 but only with enough Task Manager capacity (-20% at the default), and it needs a way to form the groups beforehand.
- Not time levers: fewer anonymized fields (-2% to -5%), structured output, Agent Builder as the runner (slowest).

## 4. Method notes that matter for verification
- Variants are switched through a variant file read on every graph call (no restart needed). Runs are sequential and **interleaved** across variants. An early batch of GPT-5.6 Sol runs showed short ids 18% slower; two later interleaved batches showed 69 to 74 s against 85 s for current. The early difference is attributed to endpoint latency drift. Please interleave.
- Quality is scored automatically against the known episodes (`tools/score_quality.js`). Text quality is scored by blind Claude judges (model and variant hidden, 16 judges = 8 episodes x 2 passes per round; the two passes agree within 1 point in 99% to 100% of texts). Judge scores are not human review.
- Statistics: Fisher exact and permutation tests, not corrected for multiple comparisons. Treat a lone p of 0.03 to 0.05 as weak.
- Token cost: counts only (no prices).

## 5. What is not known
- Behavior on real customer alert shapes and volumes (no customer data was used or can be shared).
- Whether the conditional-refine rule works on other attacks that span several hosts, and on the over-merge scenario (Cost 1c).
- The split and over-merge rates with enough runs to separate 0% from 30% (the two arms of each comparison have 10 runs or fewer).
- Scale: every run here was a single call with at most 95 alerts, while the Worker processes batches of 50 or more alerts.
- Judges: the blind judges are Claude models and scored (among others) Opus outputs; the false-positive comparison (8 of 90 against 5 of 90) cannot exclude a difference of about a factor of two.
- Refusal rates: this pack saw 4 of 10 Opus 5.5 runs refused with the current "Show your reasoning" wording against 0 of 10 with "Explain your analysis" (95 alerts); the description of kibana#310840 reports refusals of about 1 to 7% of calls on Claude 5.x whatever the wording, on a different and smaller dataset. Not reconciled.
- Description quality of the conditional-refine outputs.
- Other models (Gemini 3.1 Pro showed refine merging separate attacks; not part of the final comparison).
- Behavior on current upstream: the measurements in section 3 ran on a base of 2026-11-30. The patch in this pack was rebuilt on upstream main `9a4dd959902d` (2026-12-17, includes #311120) and applies cleanly; one independent re-run (section 8) reproduced Claims A and B on an earlier main, but nothing in section 3 was re-measured on the rebuilt patch.

## 6. Raw numbers behind the GPT-5.6 Sol rows (interleaved re-checks, 10 runs per variant per batch)
| Batch | Variants | Step median s | Found of 8 | Alerts included |
|---|---|---|---|---|
| 1 | Current / Short ids | 85 / 69 | 5.2 / 6.1 | 0.44 / 0.59 |
| 2 | Short ids / Short ids + skip refine | 69 / 45 | 6.3 / 6.5 | 0.63 / 0.68 |
| 3 | Short ids / Short ids + conditional | 74 / 43 | 6.8 / 6.4 | 0.72 / 0.64 |
The first, non-interleaved batch (15 runs per cell) had current 76 s and short ids 90 s.

## 7. What a useful verification looks like
Answers to these, from your stack, with the exact numbers: (1) Optional re-check of what shipped in #311120: do short ids raise attacks found and alerts included on the GPT-class models you have, and what happens to time? (2) Does skipping refine cut step time by roughly 35% to 45% at the same attacks found? (3) Does the two-host attack split without refine on your strongest model, and does conditional refine prevent it? (4) Does the fixed overhead drop with the claim nudge, or is it already low on current upstream? (5) With and without refine, how often is a two-host attack split and how often is an unrelated attack merged into another discovery (count both)? (6) Anything in the numbers that looks wrong or that contradicts these results. Report format and the exact commands are in `RUNBOOK.md`.

## 8. Independent re-run on another stack (GPT-6 Sol, 10 runs per variant, pack runbook and patch on main `264f7a7b1aba`, before #311120)
| Variant | Step median s (this pack) | Found of 8 | Alerts included |
|---|---|---|---|
| Current (long ids) | 70 (64) | 4.4 (4.9) | 0.43 (0.46) |
| Short IDs | 61 (56) | 7.1 (7.3) | 0.73 (0.86) |
| Short IDs + skip refine | 38 (32) | 7.1 (7.1) | 0.84 (0.80) |
Short ids -13% (same as here), skipping refine -38% (here -43%), attacks found unchanged. Claims A and B reproduced on one model and one stack, and the pack and patch worked end to end. The split and over-merge results are in Claim B (Cost 1b and 1c).
