/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * `system-nightshift-agent-optimize` executed for real.
 *
 * This workflow carries two very different budgets: the Wiki and Memory optimizers, which
 * Agent Builder runs as a non-blocking post-round hook, and a decision-tree reinforcement agent
 * that runs for up to 900s in its own conversation. Merging them only works if the first two
 * really do run together and really do finish before the third starts, so the ordering, the skip
 * rules, and what a failure does to the reported round are asserted here rather than read off
 * the YAML.
 */

import { ExecutionStatus } from '@kbn/workflows';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../server/agents/investigation';
import { NIGHTSHIFT_DECISION_TREE_REINFORCEMENT_AGENT_ID } from '../server/agents/decision_tree_reinforcement';
import { SANDBOX_VIEW_FILE_TOOL_ID } from '../server/tools/sandbox_bash/view_file_tool';
import {
  createNightshiftWorkflowFixture,
  memoryOptimizeSummary,
  prepareReinforcementTurn,
  resolveNightshiftModelForRequest,
  runWikiOptimize,
  runMemoryOptimize,
  trackInvestigationAlertOutcome,
  type NightshiftWorkflowFixture,
} from './nightshift_workflow_fixture';

const TOOL_CALLS = [
  { tool_id: 'platform_core.esql_query', tool_call_id: 'call-1', params: { query: 'FROM logs' } },
  { tool_id: 'xpack.sandbox.view_file', tool_call_id: 'call-2', params: { path: '/workspace' } },
];

const TOOL_RESULTS = [{ tool_call_id: 'call-1', results: [{ hits: 3 }] }];

const ELIGIBLE_ROUND_INPUTS = {
  prompt: 'why is checkout slow?',
  response: 'the connection pool was exhausted',
  conversation_id: 'conv-1',
  round_id: 'round-1',
  agent_id: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
  tool_calls: TOOL_CALLS,
  tool_results: TOOL_RESULTS,
  // What the materialize workflow persisted for this round, forwarded by Agent Builder.
  workflow_context: {
    'nightshift.semantic_memory.recall': { version: 1, data: { recalled_ids: ['mem-1', 'mem-2'] } },
  },
};

