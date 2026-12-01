/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';

import { agentPolicyService, getAgentPolicySavedObjectType } from '../agent_policy';
import { auditLoggingService } from '../audit_logging';
import { packagePolicyService, getPackagePolicySavedObjectType } from '../package_policy';
import { PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE } from '../../constants';
import { setupFleet } from '../setup';
import { getAgentsByKuery, forceUnenrollAgent } from '../agents';
import { listEnrollmentApiKeys, deleteEnrollmentApiKeys } from '../api_keys';

import { resetPreconfiguredAgentPolicies } from './reset_agent_policies';
import { buildPolicyBaseIdsWithFallbackKuery } from '../../../common/services/version_specific_policies_utils';

jest.mock('../agent_policy');
jest.mock('../package_policy');
jest.mock('../setup');
jest.mock('../agents');
jest.mock('../api_keys');
jest.mock('../audit_logging');

const mockedSetupFleet = setupFleet as jest.MockedFunction<typeof setupFleet>;
const mockedForceUnenrollAgent = forceUnenrollAgent as jest.MockedFunction<
  typeof forceUnenrollAgent
>;
const mockedDeleteEnrollmentApiKeys = deleteEnrollmentApiKeys as jest.MockedFunction<
  typeof deleteEnrollmentApiKeys
>;
const mockedGetAgentsByKuery = getAgentsByKuery as jest.MockedFunction<typeof getAgentsByKuery>;
const mockedListEnrollmentApiKeys = listEnrollmentApiKeys as jest.MockedFunction<
  typeof listEnrollmentApiKeys
>;

const mockedAgentPolicyService = agentPolicyService as jest.Mocked<typeof agentPolicyService>;
const mockedPackagePolicyService = packagePolicyService as jest.Mocked<typeof packagePolicyService>;
const mockedGetAgentPolicySavedObjectType = getAgentPolicySavedObjectType as jest.MockedFunction<
  typeof getAgentPolicySavedObjectType
>;
const mockedGetPackagePolicySavedObjectType =
  getPackagePolicySavedObjectType as jest.MockedFunction<typeof getPackagePolicySavedObjectType>;
const mockedAuditLoggingService = auditLoggingService as jest.Mocked<typeof auditLoggingService>;

jest.mock('../app_context', () => ({
  appContextService: {
    getLogger: () =>
      new Proxy(
        {},
        {
          get(_, property) {
            if (property === 'get') {
              return () =>
                new Proxy(
                  {},
                  {
                    get() {
                      return jest.fn();
                    },
                  }
                );
            }

            return jest.fn();
          },
        }
      ),
  },
}));

