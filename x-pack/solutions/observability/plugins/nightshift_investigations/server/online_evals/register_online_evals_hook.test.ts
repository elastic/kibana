/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { ConversationRoundStatus } from '@kbn/agent-builder-common';
import { HookLifecycle } from '@kbn/agent-builder-server';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import { loadInvestigationRound } from '../investigation_round/round_loader';
import { registerOnlineEvalsHook } from './register_online_evals_hook';

jest.mock('../investigation_round/round_loader', () => ({
  loadInvestigationRound: jest.fn(),
}));

const request = httpServerMock.createKibanaRequest();

const setup = ({
  rounds = [] as Array<{ id: string; started_at: string }>,
  evalsAvailable = true,
  paused = false,
  saved = true,
} = {}) => {
  const register = jest.fn();
  const runWorkflow = jest.fn().mockResolvedValue('scoring-run-1');
  const getWorkflow = jest.fn().mockResolvedValue({ id: 'online-evals', definition: {} });
  const client = {
    getRunScoringContext: jest.fn().mockResolvedValue({
      entryPoint: 'start_api',
      alertRuleType: 'apm.error_rate',
    }),
  };
  const telemetry = { reportOnlineEvalsStepFailed: jest.fn() };
  (loadInvestigationRound as jest.Mock).mockResolvedValue({
    source: saved ? 'persisted_round' : 'hook_fallback',
  });
  registerOnlineEvalsHook({
    agentBuilder: { hooks: { register } } as never,
    deps: {
      getAgentBuilder: () =>
        ({
          conversations: {
            getScopedClient: async () => ({ get: async () => ({ rounds, attachments: [] }) }),
          },
        }) as never,
      getInvestigationsClient: () => client as never,
      getWorkflowsManagement: () => ({ management: { getWorkflow, runWorkflow } }) as never,
      getSpaceId: () => 'default',
      isEvalsAvailable: () => evalsAvailable,
      isPaused: () => paused,
      telemetry: telemetry as never,
      logger: loggerMock.create(),
    },
  });
  const [{ hooks }] = register.mock.calls[0];
  return { handler: hooks[HookLifecycle.afterExecution].handler, runWorkflow, telemetry, client };
};

const context = {
  request,
  agentId: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
  conversationId: 'inv-1',
  conversationAccess: 'readWrite',
  runAs: 'kibana/nightshift_agent',
  workflowExecutionId: 'run-1',
  round: {
    id: 'round-1',
    status: ConversationRoundStatus.completed,
    started_at: '2026-01-01T00:00:00Z',
  },
};

describe('registerOnlineEvalsHook', () => {
  it('starts scoring for a first round as the round, with the inputs the scoring workflow declares', async () => {
    const { handler, runWorkflow } = setup();

    await handler(context);

    expect(runWorkflow).toHaveBeenCalledTimes(1);
    const [, spaceId, inputs, runRequest] = runWorkflow.mock.calls[0];
    expect(spaceId).toBe('default');
    expect(runRequest).toBe(request);
    expect(inputs).toEqual({
      investigation_ended_at: expect.any(String),
      investigation_id: 'inv-1',
      round_id: 'round-1',
      round_kind: 'initial',
      investigation_started_at: '2026-01-01T00:00:00Z',
      investigation_execution_id: 'run-1',
      entry_point: 'start_api',
      alert_rule_type: 'apm.error_rate',
    });
  });

  it('scores a converse round that no workflow started, without a run context', async () => {
    const { handler, runWorkflow, client } = setup();

    await handler({ ...context, workflowExecutionId: undefined });

    expect(client.getRunScoringContext).not.toHaveBeenCalled();
    expect(runWorkflow.mock.calls[0][2]).not.toHaveProperty('investigation_execution_id');
  });

  it.each([
    ['another agent', {}, { agentId: 'other.agent' }],
    ['a read-only run', {}, { conversationAccess: 'readOnly' }],
    ['a round that did not run as a service account', {}, { runAs: undefined }],
    [
      'a round that did not complete',
      {},
      { round: { ...context.round, status: ConversationRoundStatus.awaitingPrompt } },
    ],
    ['an unavailable evals plugin', { evalsAvailable: false }, {}],
    ['the paused flag', { paused: true }, {}],
    ['a follow-up round', { rounds: [{ id: 'earlier', started_at: '2025-12-31T00:00:00Z' }] }, {}],
  ])('starts no scoring for %s', async (_case, options, override) => {
    const { handler, runWorkflow, telemetry } = setup(options);

    await handler({ ...context, ...override });

    expect(runWorkflow).not.toHaveBeenCalled();
    expect(telemetry.reportOnlineEvalsStepFailed).not.toHaveBeenCalled();
  });

  it('reports instead of scoring when the round was not saved in time', async () => {
    const { handler, runWorkflow, telemetry } = setup({ saved: false });

    await expect(handler(context)).resolves.toBeUndefined();

    expect(runWorkflow).not.toHaveBeenCalled();
    expect(telemetry.reportOnlineEvalsStepFailed).toHaveBeenCalledWith(
      expect.objectContaining({ investigation_id: 'inv-1', round_id: 'round-1' })
    );
  });
});
