/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, elasticsearchServiceMock, httpServerMock } from '@kbn/core/server/mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import type { EsWorkflowExecution } from '@kbn/workflows';
import {
  assertInitiatorRequest,
  INITIATOR_CREDENTIAL_ERROR,
  resolveInitiatorRequest,
} from './resolve_initiator_request';
import { UNSUPPORTED_INITIATOR } from './unsupported_run_as_mode';
import type { ContextDependencies } from '../workflow_context_manager/types';

const createInitiatorExecution = (): EsWorkflowExecution =>
  ({
    id: 'exec-1',
    workflowId: 'wf-1',
    spaceId: 'default',
    triggeredBy: 'manual',
    context: {},
    workflowDefinition: {
      version: '1',
      name: 'Initiator workflow',
      enabled: true,
      triggers: [{ type: 'manual' }],
      steps: [],
      settings: { run_as: 'initiator' },
    },
    effectiveIdentity: {
      type: 'user',
      mode: 'initiator',
      username: 'alice',
      realm: 'native',
      profileUid: 'u_alice',
    },
  }) as unknown as EsWorkflowExecution;

const setupMocks = (authenticateError: unknown) => {
  const coreStart = coreMock.createStart();
  const scoped = elasticsearchServiceMock.createScopedClusterClient();
  scoped.asCurrentUser.security.authenticate.mockRejectedValue(authenticateError);
  jest.spyOn(coreStart.elasticsearch.client, 'asScoped').mockReturnValue(scoped);
  jest
    .spyOn(coreStart.security.authc, 'getPrincipal')
    .mockReturnValue({ type: 'api_key', id: 'key-1' } as never);
  const { authz } = securityMock.createStart();
  const request = httpServerMock.createKibanaRequest({ spaceId: 'default' });
  Object.defineProperty(request, 'isFakeRequest', { value: true });
  return {
    coreStart,
    request,
    dependencies: { coreStart, authz } as unknown as ContextDependencies,
  };
};

describe('resolveInitiatorRequest and assertInitiatorRequest error classification', () => {
  it.each([
    ['401 statusCode', { statusCode: 401 }],
    ['403 statusCode', { statusCode: 403 }],
    ['401 meta.statusCode', { meta: { statusCode: 401 } }],
  ])('treats %s from security.authenticate() as permanent 403', async (_label, error) => {
    const { request, dependencies } = setupMocks(error);

    await expect(
      resolveInitiatorRequest(request, 'default', dependencies, true, 'u_alice')
    ).rejects.toMatchObject({
      output: { statusCode: 403 },
      message: UNSUPPORTED_INITIATOR,
    });

    await expect(
      assertInitiatorRequest(createInitiatorExecution(), request, dependencies)
    ).rejects.toMatchObject({
      output: { statusCode: 403 },
      message: INITIATOR_CREDENTIAL_ERROR.message,
    });
  });

  it.each([
    ['503 statusCode', { statusCode: 503 }],
    ['502 meta.statusCode', { meta: { statusCode: 502 } }],
    ['network Error', new Error('ECONNRESET')],
  ])('propagates transient %s from security.authenticate() as 503', async (_label, error) => {
    const { request, dependencies } = setupMocks(error);

    await expect(
      resolveInitiatorRequest(request, 'default', dependencies, true, 'u_alice')
    ).rejects.toMatchObject({
      output: { statusCode: 503 },
      message: 'Could not authenticate the workflow initiator. Please retry.',
    });

    await expect(
      assertInitiatorRequest(createInitiatorExecution(), request, dependencies)
    ).rejects.toMatchObject({
      output: { statusCode: 503 },
      message: 'Could not authenticate the workflow initiator. Please retry.',
    });
  });

  it('classifies security.getApiKey 401/403 as 403 and transient errors as 503', async () => {
    const coreStart = coreMock.createStart();
    const scoped = elasticsearchServiceMock.createScopedClusterClient();
    scoped.asCurrentUser.security.authenticate.mockResolvedValue({
      username: 'alice',
      enabled: true,
      authentication_type: 'api_key',
      authentication_realm: { name: 'native', type: 'native' },
      api_key: { id: 'key-1' },
    } as never);
    scoped.asCurrentUser.security.getApiKey
      .mockRejectedValueOnce({ statusCode: 401 })
      .mockRejectedValueOnce({ statusCode: 503 })
      .mockRejectedValueOnce(new Error('ECONNRESET'));
    jest.spyOn(coreStart.elasticsearch.client, 'asScoped').mockReturnValue(scoped);
    jest
      .spyOn(coreStart.security.authc, 'getPrincipal')
      .mockReturnValue({ type: 'api_key', id: 'key-1' } as never);
    const request = httpServerMock.createKibanaRequest({ spaceId: 'default' });
    Object.defineProperty(request, 'isFakeRequest', { value: true });
    const dependencies = { coreStart } as unknown as ContextDependencies;

    await expect(
      assertInitiatorRequest(createInitiatorExecution(), request, dependencies)
    ).rejects.toMatchObject({
      output: { statusCode: 403 },
      message: INITIATOR_CREDENTIAL_ERROR.message,
    });

    await expect(
      assertInitiatorRequest(createInitiatorExecution(), request, dependencies)
    ).rejects.toMatchObject({
      output: { statusCode: 503 },
      message: 'Could not authenticate the workflow initiator. Please retry.',
    });

    await expect(
      assertInitiatorRequest(createInitiatorExecution(), request, dependencies)
    ).rejects.toMatchObject({
      output: { statusCode: 503 },
      message: 'Could not authenticate the workflow initiator. Please retry.',
    });
  });
});
