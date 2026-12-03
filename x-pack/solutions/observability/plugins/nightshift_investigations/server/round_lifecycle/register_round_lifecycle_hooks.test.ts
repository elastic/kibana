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
import { waitForCompletedRound } from '../investigation_round/round_loader';
import { registerRoundLifecycleHooks } from './register_round_lifecycle_hooks';

jest.mock('../investigation_round/round_loader', () => ({
  waitForCompletedRound: jest.fn(),
}));

const request = httpServerMock.createKibanaRequest();

type RunKind = 'investigation run' | 'unrelated workflow' | 'legacy investigation run';

const setup = ({ run = 'investigation run' as RunKind, stored = true } = {}) => {
  const register = jest.fn();
  const emitter = jest.fn();
  const client = {
    getLifecycleSubject: jest.fn().mockResolvedValue({
      subject: { type: 'manual', id: 'm1' },
      triggerType: 'manual',
      startedAt: '2026-01-01T00:00:00Z',
    }),
    getLifecycleCorrelation: jest.fn().mockResolvedValue({}),
    reportRunEnded: jest.fn().mockResolvedValue(undefined),
    markRoundFailed: jest.fn().mockResolvedValue(undefined),
    getManagedRunInfo: jest.fn(async () => {
      if (run === 'unrelated workflow') throw new Error('not an investigation run');
      return { emitsLegacyEvents: run === 'legacy investigation run' };
    }),
  };
  (waitForCompletedRound as jest.Mock).mockResolvedValue(stored);
  const getInvestigationsClient = jest.fn().mockReturnValue(client);
  registerRoundLifecycleHooks({
    agentBuilder: { hooks: { register } } as never,
    deps: {
      getAgentBuilder: () => undefined,
      getInvestigationsClient,
      getTriggerEmitter: jest.fn().mockReturnValue(emitter),
      logger: loggerMock.create(),
    },
  });
  const [{ hooks }] = register.mock.calls[0];
  return { hooks, emitter, client, getInvestigationsClient };
};

const modelUsage = { connector_id: 'c1', input_tokens: 10, output_tokens: 5, llm_calls: 1 };
const round = (status = ConversationRoundStatus.completed) => ({
  id: 'round-1',
  status,
  model_usage: modelUsage,
});

const roundContext = {
  request,
  agentId: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
  conversationId: 'inv-1',
  conversationAccess: 'readWrite',
};

describe('registerRoundLifecycleHooks', () => {
  it.each([
    ['an investigation run', 'run-1', 'investigation run', true],
    ['no workflow (Agent Builder chat, Slack converse)', undefined, 'investigation run', false],
    ['an unrelated workflow on the same conversation', 'run-1', 'unrelated workflow', false],
    [
      'an investigation run still on the legacy emit steps',
      'run-1',
      'legacy investigation run',
      false,
    ],
  ] as const)(
    'for %s the started and completed events and run telemetry come from the hooks: %s',
    async (_case, workflowExecutionId, run, emits) => {
      const { hooks, emitter, client } = setup({ run });
      const context = { ...roundContext, workflowExecutionId };

      await hooks[HookLifecycle.beforeAgent].handler(context);
      await hooks[HookLifecycle.afterExecution].handler({ ...context, round: round() });

      expect(emitter.mock.calls.map(([trigger, payload]) => [trigger, payload.status])).toEqual(
        emits
          ? [
              ['nightshift-investigations.started', 'running'],
              ['nightshift-investigations.completed', 'completed'],
            ]
          : []
      );
      expect(client.reportRunEnded.mock.calls).toEqual(
        emits ? [['inv-1', 'run-1', 'completed', modelUsage]] : []
      );
    }
  );

  it.each([
    ['not stored as completed (pending or paused)', false],
    ['stored as completed', true],
  ])('emits the completed event only when the round is %s', async (_case, stored) => {
    const { hooks, emitter, client } = setup({ stored });

    await hooks[HookLifecycle.afterExecution].handler({
      ...roundContext,
      workflowExecutionId: 'run-1',
      round: round(),
    });

    expect(emitter).toHaveBeenCalledTimes(stored ? 1 : 0);
    expect(client.reportRunEnded).toHaveBeenCalledTimes(stored ? 1 : 0);
  });

  it.each([
    ['another agent', { agentId: 'other.agent' }],
    ['a read-only run', { conversationAccess: 'readOnly' }],
    ['a run with no conversation', { conversationId: undefined }],
  ])('leaves %s alone', async (_case, override) => {
    const { hooks, emitter, client } = setup();
    const context = { ...roundContext, ...override, workflowExecutionId: 'run-1' };

    await hooks[HookLifecycle.beforeAgent].handler(context);
    await hooks[HookLifecycle.afterExecution].handler({ ...context, round: round() });
    await hooks[HookLifecycle.afterExecutionFailure].handler({
      ...context,
      roundId: 'round-1',
      error: new Error('boom'),
      aborted: false,
    });

    expect(emitter).not.toHaveBeenCalled();
    expect(client.markRoundFailed).not.toHaveBeenCalled();
  });

  it('does not announce a resumed round as started, nor a round that did not complete as completed', async () => {
    const { hooks, emitter } = setup();
    const context = { ...roundContext, workflowExecutionId: 'run-1' };

    await hooks[HookLifecycle.beforeAgent].handler({ ...context, roundExecutionIndex: 1 });
    await hooks[HookLifecycle.afterExecution].handler({
      ...context,
      round: round(ConversationRoundStatus.awaitingPrompt),
    });

    expect(emitter).not.toHaveBeenCalled();
  });

  it.each([
    ['fails', undefined, 'investigation run', false, 'boom', 'boom', true],
    ['is aborted', undefined, 'investigation run', true, 'x', 'Investigation was stopped', true],
    ['fails', 'run-1', 'investigation run', false, 'boom', 'boom', false],
    ['is aborted', 'run-1', 'investigation run', true, 'x', 'Investigation was stopped', false],
    ['fails', 'run-1', 'unrelated workflow', false, 'boom', 'boom', true],
  ] as const)(
    'when a round %s (workflow run %s, %s) the hook marks it only if no workflow will: %s',
    async (_case, workflowExecutionId, run, aborted, message, reason, marked) => {
      const { hooks, client, getInvestigationsClient } = setup({ run });

      await hooks[HookLifecycle.afterExecutionFailure].handler({
        ...roundContext,
        workflowExecutionId,
        roundId: 'round-1',
        error: new Error(message),
        aborted,
      });

      expect(client.markRoundFailed.mock.calls).toEqual(
        marked ? [[{ investigationId: 'inv-1', roundId: 'round-1', reason }]] : []
      );
      if (marked) expect(getInvestigationsClient).toHaveBeenCalledWith(request);
    }
  );

  it('never fails the round when a lifecycle step throws', async () => {
    const { hooks, client } = setup();
    client.getLifecycleSubject.mockRejectedValue(new Error('subjects unavailable'));
    client.markRoundFailed.mockRejectedValue(new Error('conversation unavailable'));

    await expect(
      hooks[HookLifecycle.beforeAgent].handler({ ...roundContext, workflowExecutionId: 'run-1' })
    ).resolves.toBeUndefined();
    await expect(
      hooks[HookLifecycle.afterExecutionFailure].handler({
        ...roundContext,
        roundId: 'round-1',
        error: new Error('boom'),
        aborted: false,
      })
    ).resolves.toBeUndefined();
  });
});
