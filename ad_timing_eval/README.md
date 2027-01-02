# AD generation timing: verification branch (security-team#20887)

**Evaluation only. Never merge this branch or open a PR from it.** Built on upstream main `9a4dd959902d` (2026-12-17); the first commit adds the switches, the second commit adds this folder.

Purpose: let a second person (or their coding agent) re-run the key experiments of the AD generation timing investigation on another stack and report whether the results reproduce.

Start here:
1. `FINDINGS.md` - what was measured, the claims to verify, what is not known.
2. `RUNBOOK.md` - step by step: check the branch, load the dataset, run the experiments, report back. Written for an agent; a human can follow it too.

Contents:
- The code switches are in the commit below this one (seven files in `kbn-discoveries` and `workflows_execution_engine`): `longIds` (turn the shipped aliases off), skip refine, conditional refine, claim nudge, fast polling, prompt variants, all read from a JSON variant file on every graph call. The refine edit is in code shared with Defend Insights and the nudge applies to every workflow task, so it cannot ship as is.
- `tools/` - measurement driver (`run_scenario.js`, `score_quality.js`, `ad_timing_pilot.yaml`), dataset loader (`load_insights_logsdb.js`, `prepare_dataset.sh`), the interleaved experiment runner (`run_experiment.py`), the summarizer (`summarize.py`) and the optional judge helpers (`build_judge_items.py`, `aggregate_judge.py`).
- `dataset/` - the rule definition and index mapping of the Insights alert set. The 95 alerts themselves are vendored in the Kibana repo and are unpacked by `tools/prepare_dataset.sh`.
- `judge/` - ground-truth fact sheets per episode for the optional description-quality judging.

Status (2026-12-17): the measurements ran on a local stack on a base of 2026-11-30 (see `FINDINGS.md`, sections 0 and 5). Short alert ids have shipped (#311120); one independent re-run on another stack reproduced the short id and skip-refine results (section 8). The switches were rebuilt on this base, where nothing has been re-measured yet, so the first useful result of a verification is also whether the switches and the measurement workflow work on this commit.

Everything uses synthetic data. Reports should contain numbers only (no credentials, no alert content).
