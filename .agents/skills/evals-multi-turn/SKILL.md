---
name: evals-multi-turn
description: Write multi-turn evaluations with @kbn/evals - conversations with an Agent Builder agent, a model connector or an external agent, graded per turn, summed over turns or over the whole conversation. Use when an eval needs more than one exchange with the agent, earlier sessions followed by a question, per-turn scores, fixed-history replay of a benchmark such as MT-RAG, or when migrating a suite that loops over `converse` by hand.
---

# Write multi-turn evals

## When to use

Use `createConversationTask` whenever an example needs more than one user message. Don't write a loop over `agentBuilderClient.converse`: the conversation task handles prompts, retries without resending turns, deadlines, per-turn traces and failure recording, and the executor then grades each evaluator at the right scope and writes turn scores and the transcript.

## Steps

1. **Shape the dataset.** One example per conversation set:
   - `input.turns: [{ id, message, reference_reply? }]` for one conversation, or `input.conversations: [{ id, turns }]` for several (earlier sessions, then a question). Turn ids are unique across the example and stable across runs.
   - `input.seeding_data` (`history_ref`, `turns: [{ id, ... }]`) for state the hooks load.
   - `output.expected` (example answer), `output.turns: [{ id, expected }]` (per-turn answers), `output.rubrics` (criteria the criteria judge reads when given none).
2. **Pick a target.**
   - `agentBuilderTarget({ client: agentBuilderClient, agentId })` for Agent Builder. Live mode only.
   - `modelConnectorTarget({ inferenceClient, mode: 'live' | 'fixed_history', system })` for a model connector. Use `fixed_history` when per-turn expected answers only make sense against the reference history (benchmarks such as MT-RAG); every earlier turn then needs a `reference_reply`.
   - `customTarget({ name, start?, sendTurn })` for anything else.
3. **Pick a user policy.** `scripted()` (default) sends the dataset messages. `reactive(fn)` decides the next message from what the agent did; it never sees expected answers or reference replies and must return stable ids.
4. **Add hooks for state.** `beforeExample`, `beforeConversation`, `beforeTurn` (gets the turn's `seeding_data.turns` entry) and `afterExample` (always runs). Each receives `runKey` (`execution_id`, `model`, `example_id`, `repetition`); derive index names or memory scopes from it so concurrent runs don't collide.
5. **Choose evaluator scopes.**
   - Judges grade the final turn by default (with that turn's `output.turns` entry, else `output.expected`).
   - Trace-based evaluators (tokens, latency, tool calls, cost) sum over every turn by default.
   - Conversation evaluators (`createConversationCoherenceEvaluator`) grade the whole transcript.
   - `withScope(evaluator, 'turn', { combine: 'min', turns: ['q1'] })` grades every (or chosen) turn. The score name changes, for example `groundedness (per turn, lowest)`, so it never compares against a final-turn baseline.
   - Kibana-run evaluators: `evaluatorClient.toEvaluators([...])` grade the transcript server-side; set `defaultScope: 'summed'` for `latency`, `input_tokens`, `output_tokens` and `tool_calls`.
6. **Bound the run.** `maxTurns`, `turnTimeoutMs` and `exampleTimeoutMs` on the task. If state can't be isolated per run key, pass `concurrency: 1` to `runExperiment` and `workers: 1` to `createPlaywrightEvalsConfig`. Put warm-up shared by examples in `evaluate.beforeAll`.

## Example

```ts
import { createConversationTask, evaluate, modelConnectorTarget, withScope } from '@kbn/evals';

evaluate('answers follow-up questions', async ({ executorClient, inferenceClient, evaluators }) => {
  await executorClient.runExperiment(
    {
      datasets: [dataset],
      task: createConversationTask({
        target: modelConnectorTarget({ inferenceClient, mode: 'fixed_history' }),
      }),
    },
    [
      evaluators.criteria([]),
      withScope(evaluators.criteria([]), 'turn'),
      evaluators.traceBasedEvaluators.inputTokens,
    ]
  );
});
```

See `x-pack/platform/packages/shared/kbn-evals-suite-smoke-tests/evals/multi_turn.spec.ts` for fixed-history, live Agent Builder and failure-recording examples on an MT-RAG subset.

## Checks

- Failures are recorded, not thrown: read `transcript.failure.phase` (`setup`, `agent_call`, `next_message`, `teardown`) when a run looks wrong.
- A run that fails before its final turn completes gets unavailable final-turn and conversation scores; summed and per-turn scores still cover the turns that ran.
- The run fails its coverage check when a multi-turn example produced no score and recorded no failure. Make sure at least one evaluator returns a numeric score.
- In the evals UI, a multi-turn example shows "View transcript" in place of its output; combined per-turn scores drill down to their turns.

## Reference

`x-pack/platform/packages/shared/kbn-evals/README.md`, section "Writing multi-turn evaluations".
