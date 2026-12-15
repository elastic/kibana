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
  [429, SavedObjectsErrorHelpers.decorateTooManyRequestsError],
  [500, SavedObjectsErrorHelpers.decorateGeneralError],
  [503, SavedObjectsErrorHelpers.decorateEsUnavailableError],
] as const;

async function expectErrorResponse(lookup: Promise<unknown>, statusCode: number, kind: string) {
  const response = httpServerMock.createResponseFactory();
  await lookup.catch(async (error) => defaultFleetErrorHandler({ error, response }));
  expect(response.customError).toHaveBeenCalledWith({
    statusCode,
    body: { message: `Failed to retrieve ${kind} policy` },
  });
}

describe.each(policies)(
  '$kind policy lookup errors',
  ({ kind, type, notFoundError, get, bulkGet }) => {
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

      it.each([429, 500, 503])(
        'maps per-item HTTP %i without exposing details',
        async (statusCode) => {
          mockItemError(soClient, statusCode);

          await expectErrorResponse(lookup(soClient), statusCode, kind);
        }
      );

      it.each(decorateErrors)(
        'maps a Saved Objects rejection to HTTP %i without exposing details',
        async (statusCode, decorate) => {
          soClient.bulkGet.mockRejectedValue(decorate(new Error(internalMessage)));

          await expectErrorResponse(lookup(soClient), statusCode, kind);
        }
      );

      it('preserves the status of a rejected Elasticsearch response without exposing details', async () => {
        const error = new errors.ResponseError({
          statusCode: 502,
          body: {
            status: 500,
            error: { type: 'unavailable_shards_exception', reason: internalMessage },
          },
        } as ConstructorParameters<typeof errors.ResponseError>[0]);
        soClient.bulkGet.mockRejectedValue(SavedObjectsErrorHelpers.decorateGeneralError(error));

        await expectErrorResponse(lookup(soClient), 502, kind);
      });
    });

    it('keeps the Saved Objects not-found error for single lookups', async () => {
      mockItemError(soClient, 404);

      const error = await get(soClient).catch((lookupError) => lookupError);
      expect(SavedObjectsErrorHelpers.isNotFoundError(error)).toBe(true);
    });

    it('only skips missing results when requested in bulk lookups', async () => {
      mockItemError(soClient, 404);

      await expect(bulkGet(soClient, false)).rejects.toBeInstanceOf(notFoundError);
      await expect(bulkGet(soClient, true)).resolves.toEqual([]);
    });
  }
);

describe('policy lookup enrichment errors', () => {
  beforeEach(() => {
    appContextService.start(createAppContextStartContractMock());
  });

  afterEach(() => {
    appContextService.stop();
  });

  it('preserves HTTP 503 while loading package policies for an agent policy', async () => {
    const soClient = createSavedObjectClientMock();
    soClient.bulkGet.mockResolvedValue({
      saved_objects: [
        {
          id: policyId,
          type: LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE,
          attributes: { name: 'Agent policy' },
          references: [],
        },
      ],
    });
    soClient.find.mockRejectedValue(
      SavedObjectsErrorHelpers.decorateEsUnavailableError(new Error(internalMessage))
    );

    await expectErrorResponse(agentPolicyService.get(soClient, policyId), 503, 'agent');
  });

  it('preserves HTTP 429 while loading the installation for a package policy', async () => {
    const soClient = createSavedObjectClientMock();
    soClient.bulkGet.mockResolvedValue({
      saved_objects: [
        {
          id: policyId,
          type: LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
          attributes: { package: { name: 'test-package', version: '1.0.0' } },
          references: [],
        },
      ],
    });
    soClient.get.mockRejectedValue(
      SavedObjectsErrorHelpers.decorateTooManyRequestsError(new Error(internalMessage))
    );

    await expectErrorResponse(packagePolicyService.get(soClient, policyId), 429, 'package');
  });
});