describe('reset agent policies', () => {
  it('should not unenroll agents or revoke enrollment api keys if there is no existing policies', async () => {
    const soClient = savedObjectsClientMock.create();
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    mockedAgentPolicyService.list.mockResolvedValueOnce({
      items: [],
    } as any);
    mockedPackagePolicyService.list.mockResolvedValueOnce({
      items: [],
    } as any);
    soClient.find.mockImplementation(async (option) => {
      if (option.type === PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE) {
        return { saved_objects: [] } as any;
      }

      throw new Error('not mocked');
    });
    await resetPreconfiguredAgentPolicies(soClient, esClient);

    expect(mockedSetupFleet).toHaveBeenCalled();
    expect(mockedForceUnenrollAgent).not.toHaveBeenCalled();
    expect(mockedDeleteEnrollmentApiKeys).not.toHaveBeenCalled();
  });

  it('should unenroll agents and revoke enrollment api keys if there is policies', async () => {
    const soClient = savedObjectsClientMock.create();
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    mockedAgentPolicyService.list.mockResolvedValueOnce({
      items: [{ id: 'policy1' }],
    } as any);
    mockedPackagePolicyService.list.mockResolvedValueOnce({
      items: [],
    } as any);
    mockedGetAgentsByKuery.mockResolvedValueOnce({
      agents: [{ id: 'agent1' }],
    } as any);
    mockedListEnrollmentApiKeys.mockResolvedValueOnce({
      items: [{ id: 'key1' }],
    } as any);
    soClient.find.mockImplementation(async (option) => {
      if (option.type === PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE) {
        return {
          saved_objects: [],
        } as any;
      }

      throw new Error('not mocked');
    });
    await resetPreconfiguredAgentPolicies(soClient, esClient);

    expect(mockedSetupFleet).toHaveBeenCalled();
    expect(mockedForceUnenrollAgent).toHaveBeenCalled();
    expect(mockedDeleteEnrollmentApiKeys).toHaveBeenCalled();
  });

  it('should find the agents by their base policy id, so agents on #sentinel are unenrolled, and the enrollment api keys by the policy id', async () => {
    const soClient = savedObjectsClientMock.create();
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    mockedAgentPolicyService.list.mockResolvedValueOnce({
      items: [{ id: 'policy1' }, { id: 'policy2' }],
    } as any);
    mockedPackagePolicyService.list.mockResolvedValueOnce({ items: [] } as any);
    mockedGetAgentsByKuery.mockResolvedValueOnce({ agents: [] } as any);
    mockedListEnrollmentApiKeys.mockResolvedValueOnce({ items: [] } as any);
    soClient.find.mockImplementation(async (option) => {
      if (option.type === PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE) {
        return { saved_objects: [] } as any;
      }
      throw new Error('not mocked');
    });

    await resetPreconfiguredAgentPolicies(soClient, esClient);

    expect(mockedGetAgentsByKuery).toHaveBeenCalledWith(
      esClient,
      soClient,
      expect.objectContaining({
        kuery: buildPolicyBaseIdsWithFallbackKuery(['policy1', 'policy2']),
      })
    );
    // enrollment api keys always have the plain policy id
    expect(mockedListEnrollmentApiKeys).toHaveBeenCalledWith(
      esClient,
      expect.objectContaining({ kuery: 'policy_id:"policy1" or policy_id:"policy2"' })
    );
  });

  describe('_deleteGhostPackagePolicies with legacy (non-space-aware) saved object types', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockedGetAgentPolicySavedObjectType.mockResolvedValue('ingest-agent-policies');
      mockedGetPackagePolicySavedObjectType.mockResolvedValue('ingest-package-policies');
      mockedAgentPolicyService.list.mockResolvedValueOnce({ items: [] } as any);
    });

    it('should resolve the legacy agent policy type and not delete a package policy whose parent agent policy exists', async () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      mockedPackagePolicyService.list.mockResolvedValueOnce({
        items: [{ id: 'pkgPolicy1', name: 'pkgPolicy1', policy_ids: ['policy1'] }],
      } as any);
      soClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [{ id: 'policy1', type: 'ingest-agent-policies', attributes: {} }],
      } as any);
      soClient.find.mockImplementation(async (option) => {
        if (option.type === PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE) {
          return { saved_objects: [] } as any;
        }
        throw new Error('not mocked');
      });

      await resetPreconfiguredAgentPolicies(soClient, esClient);

      expect(soClient.bulkGet).toHaveBeenCalledWith([
        { id: 'policy1', type: 'ingest-agent-policies' },
      ]);
      expect(soClient.delete).not.toHaveBeenCalled();
      expect(mockedSetupFleet).toHaveBeenCalled();
    });

    it('should delete a ghost package policy using the resolved legacy package policy type', async () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      mockedPackagePolicyService.list.mockResolvedValueOnce({
        items: [{ id: 'pkgPolicy1', name: 'pkgPolicy1', policy_ids: ['policy1'] }],
      } as any);
      soClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'policy1',
            type: 'ingest-agent-policies',
            error: { statusCode: 404, message: 'Not found', error: 'Not Found' },
          },
        ],
      } as any);
      soClient.delete.mockResolvedValueOnce(undefined as any);
      soClient.find.mockImplementation(async (option) => {
        if (option.type === PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE) {
          return { saved_objects: [] } as any;
        }
        throw new Error('not mocked');
      });

      await resetPreconfiguredAgentPolicies(soClient, esClient);

      expect(soClient.delete).toHaveBeenCalledWith('ingest-package-policies', 'pkgPolicy1');
      // Reset runs on the internal client (no security-extension auditing), so the cleanup delete
      // must be audited explicitly.
      expect(mockedAuditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledWith({
        action: 'delete',
        id: 'pkgPolicy1',
        name: 'pkgPolicy1',
        savedObjectType: 'ingest-package-policies',
      });
      expect(mockedSetupFleet).toHaveBeenCalled();
    });

    it('should not abort the reset when deleting a ghost package policy 404s', async () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      mockedPackagePolicyService.list.mockResolvedValueOnce({
        items: [{ id: 'pkgPolicy1', name: 'pkgPolicy1', policy_ids: ['policy1'] }],
      } as any);
      soClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'policy1',
            type: 'ingest-agent-policies',
            error: { statusCode: 404, message: 'Not found', error: 'Not Found' },
          },
        ],
      } as any);
      soClient.delete.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('ingest-package-policies', 'pkgPolicy1')
      );
      soClient.find.mockImplementation(async (option) => {
        if (option.type === PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE) {
          return { saved_objects: [] } as any;
        }
        throw new Error('not mocked');
      });

      await expect(resetPreconfiguredAgentPolicies(soClient, esClient)).resolves.not.toThrow();

      expect(mockedSetupFleet).toHaveBeenCalled();
    });

    it('should propagate non-404 errors from deleting a ghost package policy', async () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      mockedPackagePolicyService.list.mockResolvedValueOnce({
        items: [{ id: 'pkgPolicy1', name: 'pkgPolicy1', policy_ids: ['policy1'] }],
      } as any);
      soClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'policy1',
            type: 'ingest-agent-policies',
            error: { statusCode: 404, message: 'Not found', error: 'Not Found' },
          },
        ],
      } as any);
      soClient.delete.mockRejectedValueOnce(new Error('boom'));
      soClient.find.mockImplementation(async (option) => {
        if (option.type === PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE) {
          return { saved_objects: [] } as any;
        }
        throw new Error('not mocked');
      });

      await expect(resetPreconfiguredAgentPolicies(soClient, esClient)).rejects.toThrow('boom');

      expect(mockedSetupFleet).not.toHaveBeenCalled();
    });
  });

  describe('deletion record cleanup auditing', () => {
    it('audits the deletion-record delete with the agent policy id from its attributes', async () => {
      const soClient = savedObjectsClientMock.create();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      mockedPackagePolicyService.list.mockResolvedValueOnce({ items: [] } as any);
      // The policy is already deleted, so get() resolves to undefined (the 404-handled path) and no
      // existing-data cleanup runs; the test focuses on the deletion-record cleanup.
      mockedAgentPolicyService.get.mockResolvedValue(undefined as any);
      // One existing deletion record for policy1, stored under a random saved-object id.
      soClient.find.mockImplementation(async (option) => {
        if (option.type === PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE) {
          return {
            saved_objects: [{ id: 'random-so-id', attributes: { id: 'policy1' } }],
          } as any;
        }
        throw new Error('not mocked');
      });
      soClient.delete.mockResolvedValue(undefined as any);

      await resetPreconfiguredAgentPolicies(soClient, esClient, 'policy1');

      // The record is deleted by its saved-object id...
      expect(soClient.delete).toHaveBeenCalledWith(
        PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE,
        'random-so-id'
      );
      // ...but the audit event is keyed on the agent policy id so it correlates with the create
      // event emitted when the policy was deleted.
      expect(mockedAuditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledWith({
        action: 'delete',
        id: 'policy1',
        savedObjectType: PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE,
      });
    });
  });
});