describe('agent optimize workflow, an eligible investigator round', () => {
  let fixture: NightshiftWorkflowFixture;
  let memoryRanWhileWikiWasStillGoing: boolean;

  beforeAll(async () => {
    fixture = createNightshiftWorkflowFixture();
    memoryRanWhileWikiWasStillGoing = false;
    let wikiFinished = false;
    jest.mocked(runWikiOptimize).mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      wikiFinished = true;
    });
    jest.mocked(runMemoryOptimize).mockImplementation(async () => {
      memoryRanWhileWikiWasStillGoing = wikiFinished === false;
      return memoryOptimizeSummary;
    });

    await fixture.runOptimize(ELIGIBLE_ROUND_INPUTS);
  });

  it('completes the workflow execution', () => {
    expect(fixture.executionStatus()).toBe(ExecutionStatus.COMPLETED);
  });

  // The engine freezes each step's budget in its own timeout zone at entry. If reinforcement had
  // been folded into the parallel it would read 120s here and every long run would be killed.
  it('keeps the reinforcement budget separate from the optimizer budget', () => {
    expect(fixture.resolvedStepTimeout('optimize_workspaces')).toBe('150s');
    expect(fixture.resolvedStepTimeout('reinforce_decision_trees')).toBe('900s');
  });

  // `mode: settled` starts them together; running them one after the other would double the
  // latency of a hook the investigation is already waiting on.
  it('runs the two optimizers concurrently', () => {
    expect(memoryRanWhileWikiWasStillGoing).toBe(true);
  });

  // A third branch would inherit the 120s `branch-timeout` and kill every long reinforcement run,
  // so the tail has to come after the parallel has finished, not inside it.
  it('runs the reinforcement tail only after both optimizers finished', () => {
    const wikiEnd = jest.mocked(runWikiOptimize).mock.invocationCallOrder.at(-1)!;
    const memoryEnd = jest.mocked(runMemoryOptimize).mock.invocationCallOrder.at(-1)!;
    const prepareStart = jest.mocked(prepareReinforcementTurn).mock.invocationCallOrder[0];

    expect(Math.max(wikiEnd, memoryEnd)).toBeLessThan(prepareStart);
  });

  it('runs prepare, resolve, ensure and the agent in that order', () => {
    expect([
      ...fixture.stepExecutions('prepare_turn').map((step) => step.stepId),
      ...fixture.stepExecutions('resolve_model').map((step) => step.stepId),
      ...fixture.stepExecutions('ensure_reinforcement_agent').map((step) => step.stepId),
      ...fixture.stepExecutions('reinforce_decision_trees').map((step) => step.stepId),
    ]).toEqual([
      'prepare_turn',
      'resolve_model',
      'ensure_reinforcement_agent',
      'reinforce_decision_trees',
    ]);
  });

  it('installs the reinforcement agent before running it', () => {
    expect(fixture.agentBuilder.ensure).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceId: 'default',
        agent: expect.objectContaining({
          id: NIGHTSHIFT_DECISION_TREE_REINFORCEMENT_AGENT_ID,
        }),
      })
    );
  });

  // The agent runs in its own conversation: its own beforeAgent hook hydrates the trees into
  // that conversation's sandbox, and the attribution ids are what the connector bills against.
  it('hands the prepared turn to the reinforcement agent in a new conversation', () => {
    expect(fixture.agentRuns).toHaveLength(1);
    const [{ agentId, agentParams, interactive, telemetryMetadata }] = fixture.agentRuns;
    expect(agentId).toBe(NIGHTSHIFT_DECISION_TREE_REINFORCEMENT_AGENT_ID);
    expect(interactive).toEqual({ enabled: false });
    expect(agentParams.nextInput).toEqual({ message: 'reinforcement turn prompt' });
    expect(agentParams.conversation?.id).not.toBe(ELIGIBLE_ROUND_INPUTS.conversation_id);
    expect(telemetryMetadata).toMatchObject({
      pluginId: 'nightshift_investigation_decision_tree',
      aggregateBy: 'nightshift',
      productSolution: 'observability',
      productFeature: 'nightshift',
    });
  });

  // The round reaches the agent as history: each tool call paired with its result, so the agent
  // sees what every query returned. This is what proves the arrays survive `${{ }}` rendering.
  it("replays the investigator's round with each call paired to its result", () => {
    const [{ agentParams }] = fixture.agentRuns;
    expect(agentParams.conversation?.rounds).toEqual([
      expect.objectContaining({
        id: 'round-1',
        input: { message: ELIGIBLE_ROUND_INPUTS.prompt },
        response: { message: ELIGIBLE_ROUND_INPUTS.response },
        steps: [
          expect.objectContaining({ tool_call_id: 'call-1', results: [{ hits: 3 }] }),
          // No result came back for this call, so it is replayed as interrupted, still paired.
          expect.objectContaining({ tool_call_id: 'call-2', results: [], interrupted: true }),
        ],
      }),
    ]);
  });

  // Nothing of the conversation is saved yet, so this round is the investigation's first.
  it('prepares the round as a first round', () => {
    expect(jest.mocked(prepareReinforcementTurn).mock.calls[0][0]).toMatchObject({
      turnKind: 'initial_investigation',
      investigationId: ELIGIBLE_ROUND_INPUTS.conversation_id,
      earlierAccessedTreeIds: [],
    });
  });

  it('withholds the learning tools on an initial investigation', () => {
    expect(fixture.agentRuns[0].agentParams.configurationOverrides).toBeUndefined();
  });

  // Reinforcement used to run on the model of the round that triggered it. The tail resolves
  // its own connector the way the two optimizer branches do, so the agent gets the round's
  // model rather than a hard-coded feature default.
  it('runs the reinforcement agent on the model the round used', async () => {
    const roundFixture = createNightshiftWorkflowFixture();

    await roundFixture.runOptimize({
      ...ELIGIBLE_ROUND_INPUTS,
      round_connector_id: 'round-connector',
    });

    expect(resolveNightshiftModelForRequest).toHaveBeenCalledWith(
      expect.objectContaining({ step: 'investigation', roundConnectorId: 'round-connector' })
    );
    expect(roundFixture.agentRuns[0].defaultModel).toEqual({ connectorId: 'round-connector' });
  });

  // `${{ }}` keeps an array; Liquid `{{ }}` would stringify it to "[object Object]" and the
  // bounded Zod preprocess would fall back to [], so reinforcement would re-read every tree.
  it('passes the round tool calls through as an array', () => {
    for (const call of [runWikiOptimize, runMemoryOptimize, prepareReinforcementTurn]) {
      expect(jest.mocked(call).mock.calls[0][0]).toMatchObject({ toolCalls: TOOL_CALLS });
    }
  });

  it('attaches the tool results the optimizers read', () => {
    expect(jest.mocked(runMemoryOptimize).mock.calls[0][0]).toMatchObject({
      toolCalls: [{ tool_call_id: 'call-1', results: [{ hits: 3 }] }, TOOL_CALLS[1]],
    });
  });

  // The ids the materialize workflow recalled, round-tripped through workflow_context.
  it('hands the recalled memory ids to the memory optimizer', () => {
    expect(jest.mocked(runMemoryOptimize).mock.calls[0][0]).toMatchObject({
      recalledIds: ['mem-1', 'mem-2'],
    });
  });

  it('does not report a causal-check telemetry event on an initial round', () => {
    expect(fixture.telemetry.reportDecisionTreeCausalCheck).not.toHaveBeenCalled();
  });

  it('forwards optimizer opened_ids and applied_writes into score_memory_online_evals', async () => {
    const evaluate = jest.fn().mockResolvedValue([
      {
        status: 'ok',
        evaluator: { name: 'nightshift_memory_read_judge', version: '1.1.0', kind: 'code' },
        scores: [{ name: 'memory_read_utility', score: 0.5, label: 'RECALLED_OPENED' }],
      },
      {
        status: 'ok',
        evaluator: { name: 'nightshift_memory_write_judge', version: '1.0.0', kind: 'code' },
        scores: [{ name: 'memory_write_quality_wiki', score: 1, label: 'wiki:1/1' }],
      },
    ]);
    const scoringFixture = createNightshiftWorkflowFixture({ evaluate });
    jest.mocked(runWikiOptimize).mockResolvedValue({
      openedIds: ['wiki_service_checkout'],
      appliedWrites: [
        {
          store: 'wiki',
          item_id: 'wiki_service_checkout',
          action: 'upsert',
          version: 1,
          after_content: '# Checkout',
        },
      ],
    });
    jest.mocked(runMemoryOptimize).mockResolvedValue({
      ...memoryOptimizeSummary,
      openedIds: ['mem-1'],
      appliedWrites: [
        {
          store: 'semantic_memory',
          item_id: 'memory_checkout-redis',
          action: 'create',
          after_content: 'Redis connection pool exhausted.',
        },
      ],
    });

    await scoringFixture.runOptimize(ELIGIBLE_ROUND_INPUTS);

    expect(scoringFixture.stepOutput('score_memory_online_evals')).toEqual({
      scored: true,
      evaluator_count: 2,
      failed_count: 0,
      skipped_count: 0,
    });
    expect(evaluate).toHaveBeenCalledWith(
      expect.objectContaining({
        evidence: expect.objectContaining({
          reference_data: {
            recalled_ids: ['mem-1', 'mem-2'],
            opened_ids: ['mem-1'],
            applied_writes: [
              expect.objectContaining({ store: 'wiki', item_id: 'wiki_service_checkout' }),
              expect.objectContaining({
                store: 'semantic_memory',
                item_id: 'memory_checkout-redis',
              }),
            ],
          },
        }),
      })
    );
    expect(scoringFixture.reportOnlineEvalScore).toHaveBeenCalledTimes(1);
  });
});

