# Runbook: re-running the key AD generation timing experiments

For a human and their coding agent. Read `FINDINGS.md` first. Commands run from this folder (`ad_timing_eval/` at the root of the branch) unless a step says otherwise. `KIBANA` below is the root of this checkout (the parent of this folder).

## 0. Rules for the agent
- Ask your human before the first model call and say what it will cost (see section 9). Do not start a long batch without a yes.
- This branch is for **evaluation only**. Never merge it, never open a PR from it into elastic/kibana. Use a throwaway local checkout or worktree of it.
- Use your human's own Elasticsearch and Kibana (or a dev stack). Do not start servers for them unasked: give the commands and wait. Do not stop processes you did not start.
- Credentials: keep them in a file with mode 0600 and load it with `set -a; . <file>; set +a`. Never type passwords on a command line, in logs or in reports.
- Alert content: the dataset is synthetic, but debug logs of the `discoveries` plugin print alert content. Keep such logs local. Reports contain numbers only.
- Do not change the experiment design silently. If something has to differ (model, connector, count), say so in the report.
- If a step fails in a way this runbook does not cover, stop and report the exact error. Do not work around it by editing the measured code paths.

## 1. Prerequisites
- This branch, which is upstream main `9a4dd959902d` (2026-12-17, includes PR #311120, short alert id aliases, merge `de73a78b768a9c25b16d7f147a254f78b549843f`) plus one commit with the evaluation switches and one commit with this folder. To use the switches on another commit, cherry-pick the first commit (it only touches seven files; expect conflicts if main changed them). Before #311120 the changes do not apply: use a base that has the aliases. **Meaning of the variants changed with #311120:** alert id aliases are now main's default behavior, so `shortids` is today's behavior and `base` is the old long-id behavior (the switch `longIds` turns the aliases off). The open questions are now skipping refine (E2) and conditional refine (E3); E1 only re-checks what shipped.
- Node as pinned in `.nvmrc`, and a bootstrapped checkout (`node scripts/kbn bootstrap`).
- Elasticsearch + Kibana running, **Enterprise or trial license** (every `/api/workflows` route needs it).
- Kibana settings: `securitySolution.attackDiscoveryWorkflowsEnabled` not overridden to false, `xpack.discoveries.enabled` not false. In the space used for the runs, Advanced Settings `securitySolution:enableAttackDiscoveryWorkflows` must be **on** (default false), otherwise the pipeline run fails with "Attack Discovery workflows are not enabled for this space".
- The space needs the default anonymization fields (open the AI Assistant settings once).
- The user (or API key owner) needs workflows privileges (create, execute, read, readExecution, managed readExecution) plus `securitySolution-attackDiscoveryAll` and alerts read.
- One or more LLM connectors. `CONNECTOR` is the id the Kibana actions API knows. If a preconfigured connector id (for example `eis-openai-gpt-6-sol`) is not found on your stack, use the inference endpoint id instead (for example `.openai-gpt-6-sol-chat_completion`; it worked on a peer stack). Use the model(s) you want to verify. The reported results are for GPT-6 Sol, GPT-5.6 Sol and Opus 5; other models are welcome, label them clearly.
- Other AlertZero/AD Worker workflows should be off while runs are going (they would compete for Task Manager capacity and model quota).
- Optional: enable `genAiSettings:tokenUsageTracking` before the first run if you want token counts (`.kibana-inference-token-usage`, one document per model call, tagged `ad_timing_pilot`). Not needed for the experiments below.
- For a local stack with development certificates: `NODE_EXTRA_CA_CERTS=$KIBANA/src/platform/packages/shared/kbn-dev-utils/certs/ca.crt`.

## 2. Check the branch
```bash
cd $KIBANA
git log --oneline -3                 # the top commit adds ad_timing_eval/, the one below it adds the switches
node scripts/jest x-pack/solutions/security/packages/kbn-discoveries/impl/attack_discovery/graphs/ad_timing_variant.test.ts
node scripts/jest x-pack/solutions/security/packages/kbn-discoveries/impl/attack_discovery/graphs/invoke_graph_with_alerts.test.ts
node scripts/type_check --project x-pack/solutions/security/packages/kbn-discoveries/tsconfig.json
```
Expected: both test files pass and the type check is clean. If either fails on your machine, stop and report the output. The switches touch seven files (the AD graph invocation and its test, the refine node, the status polling, the workflow task scheduling, plus a new `ad_timing_variant.ts` with its test). Without a variant file, or with `{"name":"baseline"}`, behavior is unchanged (aliases on, refine always on).

**Scope (evaluation only, why it must not ship as is):** the refine node edit is in code shared with Defend Insights (`getRefineNode`), so it affects that product while this branch is checked out; a product change must stay in the AD graph. The `nudge` switch makes every workflow run task request an immediate claim, not only Attack Discovery ones (main's AD sub-workflow scheduling does not pass `requestImmediateClaim`). The `fastPoll` switch caps the status polling back-off at 300 ms, which multiplies status reads by roughly 10. Keep the stack free of other workflow traffic while measuring.

The switches read their variant file on every graph call, from `$AD_TIMING_VARIANT_FILE` or `~/.config/ad-timing/variant.json` **as seen by the Kibana process**. Start Kibana with the same value of that variable that you use for the runner (the default HOME path works when both run as the same user). Start (or restart) Kibana from this checkout once (no watch mode needed).

## 3. Environment file
Create `~/.config/ad-timing/peer.env` (mode 0600):
```
KBN_URL=http://localhost:5601        # include the base path if any, no trailing slash, no credentials in the URL
ES_URL=http://localhost:9200
ES_USER=<user>
ES_PASSWORD=<password>
ENV_LABEL=peer                       # any label for your stack (letters, digits, ".", "_", "-"); it becomes part of the run ids
```
Then in every shell: `set -a; . ~/.config/ad-timing/peer.env; set +a`.
For each model set `export CONNECTOR=<connector id>` and `export MODEL_LABEL=<short label such as gpt6sol>` (or pass `--model-label`).

## 4. Load the dataset and create the measurement workflow (once per stack)
```bash
tools/prepare_dataset.sh $KIBANA                    # gunzips the 8 vendored alert files, adds the rule definition and mapping from this pack
export INSIGHTS_DIR=$PWD/insights_dir
node tools/load_insights_logsdb.js --dry-run         # read what it will do
node tools/load_insights_logsdb.js                   # 95 alerts, logsdb indices insights-alerts-l-ep1..8, one rule; waits for the alerts
node tools/score_quality.js build-map                # expect 95 alerts, per episode 9 11 32 16 5 5 6 11
node tools/run_scenario.js --import                  # creates the workflow ad-generation-timing-pilot, saves its id in data/
```
Notes: a second load stops and lists what it found; use `--reset` (removes only what this loader created). If an enabled rule named `Endpoint Security [Insights]` exists it would double the alerts: disable or delete it first (the loader refuses otherwise). If index creation fails with the original mapping, try `--mapping adapted` and report it. `--import` fails with a conflict if the workflow already exists; delete it from the Workflows UI first. If the import says the workflow is not valid on your Kibana version, stop and report the exact message.

## 5. Smoke test (E0): do the variants take effect?
```bash
python3 tools/run_experiment.py --variants base,idsnorefine --repeats 1 --scenario SMOKE --model-label <label>
python3 tools/summarize.py --scenario SMOKE
```
Pass: both runs `completed`, 95 alerts, and `idsnorefine` has a clearly lower step time than `base` (about half; refine is skipped) and at least similar attacks found. If the two step times are alike, the switches are not active in your Kibana process (wrong variant file path, Kibana not restarted, or the file is not visible to it): fix that before anything else. Optional proof without alert content: logging for `plugins.discoveries` at `debug` prints `[ad-timing] variant=...` and `[ad-timing] refine skipped ...` (verbose, includes alert content: keep local).

## 6. Experiments
All commands interleave the variants one run at a time (the variants rotate in forward and reverse order per repetition), skip runs that already exist, stop at the first run that is not `completed`, and reset the variant file at the end. `--repeats 10` is the number used in the reported results; 6 to 8 is a reasonable minimum for a first look. Use the same `--model-label` per model. **Run the variants that you want to compare inside one command**, so that they share the same time window (model endpoints drift over hours).

| Id | What it tests | Command | Runs per model |
|---|---|---|---|
| E2 + E3a (main as baseline) | skip refine and conditional refine against main's current behavior (`shortids`), at 95 alerts, in one interleaved batch | `python3 tools/run_experiment.py --variants shortids,idsnorefine,idslink --repeats 10 --model-label <label>` | 30 |
| E2 (quick) | skip refine only | `python3 tools/run_experiment.py --variants shortids,idsnorefine --repeats 10 --model-label <label>` | 20 |
| E1 (optional re-check of #311120) | the shipped aliases against the old long ids | `python3 tools/run_experiment.py --variants base,shortids --repeats 10 --model-label <label>` | 20 |
| E3b | two-host attack at 48 alerts (episodes 3 + 4) | `python3 tools/run_experiment.py --scenario PA --pattern 'insights-alerts-l-ep3,insights-alerts-l-ep4' --size 100 --expect-alerts 48 --variants shortids,idsnorefine,idslink --repeats 10 --model-label <label>` | 30 |
| E4 | fixed overhead (claim nudge + fast polling) | `python3 tools/run_experiment.py --variants idsnorefine,idsnorefine_fast --repeats 5 --model-label <label>` | 10 |
| E5 | description quality (blind judges), optional | section 7 | judging only |

E1 compares `base` (long ids) with `shortids` (shipped); E2 compares `shortids` with `idsnorefine`; E3a compares `idslink` with both. Use at least one fast model for the first row and add the strongest slow model for E3b, where the two-host split was seen (Opus 5 in the reported results). To add repetitions later, run the same command with `--first 11 --repeats 5`. Different commands with different variant sets should use different `--scenario` labels if you do not want them to share run ids.

Summaries (any time, also on partial data):
```bash
python3 tools/summarize.py --scenario PB --model <label>    # E1, E2, E3a (add --env <ENV_LABEL> if several stacks share data/runs)
python3 tools/summarize.py --scenario PA --model <label>    # E3b
python3 tools/summarize.py --scenario PB --model <label>    # E4: read the outside-graph column
```
`ep3 split` counts runs in which the 32-alert episode-3 attack was returned in two pieces. For conditional refine read the **mean** step time (refine runs in only some runs). The summary prints pairwise permutation tests (uncorrected).

### What the reported results look like (for comparison, not as pass/fail limits)
- E1 (measured before #311120, now only a re-check of what shipped): attacks found rises on GPT-class models (4.9 to 7.3, 5.2 to 6.4) with alerts included from about 0.45 to 0.65 to 0.86; unchanged (about 7.9) on Opus 5. Step time effect varies: -13%, about -16%, -33%. A time change that is small relative to the spread between runs is not a finding.
- E2: step time down 37% to 44% against short ids with the same attacks found (within about 0.5). Opus 5: the two-host attack split in 5 of 5 runs at 48 alerts and 4 of 10 at 95 alerts without refine.
- E3: the conditional variant keeps ep3 split at 0 on Opus 5 (0 of 19), with refine running in some of the runs (4 of 10 on Opus 5, 2 of 10 on GPT-6 Sol, 0 of 10 on GPT-5.6 Sol) and a mean step time between the two other variants.
- E4: outside-graph time about 12 s down to about 4 s per run on the reported stack. On current upstream the baseline may already be lower: report both.
- Time can drift with endpoint load. If a result is surprising, repeat it interleaved before drawing conclusions.

## 7. Description quality (E5, optional)
Prerequisite: E1 or E2 runs saved under `data/runs/` (the driver keeps `raw/generation.json` per run).
```bash
python3 tools/build_judge_items.py --round r1 --scenario PB --variants base,shortids --models <label1>,<label2> --cells 8 --env $ENV_LABEL
```
This writes 16 files `judge/r1/ep<E>_pass<P>_items.json` (shuffled, model and variant hidden; the key stays in `judge/r1/_key_private.json`: do not give it to judges). Use 16 fresh, independent judge sessions (one per episode and pass; they must not see each other's work or the key). Prompt for one judge (replace E and P):
```
You are an independent, blind judge of security write-ups. Do this task only; do not use any other files than the two named.
1. Read the ground-truth fact sheet for episode E: judge/episode_E_facts_v2.txt (events from the source alerts, in time order; hashes, PIDs, signer names and both timestamps in it are real alert content).
2. Read the write-ups to score: judge/r1/epE_passP_items.json (JSON with an `items` list; each item has item id, alerts_cited, title, summary, entity_summary, details, mitre_tactics). They are different write-ups about this episode from several unknown sources, shuffled. Judge each one independently against the facts; do not try to guess the source or compare sources.
3. For EVERY item give integer scores 1-5: accuracy (claims supported by the facts, nothing invented), completeness (covers the attack lineage, the rules involved and the outcome), usefulness (an analyst could act on it), overall. Also tactics_ok (true if the MITRE tactics listed are plausible given the facts) and unsupported_claims (a list of short strings, each a claim in the text that the facts do not support; empty list if none). Use the whole scale; 5 means excellent, 3 means acceptable with gaps, 1 means wrong or useless.
4. Write the result as JSON exactly of the form {"episode": E, "pass": P, "scores": [{"item": "<item id>", "accuracy": 1-5, "completeness": 1-5, "usefulness": 1-5, "overall": 1-5, "tactics_ok": true/false, "unsupported_claims": []}, ...]} with one entry for every item in the items file, no item missing, to judge/r1/results/epE_passP.json. Then reply with only: done N items.
```
Then `python3 tools/aggregate_judge.py --round r1 --baseline base --candidate shortids`. Reported: overall +0.02, +0.10, +0.17 for short ids on the three models; judge passes agree within 1 point in 99% to 100% of texts. The judge is a model, not a human.

## 8. Troubleshooting
- `403` on `/api/workflows`: license is not Enterprise/trial. Workflow "not valid": check `securitySolution.attackDiscoveryWorkflowsEnabled` and `xpack.discoveries.enabled`.
- "Attack Discovery workflows are not enabled for this space": turn on the Advanced Setting in the space used.
- A run ends `failed` with `TimeoutError`: the generation step has a 10-minute limit (Opus 5 current behavior hit it in 2 of 15 runs). Report it as such; do not count it as a normal run (the runner stops; rerun that repetition).
- Content-filter refusals (seen on Opus 5 in the refine call, 2 of 360 runs): the runner stops at a non-completed run; just restart the same command, it resumes.
- 429 or throttling: runs are sequential on purpose; lower nothing else, wait and restart. Report it.
- `unexpected_alert_count`: the alert set differs from the expected count (extra rule or a partial load). Reload with `--reset`.
- `tools/summarize.py` says "no completed runs found": it reads scenario, variant, env and model from each `run.json` (labels may contain "-"); check `--scenario`, `--model` and `--env` against the values in `run.json`, and that the runs have `status: completed`.
- Pipeline runs write Attack Discovery documents (visible on the Attacks page, `generation_source` prefix `ad_timing_`) and stamp `kibana.alert.attack_ids` on the analyzed alerts. That is expected.

## 9. Cost and time (rough, from the reported runs)
Per run: GPT-6 Sol about 85 to 100 s wall and about 100k tokens; GPT-5.6 Sol about 85 to 115 s and about 100k tokens; Opus 5 about 8 min with current behavior, 3 to 5 min otherwise, about 170k tokens. The three-variant batch (E2 + E3a, 10 repeats) is 30 runs: about 45 minutes on a fast GPT-class model, 2 to 3 hours on Opus 5. A first look with 6 repeats of the two-variant quick batch is 12 runs, about 20 minutes on a fast model. Opus-class models cost several times more per run: run E3b (30 runs at 48 alerts) on one such model if available.

## 10. Report back
Write `results/<name>-<date>.md` using this template and send it to the requester (numbers only):
```
# AD timing verification: <name>, <date>
Stack: Kibana commit <sha> (this branch, or a commit with #311120 and the switches), ES version, license, local or cloud, region/latency notes
Models: <connector/model names>
Dataset: 95 alerts loaded with tools/load_insights_logsdb.js (alerts per episode as printed by build-map: ...)
Smoke test (E0): pass/fail, step times
For each experiment run: command, repeats, <paste of tools/summarize.py output>
Deviations from the runbook: ...
Did it reproduce? E1: yes/no/partly (one line why) ... E5: ...
Anything surprising or contradicting FINDINGS.md: ...
Open questions: ...
```
Do not include credentials, connector secrets or alert content. Attach `data/runs/*/run.json` only if asked (they contain no secrets, but do contain discovery texts about the synthetic alerts).

## 11. Cleanup
```bash
# reset the variant file (the runner does this at the end of every experiment)
echo '{"name":"baseline"}' > "${AD_TIMING_VARIANT_FILE:-$HOME/.config/ad-timing/variant.json}"
node tools/load_insights_logsdb.js --reset      # removes its rule, indices and alerts (then stop, or load again)
# delete the workflow ad-generation-timing-pilot in the Workflows UI (or DELETE /api/workflows/workflow/ad-generation-timing-pilot)
# then switch away from this branch (git checkout <your branch>) or delete your throwaway checkout
```
Pilot attacks (`kibana.alert.attack_discovery.generation_source` starting with `ad_timing_`) can be deleted from the Attacks page or by query; delete only what you recognize.
