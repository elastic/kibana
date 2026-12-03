/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { HookLifecycle } from '@kbn/agent-builder-server';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import { registerRoundLifecycleHooks } from './register_round_lifecycle_hooks';

const request = httpServerMock.createKibanaRequest();

const setup = () => {
  const register = jest.fn();
  const client = { markRoundFailed: jest.fn().mockResolvedValue(undefined) };
  const getInvestigationsClient = jest.fn().mockReturnValue(client);
  registerRoundLifecycleHooks({
    agentBuilder: { hooks: { register } } as never,
    deps: { getInvestigationsClient, logger: loggerMock.create() },
  });
  const [{ hooks }] = register.mock.calls[0];
  return {
    handler: hooks[HookLifecycle.afterExecutionFailure].handler,
    client,
    getInvestigationsClient,
  };
};

const failure = {
  request,
  agentId: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
  conversationId: 'inv-1',
  conversationAccess: 'readWrite',
  roundId: 'round-1',
  error: new Error('boom'),
  aborted: false,
};

describe('registerRoundLifecycleHooks', () => {
  it.each([
    ['a round no workflow started fails', {}, true],
    [
      'a round a workflow started fails (the workflow marks its own run)',
      { workflowExecutionId: 'run-1' },
      false,
    ],
    ['a round is aborted (a stopped chat is not a failed investigation)', { aborted: true }, false],
    ['another agent fails', { agentId: 'other.agent' }, false],
    ['a read-only run fails', { conversationAccess: 'readOnly' }, false],
    ['a run with no conversation fails', { conversationId: undefined }, false],
  ])('when %s the round is marked failed: %s', async (_case, override, marked) => {
    const { handler, client, getInvestigationsClient } = setup();

    await handler({ ...failure, ...override });

    expect(client.markRoundFailed.mock.calls).toEqual(
      marked ? [[{ investigationId: 'inv-1', roundId: 'round-1', reason: 'boom' }]] : []
    );
    if (marked) expect(getInvestigationsClient).toHaveBeenCalledWith(request);
  });

  it('never fails the round when marking it throws', async () => {
    const { handler, client } = setup();
    client.markRoundFailed.mockRejectedValue(new Error('conversation unavailable'));

    await expect(handler(failure)).resolves.toBeUndefined();
  });
});