describe('agent optimize workflow, a follow-up round', () => {
  let fixture: NightshiftWorkflowFixture;

  beforeAll(async () => {
    fixture = createNightshiftWorkflowFixture();
    fixture.setSavedRounds([
      {
        id: 'round-0',
        steps: [
          {
            type: 'tool_call',
            tool_call_id: 'read-tree',
            tool_id: SANDBOX_VIEW_FILE_TOOL_ID,
            params: { file_path: '/workspace/decision-trees/decision_tree_checkout-latency.md' },
            results: [],
          },
        ],
      },
    ]);
    jest.mocked(prepareReinforcementTurn).mockResolvedValue({
      skipped: false,
      message: 'reinforcement turn prompt',
      treeCount: 1,
      turnKind: 'feedback_reinforcement',
      openedTreeIds: [],
      verdict: {
        isFeedback: true,
        causalConfirmed: true,
        causalSummary: 'Confirmed root cause.',
        learning: 'Check connection pool metrics.',
      },
    });

    await fixture.runOptimize(ELIGIBLE_ROUND_INPUTS);
  });

  it('prepares it on the trees the earlier rounds opened', () => {
    expect(jest.mocked(prepareReinforcementTurn).mock.calls[0][0]).toMatchObject({
      turnKind: 'feedback_reinforcement',
      investigationId: ELIGIBLE_ROUND_INPUTS.conversation_id,
      earlierAccessedTreeIds: ['symptom:checkout-latency'],
    });
  });

  it('offers the learning tools', () => {
    expect(fixture.executionStatus()).toBe(ExecutionStatus.COMPLETED);
    expect(fixture.agentRuns[0].agentParams.configurationOverrides).toBeDefined();
  });

  it('reports the follow-up causal-check telemetry event', () => {
    expect(fixture.telemetry.reportDecisionTreeCausalCheck).toHaveBeenCalledWith(
      expect.objectContaining({
        agent_id: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
        conversation_id: ELIGIBLE_ROUND_INPUTS.conversation_id,
        round_id: ELIGIBLE_ROUND_INPUTS.round_id,
        outcome: 'confirmed',
        is_feedback: true,
        causal_confirmed: true,
        has_learning: true,
        tree_count: 1,
        opened_tree_count: 0,
      })
    );
  });
});

