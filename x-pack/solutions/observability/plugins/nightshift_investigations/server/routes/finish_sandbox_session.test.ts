/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { notFound } from '@hapi/boom';
import { createConversationNotFoundError } from '@kbn/agent-builder-common';
import { loggerMock } from '@kbn/logging-mocks';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { SandboxRpcError } from '@kbn/sandbox-plugin/server';
import { finishSandboxSessionRoute } from './finish_sandbox_session';

const route =
  finishSandboxSessionRoute['POST /internal/nightshift/sandbox/sessions/{sessionId}/_finish'];

const makeRpcError = (statusCode: string, code: number) =>
  new SandboxRpcError(
    {
      conversationId: 'default__conv-1',
      method: 'sandbox.SandboxService/FinishSession',
      statusCode,
      durationNs: 1_000,
    },
    Object.assign(new Error(`${code} ${statusCode}`), { code })
  );

describe('finishSandboxSessionRoute', () => {
  it('requires Nightshift manage and agentBuilder:write privileges', () => {
    const { authz } = route.security;
    expect('requiredPrivileges' in authz && authz.requiredPrivileges).toEqual([
      NIGHTSHIFT_API_PRIVILEGES.manage,
      'agentBuilder:write',
    ]);
  });

  it('accepts null, undefined, and empty object bodies in route params schema', () => {
    expect(route.params.safeParse({ path: { sessionId: 'conv-1' } }).success).toBe(true);
    expect(route.params.safeParse({ path: { sessionId: 'conv-1' }, body: null }).success).toBe(
      true
    );
    expect(route.params.safeParse({ path: { sessionId: 'conv-1' }, body: {} }).success).toBe(true);
    expect(
      route.params.safeParse({ path: { sessionId: 'conv-1' }, body: { reason: 'eval' } }).success
    ).toBe(true);
  });

  it('maps ConversationNotFoundError from authorization check to Boom 404 without calling FinishSession', async () => {
    const finish = jest.fn();
    const getSession = jest.fn().mockReturnValue({ finish });
    const assertCanAccessConversation = jest
      .fn()
      .mockRejectedValue(createConversationNotFoundError({ conversationId: 'does-not-exist' }));
    const logger = loggerMock.create();

    await expect(
      route.handler({
        request: { spaceId: 'default' },
        params: { path: { sessionId: 'does-not-exist' } },
        logger,
        getSandboxStart: () => ({ getSession, getSessionForSpace: jest.fn() }),
        assertCanAccessConversation,
      } as never)
    ).rejects.toEqual(notFound('Conversation does-not-exist not found'));

    expect(getSession).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
  });

  it('propagates conversation authorization errors without calling FinishSession', async () => {
    const finish = jest.fn();
    const getSession = jest.fn().mockReturnValue({ finish });
    const authzError = Object.assign(new Error('Forbidden'), { statusCode: 403 });
    const assertCanAccessConversation = jest.fn().mockRejectedValue(authzError);
    const logger = loggerMock.create();

    await expect(
      route.handler({
        request: { spaceId: 'default' },
        params: { path: { sessionId: 'private-conv' }, body: { reason: 'eval' } },
        logger,
        getSandboxStart: () => ({ getSession, getSessionForSpace: jest.fn() }),
        assertCanAccessConversation,
      } as never)
    ).rejects.toBe(authzError);

    expect(assertCanAccessConversation).toHaveBeenCalledWith(
      { spaceId: 'default' },
      'private-conv'
    );
    expect(getSession).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
  });

  it('calls FinishSession on the request-scoped session and returns released status', async () => {
    const finish = jest.fn().mockResolvedValue({ released: true });
    const getSession = jest.fn().mockReturnValue({ finish });
    const assertCanAccessConversation = jest.fn().mockResolvedValue(undefined);
    const request = { spaceId: 'default' };
    const logger = loggerMock.create();

    await expect(
      route.handler({
        request,
        params: { path: { sessionId: 'conv-1' }, body: { reason: 'eval' } },
        logger,
        getSandboxStart: () => ({ getSession, getSessionForSpace: jest.fn() }),
        assertCanAccessConversation,
      } as never)
    ).resolves.toEqual({ released: true });

    expect(assertCanAccessConversation).toHaveBeenCalledWith(request, 'conv-1');
    expect(getSession).toHaveBeenCalledWith(request, 'conv-1', {
      type: 'api',
      route: 'finish_sandbox_session',
    });
    expect(finish).toHaveBeenCalledWith('eval');
  });

  it('returns released=false when sandbox plugin is unavailable', async () => {
    const logger = loggerMock.create();

    await expect(
      route.handler({
        request: { spaceId: 'default' },
        params: { path: { sessionId: 'conv-1' } },
        logger,
        getSandboxStart: () => undefined,
        assertCanAccessConversation: jest.fn().mockResolvedValue(undefined),
      } as never)
    ).resolves.toEqual({ released: false });
  });

  it.each([
    ['UNIMPLEMENTED', 12],
    ['PERMISSION_DENIED', 7],
  ])('treats %s as best-effort and returns released=false', async (statusCode, code) => {
    const finish = jest.fn().mockRejectedValue(makeRpcError(statusCode, code));
    const logger = loggerMock.create();

    await expect(
      route.handler({
        request: { spaceId: 'default' },
        params: { path: { sessionId: 'conv-1' }, body: { reason: 'eval' } },
        logger,
        getSandboxStart: () => ({
          getSession: jest.fn().mockReturnValue({ finish }),
          getSessionForSpace: jest.fn(),
        }),
        assertCanAccessConversation: jest.fn().mockResolvedValue(undefined),
      } as never)
    ).resolves.toEqual({ released: false });
    expect(logger.debug).toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs a warning and returns released=false on unexpected gRPC errors', async () => {
    const finish = jest.fn().mockRejectedValue(makeRpcError('INTERNAL', 13));
    const logger = loggerMock.create();

    await expect(
      route.handler({
        request: { spaceId: 'default' },
        params: { path: { sessionId: 'conv-1' } },
        logger,
        getSandboxStart: () => ({
          getSession: jest.fn().mockReturnValue({ finish }),
          getSessionForSpace: jest.fn(),
        }),
        assertCanAccessConversation: jest.fn().mockResolvedValue(undefined),
      } as never)
    ).resolves.toEqual({ released: false });
    expect(logger.warn).toHaveBeenCalled();
  });
});
