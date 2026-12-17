/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { ConversationRoundStatus } from '@kbn/agent-builder-common';
import { HookExecutionMode, HookLifecycle } from '@kbn/agent-builder-server';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../../common';
import { INVESTIGATION_ROUND_COMPLETED_TRIGGER_ID } from '../../../common/workflows/triggers';
import {
  INVESTIGATION_ROUND_COMPLETED_HOOK_ID,
  emitInvestigationRoundCompleted,
  isInvestigationReply,
  registerInvestigationRoundCompletedHook,
} from './emit_round_completed';

describe('investigation round completed hook', () => {
  const request = httpServerMock.createKibanaRequest();
  const logger = loggerMock.create();

  const round = {
    id: 'round-1',
    status: ConversationRoundStatus.completed,
    response: { message: 'Memory was exhausted.' },
  };

  const reply = {
    agentId: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
    conversationId: 'inv-1',
    conversationAccess: 'readWrite',
    round,
  };

  it('counts a completed investigation reply', () => {
    expect(isInvestigationReply(reply)).toBe(true);
  });

  it.each([
    ['another agent', { agentId: 'someone-else' }],
    ['a missing conversation', { conversationId: undefined }],
    ['a read-only run', { conversationAccess: 'readOnly' }],
    [
      'a round still awaiting a prompt',
      { round: { status: ConversationRoundStatus.awaitingPrompt, response: { message: '' } } },
    ],
    [
      'a round that posted no reply',
      { round: { status: ConversationRoundStatus.completed, response: { message: '  ' } } },
    ],
    [
      'an interrupted round',
      {
        round: {
          status: ConversationRoundStatus.completed,
          response: { message: 'partial' },
          interruption: { type: 'failed' },
        },
      },
    ],
  ])('skips %s', (_label, overrides) => {
    expect(isInvestigationReply({ ...reply, ...overrides })).toBe(false);
  });

  it('emits the round event and waits for it', async () => {
    const emitEvent = jest.fn().mockResolvedValue(undefined);
    const getClient = jest.fn().mockResolvedValue({ emitEvent });
    const register = jest.fn();
    registerInvestigationRoundCompletedHook({
      agentBuilder: { hooks: { register } } as never,
      getWorkflowsExtensions: () => ({ getClient }) as never,
      logger,
    });

    const [bundle] = register.mock.calls[0];
    expect(bundle.id).toBe(INVESTIGATION_ROUND_COMPLETED_HOOK_ID);
    expect(bundle.hooks[HookLifecycle.afterExecution]).toMatchObject({
      mode: HookExecutionMode.nonBlocking,
      requiresServiceAccountRequest: true,
    });

    await bundle.hooks[HookLifecycle.afterExecution].handler({ ...reply, request });

    expect(getClient).toHaveBeenCalledWith(request);
    expect(emitEvent).toHaveBeenCalledWith(
      INVESTIGATION_ROUND_COMPLETED_TRIGGER_ID,
      expect.objectContaining({ investigation_id: 'inv-1', round_id: 'round-1' })
    );
  });

  it('does not emit when the round is not a reply', async () => {
    const emitEvent = jest.fn();
    const register = jest.fn();
    registerInvestigationRoundCompletedHook({
      agentBuilder: { hooks: { register } } as never,
      getWorkflowsExtensions: () => ({ getClient: async () => ({ emitEvent }) }) as never,
      logger,
    });

    await register.mock.calls[0][0].hooks[HookLifecycle.afterExecution].handler({
      ...reply,
      request,
      conversationAccess: 'readOnly',
    });

    expect(emitEvent).not.toHaveBeenCalled();
  });

  it('logs an emit failure and leaves the round alone', async () => {
    await emitInvestigationRoundCompleted({
      workflowsExtensions: {
        getClient: async () => {
          throw new Error('workflows unavailable');
        },
      } as never,
      request,
      payload: {
        investigation_id: 'inv-1',
        round_id: 'round-1',
        completed_at: '2026-12-10T00:00:00.000Z',
      },
      logger,
    });

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('workflows unavailable'));
  });
});
