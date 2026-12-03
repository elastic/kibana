/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import { investigationRoundAttributionStepDefinition } from './investigation_round_attribution';

const ROUND_STARTED_AT = '2026-01-01T00:10:00.000Z';
const EXECUTION_ID = 'round-1::execution';

describe('investigationRoundAttributionStepDefinition', () => {
  const getWorkflowExecution = jest.fn();
  const get = jest.fn();
  const agentBuilder = {
    conversations: { getScopedClient: jest.fn().mockResolvedValue({ get }) },
  } as never;

  const run = (executionId = EXECUTION_ID) =>
    investigationRoundAttributionStepDefinition({
      getAgentBuilder: () => agentBuilder,
      getWorkflowsManagement: () => ({ management: { getWorkflowExecution } }) as never,
    }).handler({
      input: { executionId, conversationId: 'conv-1' },
      contextManager: {
        getContext: () => ({ workflow: { spaceId: 'default' } }),
        getFakeRequest: jest.fn(),
      },
      logger: loggerMock.create(),
      abortSignal: new AbortController().signal,
    } as never);

  const conversation = (overrides: Record<string, unknown> = {}) => ({
    agent_id: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
    metadata: { workflow_execution_ids: ['run-1'] },
    rounds: [{ id: 'round-1', started_at: ROUND_STARTED_AT, status: 'completed' }],
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    get.mockResolvedValue(conversation());
  });

  it.each([
    {
      name: 'a workflow round inside a finished run window',
      runs: { startedAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T00:20:00.000Z' },
      expected: {
        workflow_execution_id: 'run-1',
        is_nightshift_converse_round: false,
        reason: 'inside_workflow_run_window',
      },
    },
    {
      name: 'a workflow round inside an unfinished run window',
      runs: { startedAt: '2026-01-01T00:00:00.000Z' },
      expected: {
        workflow_execution_id: 'run-1',
        is_nightshift_converse_round: false,
        reason: 'inside_workflow_run_window',
      },
    },
    {
      name: 'a converse round outside all run windows',
      runs: { startedAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T00:05:00.000Z' },
      expected: {
        workflow_execution_id: null,
        is_nightshift_converse_round: true,
        reason: null,
      },
    },
  ])('attributes $name', async ({ runs, expected }) => {
    getWorkflowExecution.mockResolvedValue(runs);

    const { output } = (await run()) as { output: Record<string, unknown> };

    expect(output).toMatchObject({
      agent_id: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
      round_id: 'round-1',
      round_started_at: ROUND_STARTED_AT,
      round_status: 'completed',
      ...expected,
    });
  });

  it('finds the round of a resume execution id', async () => {
    getWorkflowExecution.mockResolvedValue({ startedAt: '2026-01-01T00:00:00.000Z' });

    const { output } = (await run('round-1::execution::2')) as { output: { round_id: string } };

    expect(output.round_id).toBe('round-1');
  });

  it.each([
    {
      name: 'a run read error',
      setup: () => getWorkflowExecution.mockRejectedValue(new Error('boom')),
      reason: 'run_read_failed',
    },
    {
      name: 'a conversation read error',
      setup: () => get.mockRejectedValue(new Error('nope')),
      reason: 'conversation_read_failed',
    },
    {
      name: 'invalid metadata',
      setup: () => get.mockResolvedValue(conversation({ metadata: { workflow_execution_ids: 5 } })),
      reason: 'metadata_read_failed',
    },
  ])('treats $name as a workflow round', async ({ setup, reason }) => {
    setup();

    const { output } = (await run()) as { output: { reason: string } };

    expect(output).toMatchObject({ is_nightshift_converse_round: false });
    expect(output.reason).toContain(reason);
  });

  it('does not read runs for another agent', async () => {
    get.mockResolvedValue(conversation({ agent_id: 'agent-x' }));

    const { output } = (await run()) as { output: Record<string, unknown> };

    expect(output).toMatchObject({
      agent_id: 'agent-x',
      is_nightshift_converse_round: false,
      reason: 'other_agent',
    });
    expect(getWorkflowExecution).not.toHaveBeenCalled();
  });
});
