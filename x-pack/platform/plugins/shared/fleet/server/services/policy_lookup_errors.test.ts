/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';

import {
  AgentPolicyNotFoundError,
  defaultFleetErrorHandler,
  PackagePolicyNotFoundError,
} from '../errors';
import { createAppContextStartContractMock, createSavedObjectClientMock } from '../mocks';
import {
  LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE,
  LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
} from '../../common/constants';
import { agentPolicyService } from './agent_policy';
import { appContextService } from './app_context';
import { packagePolicyService } from './package_policy';

const policyId = 'policy-id';
const internalMessage = 'internal Elasticsearch index and node details';
type MockSavedObjectsClient = ReturnType<typeof createSavedObjectClientMock>;

const policies = [
  {
    kind: 'agent',
    type: LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE,
    notFoundError: AgentPolicyNotFoundError,
    get: (client: MockSavedObjectsClient) => agentPolicyService.get(client, policyId),
    bulkGet: (client: MockSavedObjectsClient, ignoreMissing: boolean) =>
      agentPolicyService.getByIds(client, [policyId], { ignoreMissing }),
  },
  {
    kind: 'package',
    type: LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
    notFoundError: PackagePolicyNotFoundError,
    get: (client: MockSavedObjectsClient) => packagePolicyService.get(client, policyId),
    bulkGet: (client: MockSavedObjectsClient, ignoreMissing: boolean) =>
      packagePolicyService.getByIDs(client, [policyId], { ignoreMissing }),
  },
];

const decorateErrors = [
  [403, SavedObjectsErrorHelpers.decorateForbiddenError],
  [429, SavedObjectsErrorHelpers.decorateTooManyRequestsError],
  [500, SavedObjectsErrorHelpers.decorateGeneralError],
  [503, SavedObjectsErrorHelpers.decorateEsUnavailableError],
] as const;

const backendUnauthorizedErrors = [
  ['Elasticsearch', (error: Error) => error],
  ['Saved Objects-decorated Elasticsearch', SavedObjectsErrorHelpers.decorateNotAuthorizedError],
] as const;

function createBackendUnauthorizedError() {
  return new errors.ResponseError({
    statusCode: 401,
    body: { error: { type: 'security_exception', reason: internalMessage } },
  } as ConstructorParameters<typeof errors.ResponseError>[0]);
}

async function expectErrorResponse(lookup: Promise<unknown>, statusCode: number, message: string) {
  const response = httpServerMock.createResponseFactory();
  await lookup.catch(async (error) => defaultFleetErrorHandler({ error, response }));
  expect(response.customError).toHaveBeenCalledWith({
    statusCode,
    body: { message },
  });
}

describe.each(policies)('$kind policy lookup errors', ({ type, notFoundError, get, bulkGet }) => {
  let soClient: MockSavedObjectsClient;

  beforeEach(() => {
    appContextService.start(createAppContextStartContractMock());
    soClient = createSavedObjectClientMock();
  });

  afterEach(() => {
    appContextService.stop();
  });

  const mockItemError = (client: MockSavedObjectsClient, statusCode: number) =>
    client.bulkGet.mockResolvedValue({
      saved_objects: [
        {
          type,
          id: policyId,
          error: { statusCode, error: 'Elasticsearch failure', message: internalMessage },
        },
      ],
    });

  describe.each(['single', 'bulk'] as const)('%s lookup', (lookupType) => {
    const lookup = (client: MockSavedObjectsClient) =>
      lookupType === 'single' ? get(client) : bulkGet(client, true);

    it.each([401, 429, 500, 503])(
      'preserves per-item HTTP %i and the upstream message',
      async (statusCode) => {
        mockItemError(soClient, statusCode);

        await expectErrorResponse(lookup(soClient), statusCode, internalMessage);
      }
    );

    it.each(decorateErrors)(
      'preserves a Saved Objects rejection with HTTP %i and its stack',
      async (statusCode, decorate) => {
        const error = decorate(new Error(internalMessage));
        soClient.bulkGet.mockRejectedValue(error);

        await expect(lookup(soClient)).rejects.toBe(error);
        expect(error.stack).toContain('ORIGINAL STACK TRACE');
        await expectErrorResponse(lookup(soClient), statusCode, error.output.payload.message);
      }
    );

    it.each(backendUnauthorizedErrors)(
      'propagates a rejected %s HTTP 401 unchanged',
      async (_source, decorate) => {
        const error = createBackendUnauthorizedError();
        soClient.bulkGet.mockRejectedValue(decorate(error));

        await expect(lookup(soClient)).rejects.toBe(error);
        await expectErrorResponse(lookup(soClient), 401, error.message);
      }
    );
  });

  it('logs the backend detail and preserves it as metadata for a failed item', async () => {
    const { error: logError } = appContextService.getLogger();
    mockItemError(soClient, 503);

    await expect(get(soClient)).rejects.toMatchObject({
      statusCode: 503,
      meta: { message: internalMessage },
    });
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining(`[${policyId}]: 503 ${internalMessage}`)
    );
  });

  it('keeps the Saved Objects not-found error for single lookups', async () => {
    mockItemError(soClient, 404);

    const error = await get(soClient).catch((lookupError) => lookupError);
    expect(SavedObjectsErrorHelpers.isNotFoundError(error)).toBe(true);
    expect(error).toMatchObject({ message: expect.stringContaining(`[${type}/${policyId}]`) });
  });

  it('only skips missing results when requested in bulk lookups', async () => {
    mockItemError(soClient, 404);

    await expect(bulkGet(soClient, false)).rejects.toBeInstanceOf(notFoundError);
    await expect(bulkGet(soClient, true)).resolves.toEqual([]);
  });
});