describe('agent optimize workflow, rounds that must not reinforce', () => {
  // `prepare_turn` is the eligibility gate: it answers `skipped`, and both agent steps read that
  // answer. The workflow still installs with Wiki, Memory, or decision trees, so this runs on
  // installs that have no decision trees at all.
  it.each([
    ['the decision-tree feature is off', { decisionTreesEnabled: false }, ELIGIBLE_ROUND_INPUTS],
    [
      'the round came from another agent',
      { decisionTreesEnabled: true },
      { ...ELIGIBLE_ROUND_INPUTS, agent_id: 'significant-events.investigation' },
    ],
    [
      'the round has no id to place it in its conversation',
      { decisionTreesEnabled: true },
      { ...ELIGIBLE_ROUND_INPUTS, round_id: undefined },
    ],
  ])('skips the whole reinforcement tail when %s', async (_case, options, inputs) => {
    const fixture = createNightshiftWorkflowFixture(options);

    await fixture.runOptimize(inputs);

    expect(fixture.executionStatus()).toBe(ExecutionStatus.COMPLETED);
    expect(fixture.stepOutput<{ skipped: boolean }>('prepare_turn')?.skipped).toBe(true);
    expect(fixture.stepExecutions('resolve_model')).toHaveLength(0);
    expect(fixture.stepExecutions('ensure_reinforcement_agent')).toHaveLength(0);
    expect(fixture.agentRuns).toEqual([]);
    expect(prepareReinforcementTurn).not.toHaveBeenCalled();
  });

  // The optimizers are independent of reinforcement: a feature-off install still writes knowledge back.
  it('still optimizes wiki and memory when reinforcement is skipped', async () => {
    const fixture = createNightshiftWorkflowFixture({ decisionTreesEnabled: false });

    await fixture.runOptimize(ELIGIBLE_ROUND_INPUTS);

    expect(runWikiOptimize).toHaveBeenCalled();
    expect(runMemoryOptimize).toHaveBeenCalled();
  });
});

describe('agent optimize workflow, a reinforcement that fails', () => {
  // Swallowing this would report a green round that reinforced nothing, which is exactly how the
  // missing reinforcement agent went unnoticed.
  it('reports the workflow execution as failed', async () => {
    const fixture = createNightshiftWorkflowFixture();
    fixture.failAgentRun(new Error('reinforcement agent crashed'));

    await fixture.runOptimize(ELIGIBLE_ROUND_INPUTS);

    expect(fixture.executionStatus()).toBe(ExecutionStatus.FAILED);
    expect(fixture.stepExecutions('reinforce_decision_trees')[0]?.status).toBe(
      ExecutionStatus.FAILED
    );
  });

  // The agent runs in its own conversation, so a failed reinforcement leaves the round's
  // Wiki and Memory updates in place rather than rolling them back with it.
  it('keeps the wiki and memory optimizer results', async () => {
    const fixture = createNightshiftWorkflowFixture();
    fixture.failAgentRun(new Error('reinforcement agent crashed'));

    await fixture.runOptimize(ELIGIBLE_ROUND_INPUTS);

    expect(fixture.stepOutput<{ status: string }>('optimize_wiki')).toEqual({ status: 'ok' });
    expect(fixture.stepOutput<{ status: string }>('optimize_memory')).toEqual({ status: 'ok' });
  });
});

