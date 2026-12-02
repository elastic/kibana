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
import { registerRoundLifecycleHooks } from './register_round_lifecycle_hooks';

const request = httpServerMock.createKibanaRequest();

const setup = () => {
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
  };
  const getInvestigationsClient = jest.fn().mockReturnValue(client);
  registerRoundLifecycleHooks({
    agentBuilder: { hooks: { register } } as never,
    deps: {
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
    ['a workflow round (UI or automation start)', { workflowExecutionId: 'run-1' }, 'run-1'],
    ['a round no workflow started (Agent Builder chat, Slack converse)', {}, undefined],
  ])('emits the started and completed events only for %s', async (_case, extra, executionId) => {
    const { hooks, emitter, client } = setup();

    await hooks[HookLifecycle.beforeAgent].handler({ ...roundContext, ...extra });
    await hooks[HookLifecycle.afterExecution].handler({
      ...roundContext,
      ...extra,
      round: round(),
    });

    expect(emitter.mock.calls.map(([trigger, payload]) => [trigger, payload.status])).toEqual(
      executionId
        ? [
            ['nightshift-investigations.started', 'running'],
            ['nightshift-investigations.completed', 'completed'],
          ]
        : []
    );
    if (executionId) {
      expect(emitter).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ investigation_id: 'inv-1', execution_id: executionId })
      );
    }
    expect(client.reportRunEnded.mock.calls).toEqual(
      executionId ? [['inv-1', executionId, 'completed', modelUsage]] : []
    );
  });

  it.each([
    ['another agent', { agentId: 'other.agent' }],
    ['a read-only run', { conversationAccess: 'readOnly' }],
    ['a run with no conversation', { conversationId: undefined }],
  ])('leaves %s alone', async (_case, override) => {
    const { hooks, emitter, client } = setup();
    const context = { ...roundContext, ...override };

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
    ['fails', undefined, false, 'boom', 'boom', true],
    ['is aborted', undefined, true, 'The operation was aborted', 'Investigation was stopped', true],
    ['fails', 'run-1', false, 'boom', 'boom', false],
    ['is aborted', 'run-1', true, 'The operation was aborted', 'Investigation was stopped', false],
  ])(
    "when a round %s (workflow run %s) the hook leaves it to the workflow or marks it as the round's own identity",
    async (_case, workflowExecutionId, aborted, message, reason, marked) => {
      const { hooks, client, getInvestigationsClient } = setup();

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
