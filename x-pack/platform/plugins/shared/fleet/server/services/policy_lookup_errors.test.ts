/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import Boom from '@hapi/boom';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';

import {
  AgentPolicyNotFoundError,
  defaultFleetErrorHandler,
  FleetErrorWithStatusCode,
  FleetNotFoundError,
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
import * as spaceHelpers from './spaces/helpers';

afterEach(() => {
  jest.restoreAllMocks();
});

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
        'preserves per-item HTTP %i and the upstream message',
        async (statusCode) => {
          mockItemError(soClient, statusCode);

          await expectErrorResponse(lookup(soClient), statusCode, internalMessage);
        }
      );

      it('does not turn a backend item failure into a Kibana login challenge', async () => {
        mockItemError(soClient, 401);

        await expectErrorResponse(lookup(soClient), 500, internalMessage);
      });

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

      it('preserves the status and identity of a rejected Elasticsearch response', async () => {
        const error = new errors.ResponseError({
          statusCode: 502,
          body: {
            status: 500,
            error: { type: 'unavailable_shards_exception', reason: internalMessage },
          },
        } as ConstructorParameters<typeof errors.ResponseError>[0]);
        soClient.bulkGet.mockRejectedValue(SavedObjectsErrorHelpers.decorateGeneralError(error));

        await expect(lookup(soClient)).rejects.toBe(error);
        await expectErrorResponse(lookup(soClient), 502, error.message);
      });

      it.each(backendUnauthorizedErrors)(
        'converts a rejected %s HTTP 401 and keeps its stack and details',
        async (_source, decorate) => {
          const error = decorate(createBackendUnauthorizedError());
          soClient.bulkGet.mockRejectedValue(error);

          await expect(lookup(soClient)).rejects.toMatchObject({ statusCode: 500, meta: error });
          expect(error.stack).toContain('ORIGINAL STACK TRACE');
          expect(appContextService.getLogger().error).toHaveBeenCalledWith(
            expect.stringContaining(`[${policyId}]: ${error.message}`)
          );
          await expectErrorResponse(lookup(soClient), 500, `Failed to retrieve ${kind} policy`);
        }
      );

      it.each([0, 1])(
        'converts a backend HTTP 401 on preliminary space awareness read %i',
        async (successfulReads) => {
          const error = SavedObjectsErrorHelpers.decorateNotAuthorizedError(
            createBackendUnauthorizedError()
          );
          const readSpaceAwareness = jest
            .spyOn(spaceHelpers, 'isSpaceAwarenessEnabled')
            .mockResolvedValue(false);
          const rejectNextRead = () => {
            if (successfulReads === 1) {
              readSpaceAwareness.mockResolvedValueOnce(false);
            }
            readSpaceAwareness.mockRejectedValueOnce(error);
          };

          rejectNextRead();
          await expect(lookup(soClient)).rejects.toMatchObject({ statusCode: 500, meta: error });
          rejectNextRead();
          await expectErrorResponse(lookup(soClient), 500, `Failed to retrieve ${kind} policy`);
          expect(soClient.bulkGet).not.toHaveBeenCalled();
        }
      );

      it('preserves a Kibana authentication error from a preliminary read', async () => {
        const error = Boom.unauthorized('Kibana session expired');
        jest.spyOn(spaceHelpers, 'isSpaceAwarenessEnabled').mockRejectedValue(error);

        await expect(lookup(soClient)).rejects.toBe(error);
        await expectErrorResponse(lookup(soClient), 401, error.message);
        expect(soClient.bulkGet).not.toHaveBeenCalled();
      });

      it('preserves a Kibana authentication error', async () => {
        const error = Boom.unauthorized('Kibana session expired');
        soClient.bulkGet.mockRejectedValue(error);

        await expect(lookup(soClient)).rejects.toBe(error);
        await expectErrorResponse(lookup(soClient), 401, error.message);
      });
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
    });

    it('converts a backend HTTP 401 while constructing a single lookup not-found error', async () => {
      const error = SavedObjectsErrorHelpers.decorateNotAuthorizedError(
        createBackendUnauthorizedError()
      );
      mockItemError(soClient, 404);
      jest
        .spyOn(spaceHelpers, 'isSpaceAwarenessEnabled')
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockRejectedValueOnce(error);

      await expectErrorResponse(get(soClient), 500, `Failed to retrieve ${kind} policy`);
      expect(soClient.bulkGet).toHaveBeenCalledTimes(1);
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

  it.each([401, 503])('handles backend HTTP %i while enriching an agent policy', async (status) => {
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
    const error =
      status === 401
        ? SavedObjectsErrorHelpers.decorateNotAuthorizedError(createBackendUnauthorizedError())
        : SavedObjectsErrorHelpers.decorateEsUnavailableError(new Error(internalMessage));
    soClient.find.mockRejectedValue(error);

    await expectErrorResponse(
      agentPolicyService.get(soClient, policyId),
      status === 401 ? 500 : status,
      status === 401 ? 'Failed to retrieve package policy' : error.output.payload.message
    );
  });

  it.each([0, 1])(
    'converts a backend HTTP 401 on package enrichment space awareness read %i',
    async (successfulReads) => {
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
      const error = SavedObjectsErrorHelpers.decorateNotAuthorizedError(
        createBackendUnauthorizedError()
      );
      const readSpaceAwareness = jest
        .spyOn(spaceHelpers, 'isSpaceAwarenessEnabled')
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false);
      if (successfulReads === 1) {
        readSpaceAwareness.mockResolvedValueOnce(false);
      }
      readSpaceAwareness.mockRejectedValueOnce(error);

      await expectErrorResponse(
        agentPolicyService.get(soClient, policyId),
        500,
        'Failed to retrieve package policy'
      );
      expect(soClient.bulkGet).toHaveBeenCalledTimes(1);
      expect(soClient.find).not.toHaveBeenCalled();
    }
  );

  it.each([
    [409, new FleetErrorWithStatusCode('nested policy conflict', 409)],
    [404, new FleetNotFoundError('nested policy not found')],
  ] as const)(
    'preserves nested Fleet HTTP %i and the original error',
    async (statusCode, error) => {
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
      const nestedLookup = jest
        .spyOn(packagePolicyService, 'findAllForAgentPolicy')
        .mockRejectedValue(error);
      try {
        await expect(agentPolicyService.get(soClient, policyId)).rejects.toBe(error);
        await expectErrorResponse(
          agentPolicyService.get(soClient, policyId),
          statusCode,
          error.message
        );
      } finally {
        nestedLookup.mockRestore();
      }
    }
  );

  describe('package installation lookup', () => {
    let soClient: MockSavedObjectsClient;

    beforeEach(() => {
      soClient = createSavedObjectClientMock();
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
    });

    it.each(backendUnauthorizedErrors)(
      'converts a rejected %s HTTP 401 and retains the installation stack',
      async (_source, decorate) => {
        const error = decorate(createBackendUnauthorizedError());
        soClient.get.mockRejectedValue(error);

        await expect(packagePolicyService.get(soClient, policyId)).rejects.toMatchObject({
          statusCode: 500,
          meta: error,
        });
        expect(error.stack).toContain('Failed to get package [test-package]');
        await expectErrorResponse(
          packagePolicyService.get(soClient, policyId),
          500,
          'Failed to retrieve package policy'
        );
      }
    );

    it.each(decorateErrors)(
      'preserves a Saved Objects rejection with HTTP %i and its stack',
      async (statusCode, decorate) => {
        const error = decorate(new Error(internalMessage));
        soClient.get.mockRejectedValue(error);

        await expect(packagePolicyService.get(soClient, policyId)).rejects.toBe(error);
        expect(error.stack).toContain('Failed to get package [test-package]');
        await expectErrorResponse(
          packagePolicyService.get(soClient, policyId),
          statusCode,
          error.output.payload.message
        );
      }
    );

    it('preserves a Kibana authentication error', async () => {
      const error = Boom.unauthorized('Kibana session expired');
      soClient.get.mockRejectedValue(error);

      await expect(packagePolicyService.get(soClient, policyId)).rejects.toBe(error);
      await expectErrorResponse(packagePolicyService.get(soClient, policyId), 401, error.message);
    });
  });
});