describe('agent optimize workflow, one optimizer failing', () => {
  // `mode: settled` replaced two workflows that each carried `on-failure: continue`: the sibling
  // still runs, and the failure stays visible in the execution rather than being flattened away.
  it('still runs the other optimizer and records the failed one', async () => {
    const fixture = createNightshiftWorkflowFixture();
    jest.mocked(runWikiOptimize).mockRejectedValue(new Error('wiki optimize failed'));

    await fixture.runOptimize(ELIGIBLE_ROUND_INPUTS);

    expect(fixture.stepExecutions('optimize_wiki')[0]?.status).toBe(ExecutionStatus.FAILED);
    expect(fixture.stepExecutions('optimize_memory')[0]?.status).toBe(ExecutionStatus.COMPLETED);
    expect(fixture.stepOutput<{ status: string }>('optimize_memory')).toEqual({ status: 'ok' });
    expect(fixture.executionStatus()).toBe(ExecutionStatus.COMPLETED);
  });

  it('reports the failed branch in the parallel aggregate', async () => {
    const fixture = createNightshiftWorkflowFixture();
    jest.mocked(runWikiOptimize).mockRejectedValue(new Error('wiki optimize failed'));

    await fixture.runOptimize(ELIGIBLE_ROUND_INPUTS);

    expect(
      fixture.stepOutput<{ failed: number; succeeded: number; status: string }>(
        'optimize_workspaces'
      )
    ).toMatchObject({ failed: 1, succeeded: 2, status: 'failed' });
  });

  it('tracks external alert outcomes in the third parallel branch when enabled', async () => {
    const fixture = createNightshiftWorkflowFixture({ alertOutcomesEnabled: true });

    await fixture.runOptimize(ELIGIBLE_ROUND_INPUTS);

    expect(fixture.executionStatus()).toBe(ExecutionStatus.COMPLETED);
    expect(fixture.stepOutput('track_alert_outcome')).toEqual({
      state: 'tracking',
      source: 'elastic',
    });
    expect(trackInvestigationAlertOutcome).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        investigationId: 'conv-1',
        roundId: 'round-1',
        prompt: 'why is checkout slow?',
      })
    );
  });

  it('skips alert outcome tracking on replay runs', async () => {
    const fixture = createNightshiftWorkflowFixture({ alertOutcomesEnabled: true });
    jest.mocked(trackInvestigationAlertOutcome).mockClear();

    await fixture.runOptimize({ ...ELIGIBLE_ROUND_INPUTS, replay: true });

    expect(fixture.stepOutput('track_alert_outcome')).toEqual({ skip_reason: 'replay' });
    expect(trackInvestigationAlertOutcome).not.toHaveBeenCalled();
  });

  // The same shape as a rejected optimizer, but the branch never finishes at all and only
  // `branch-timeout` ends it — which must still leave the sibling optimizer's result readable.
  it('keeps the sibling optimizer result when branch-timeout kills the other', async () => {
    const fixture = createNightshiftWorkflowFixture();
    fixture.stubNeverEndingWriter('nightshift.wikiOptimize');

    await fixture.runOptimize(ELIGIBLE_ROUND_INPUTS);
    await fixture.driveToTerminal();

    expect(fixture.stepExecutions('optimize_wiki')[0]?.status).toBe(ExecutionStatus.TIMED_OUT);
    expect(fixture.stepOutput<{ status: string }>('optimize_memory')).toEqual({ status: 'ok' });
    // The reinforcement tail still runs: a timed-out optimizer must not cancel the round's
    // decision-tree work.
    expect(fixture.agentRuns).toHaveLength(1);
  });
});
