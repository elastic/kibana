/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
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
  it('requires agentBuilder:write privilege', () => {
    const { authz } = route.security;
    expect('requiredPrivileges' in authz && authz.requiredPrivileges).toEqual([
      'agentBuilder:write',
    ]);
  });

  it('calls FinishSession on the request-scoped session and returns released status', async () => {
    const finish = jest.fn().mockResolvedValue({ released: true });
    const getSession = jest.fn().mockReturnValue({ finish });
    const request = { spaceId: 'default' };
    const logger = loggerMock.create();

    await expect(
      route.handler({
        request,
        params: { path: { sessionId: 'conv-1' }, body: { reason: 'eval' } },
        logger,
        getSandboxStart: () => ({ getSession, getSessionForSpace: jest.fn() }),
      } as never)
    ).resolves.toEqual({ released: true });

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
      } as never)
    ).resolves.toEqual({ released: false });
    expect(logger.warn).toHaveBeenCalled();
  });
});
