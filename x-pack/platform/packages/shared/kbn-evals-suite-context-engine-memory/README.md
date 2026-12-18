# @kbn/evals-suite-context-engine-memory

Context Engine Memory evaluation suites for [kbn/evals](../kbn-evals), on [LongMemEval-S](https://github.com/xiaowu0162/LongMemEval). Owned by `@elastic/context-eng`. Tracked in [search-team#17382](https://github.com/elastic/search-team/issues/17382).

## Suites

Two arms, each at two sizes. The 30 questions are a subset of the 100. Both lists are frozen in `src/longmemeval/question_sets.ts`, stratified by question type and abstention from the development split.

| Suite | Questions | What it runs | Label |
| --- | --- | --- | --- |
| `memory-longmemeval-dreaming-events-100` | 100 | Transcripts, dreaming, then Agent Builder answers with `recall`. The memory score. | `evals:memory-longmemeval-dreaming-events-100` |
| `memory-longmemeval-dreaming-events-30` | 30 | The same, as a quick check for developers. | `evals:memory-longmemeval-dreaming-events-30` |
| `memory-longmemeval-direct-index-100` | 100 | Agent Builder over the raw history, no Context Engine. A baseline, not a memory score. | `evals:memory-longmemeval-direct-index-100` |
| `memory-longmemeval-direct-index-30` | 30 | The same baseline on the 30. | `evals:memory-longmemeval-direct-index-30` |

## Dreaming events arm

For each question, in a space of its own:

1. Save the history as session events, with `event_at` set to the session date and no dates in the text, so only `occurred_at` can give the years.
2. Dream with the shipped `personal_assistant` template, read from the running product (`GET /internal/context_engine/dreaming_templates`) and saved the way the setup flow saves it. The template id and a hash of its config are recorded with each result, so a change to the template shows up as a change.
3. Ask a fresh Agent Builder agent the question. It answers with `recall` over the dreamed knowledge.
4. Judge the answer with the LongMemEval prompts, through the evaluation connector.

Questions run five at a time in one job, not in shards, so a run is one execution. `EVAL_CONCURRENCY` changes it.

| Score | Better | Shows |
| --- | --- | --- |
| `longmemeval-answer-accuracy` | higher | Judge verdict against the gold answer |
| `memory-dreaming-cost-usd` | lower | What dreaming spent |
| `memory-evidence-retention` | higher | Evidence sessions the dreamed knowledge cites |
| `memory-evidence-recalled` | higher | Those that the agent's recall returned |
| `agent-builder-answering-cost-usd` | info | The answering agent's round |
| `total-cost-usd` | info | Dreaming plus answering |

Costs come from the live EIS price catalog through `@kbn/eis-model-pricing`, fetched once per run and recorded with its version and source (the catalog or the snapshot fallback). A model missing from the table has no cost, and the run fails, because every question must have its cost scores, and every question with evidence to find must have its two evidence scores. A dreaming run that records no usage has an unknown cost, not a zero one.

Reliability: a recall that errors is asked again, up to three times. A run shares one retry budget (a tenth of the questions, at least two), and stops starting questions after three fail in a row. A run fails when more than a third of the questions were answered without any memory. Everything dreaming wrote is read back, and a question fails if it wrote more than 2,000 items.

## Direct-index arm

A generic Agent Builder agent over a flat index with one document per conversation turn. It bypasses ingestion, dreaming and recall, so a score is **not** a measure of Memory quality.

1. Download the pinned public `longmemeval_s_cleaned.json` from Hugging Face (revision `98d7416c`), verify its size and SHA-256, and keep the frozen IDs.
2. For each question, index its full history into `longmemeval-memory-direct-index`, one document per turn (fields `session_id`, `session_order`, `session_date`, `session_timestamp`, `turn_index`, `turn_count`, `message_count`, `text`). Turns keep search results under Agent Builder's 20k-token tool-result limit.
3. Ask the default Agent Builder agent. The prompt names the index and gives the question date.
4. Judge the answer, then delete the index and read the scores back. The run fails unless every question produced a valid, judged, persisted answer.

Questions run one at a time, since each replaces the single index. Thirty take about eight minutes.

Guard rails: every index helper accepts only the exact index name; a question is **invalid** (and the run fails) if the agent read any other index, including `.evaluation-*`, which holds the expected answers. Tool calls that do not name an index cannot be attributed, so this is a safeguard, not a sandbox.

| Name | Kind | Meaning |
| --- | --- | --- |
| `longmemeval-answer-accuracy` | LLM | 1 if the judge accepts the answer, 0 otherwise; null if the task produced no answer |
| `longmemeval-evidence-session-recall` | CODE | Informational: share of the evidence sessions any tool call returned |
| `longmemeval-used-esql` | CODE | Informational: whether the agent used an ES\|QL tool |

## What the scores are not

- **Not comparable to published LongMemEval numbers.** The grading templates are the upstream ones, but the judge is the configured evaluation connector (`eis-zai-glm-5-2`), not GPT-4o, and it answers through a forced tool call. The judge prompts are copied verbatim from upstream `evaluate_qa.py` (MIT).
- **Arm A is the product path, not dreaming alone.** The answer agent keeps all its tools, as a deployed agent does, including search and ES|QL. It could answer from the raw session events and not from the dreamed knowledge. The tools each answer called are recorded, and a run fails when a third or more of the answers made no successful recall, but an answer that also searched still passes. A search or ES|QL call pointed at the raw session events or the evaluation indices is recorded in `flaggedIndexReads` and logged as a warning, without failing the run. A separate arm could restrict the agent to `recall`, which takes the raw events out of the picture but still includes recall, so it would measure dreaming plus recall. Dreaming alone is what the evidence retention score looks at.
- **The two arms are not identical apart from memory.** The dreaming arm uses its own answer agent with the recall tool, and the direct-index arm uses the default agent with a prompt that names the index. Read the gap between them as an Agent Builder baseline, not as the uplift from dreaming.
- **The dreaming template is tuned on LongMemEval.** The `personal_assistant` template's examples are lifted from LongMemEval evidence sessions, from both the development and holdout splits. Absolute scores read optimistic. Changes between runs are the useful signal.
- **A small sample.** Assuming about 5% of questions change between identical runs, a 10-point drop on 100 questions is about 99% sure, and a 5-point drop about 91%. On 30 questions only a drop of about 20 points reaches 95%, so it catches a collapse and not a small change.

## Running locally

```bash
node scripts/evals start \
  --suite memory-longmemeval-dreaming-events-30 \
  --model <task-model-connector> \
  --judge eis-zai-glm-5-2
```

- `LONGMEMEVAL_IDS=118b2229` runs a subset of the suite's frozen IDs.
- `LONGMEMEVAL_S_PATH=/path/to/longmemeval_s_cleaned.json` uses a local copy (still checksum-verified). Otherwise the file is cached under the OS temp directory after the first download.
- Point local runs at a local evaluations target so test runs don't land in the shared score history.

## CI

- **PRs:** add the suite's `evals:` label. The model defaults to Sonnet 5.5, used for both dreaming and answering; add a `models:eis/...` label to use another. The suite's `defaultJudge` applies. A draft PR also needs a `/ci` comment to start the build. The suites are excluded from `evals:all`, since each run costs money; run them by their own label.
- **Weekly:** the four `Evals: Memory LongMemEval-S ...` steps in `.buildkite/pipelines/evals/llm_evals.yml`, one model and an explicit judge. Remove a step to turn its recurring run off. The four cost about $260 a week at Sonnet 5.5 prices.

## Versioning

Datasets are named by arm, size and version: `context-engine-memory: longmemeval-dreaming-events-30-v2` and `longmemeval-s-direct-index-30-v1`. Changing the selected IDs, the source, the dreaming template or config, the index representation, the prompt or the question-date rendering requires a new version, so comparisons never pair incomparable runs.
