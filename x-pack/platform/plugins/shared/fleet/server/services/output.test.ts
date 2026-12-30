/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectsClientMock, elasticsearchServiceMock } from '@kbn/core/server/mocks';

import { securityMock } from '@kbn/security-plugin/server/mocks';

import type { Logger } from '@kbn/logging';

import { RESERVED_CONFIG_YML_KEYS } from '../../common/constants';

import type { OutputSOAttributes } from '../types';
import { OUTPUT_SAVED_OBJECT_TYPE } from '../constants';

import { outputService, outputIdToUuid } from './output';
import { appContextService } from './app_context';
import { agentPolicyService } from './agent_policy';
import { packagePolicyService } from './package_policy';
import { auditLoggingService } from './audit_logging';
import { findAgentlessPolicies } from './outputs/helpers';
import { outputSavedObjectToOutput } from './output';
import { getAgentCountForAgentPolicies } from './agent_policies/agent_policy_agent_count';
import { buildAgentStatusRuntimeField } from './agents/build_status_runtime_field';

jest.mock('./app_context');
jest.mock('./agent_policy');
jest.mock('./package_policy');
jest.mock('./audit_logging');
jest.mock('./secrets');
jest.mock('./outputs/helpers');
jest.mock('./agent_policies/agent_policy_agent_count');
jest.mock('./agents/build_status_runtime_field');

const mockedGetAgentCountForAgentPolicies = getAgentCountForAgentPolicies as jest.MockedFunction<
  typeof getAgentCountForAgentPolicies
>;

const mockedBuildAgentStatusRuntimeField = buildAgentStatusRuntimeField as jest.MockedFunction<
  typeof buildAgentStatusRuntimeField
>;

const mockedFindAgentlessPolicies = findAgentlessPolicies as jest.MockedFunction<
  typeof findAgentlessPolicies
>;

const mockedAuditLoggingService = auditLoggingService as jest.Mocked<typeof auditLoggingService>;
const mockedAppContextService = appContextService as jest.Mocked<typeof appContextService>;
mockedAppContextService.getSecuritySetup.mockImplementation(() => ({
  ...securityMock.createSetup(),
}));

const mockedLogger = {
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
} as unknown as Logger;
mockedAppContextService.getLogger.mockImplementation(() => {
  return mockedLogger;
});

mockedAppContextService.getExperimentalFeatures.mockReturnValue({} as any);

const mockedAgentPolicyService = agentPolicyService as jest.Mocked<typeof agentPolicyService>;
const mockedPackagePolicyService = packagePolicyService as jest.Mocked<typeof packagePolicyService>;

const CLOUD_ID =
  'dXMtZWFzdC0xLmF3cy5mb3VuZC5pbyRjZWM2ZjI2MWE3NGJmMjRjZTMzYmI4ODExYjg0Mjk0ZiRjNmMyY2E2ZDA0MjI0OWFmMGNjN2Q3YTllOTYyNTc0Mw==';

const CONFIG_WITH_ES_HOSTS = {
  enabled: true,
  agents: {
    enabled: true,
    elasticsearch: {
      hosts: ['http://host1.com'],
    },
  },
};

const CONFIG_WITHOUT_ES_HOSTS = {
  enabled: true,
  agents: {
    enabled: true,
    elasticsearch: {},
  },
};

function mockOutputSO(id: string, attributes: any = {}, updatedAt?: string) {
  return {
    id: outputIdToUuid(id),
    type: 'ingest-outputs',
    references: [],
    attributes: {
      output_id: id,
      ...attributes,
    },
    updated_at: updatedAt,
  };
}

function getMockedSoClient(
  options: { defaultOutputId?: string; defaultOutputMonitoringId?: string } = {}
) {
  const soClient = savedObjectsClientMock.create();

  soClient.get.mockImplementation(async (type: string, id: string) => {
    switch (id) {
      case outputIdToUuid('output-test'): {
        return mockOutputSO('output-test');
      }
      case outputIdToUuid('existing-default-output'): {
        return mockOutputSO('existing-default-output');
      }
      case outputIdToUuid('existing-default-monitoring-output'): {
        return mockOutputSO('existing-default-monitoring-output', {
          is_default: true,
          type: 'elasticsearch',
        });
      }
      case outputIdToUuid('existing-default-and-default-monitoring-output'): {
        return mockOutputSO('existing-default-and-default-monitoring-output', {
          is_default: true,
          is_default_monitoring: true,
        });
      }
      case outputIdToUuid('existing-preconfigured-default-output'): {
        return mockOutputSO('existing-preconfigured-default-output', {
          is_default: true,
          is_preconfigured: true,
        });
      }

      case outputIdToUuid('existing-preconfigured-default-output-allow-edit-name'): {
        return mockOutputSO('existing-preconfigured-default-output-allow-edit-name', {
          name: 'test',
          allow_edit: ['name'],
        });
      }

      case outputIdToUuid('existing-logstash-output'): {
        return mockOutputSO('existing-logstash-output', {
          type: 'logstash',
          is_default: false,
        });
      }

      case outputIdToUuid('existing-kafka-output'): {
        return mockOutputSO('existing-kafka-output', {
          type: 'kafka',
          is_default: false,
        });
      }

      case outputIdToUuid('existing-es-output'): {
        return mockOutputSO('existing-es-output', {
          type: 'elasticsearch',
          is_default: false,
        });
      }

      case outputIdToUuid('existing-remote-es-output'): {
        return mockOutputSO('existing-remote-es-output', {
          type: 'remote_elasticsearch',
          is_default: false,
          service_token: 'plain',
        });
      }

      default:
        return mockOutputSO(id, {
          type: 'remote_elasticsearch',
        });
    }
  });
  soClient.update.mockImplementation(async (type, id, data) => {
    return {
      id,
      type,
      attributes: {},
      references: [],
    };
  });
  soClient.create.mockImplementation(async (type, data, createOptions) => {
    return {
      id: createOptions?.id || 'generated-id',
      type,
      attributes: {},
      references: [],
    };
  });
  soClient.find.mockImplementation(async (findOptions) => {
    if (
      options?.defaultOutputMonitoringId &&
      findOptions.searchFields &&
      findOptions.searchFields.includes('is_default_monitoring') &&
      findOptions.search === 'true'
    ) {
      return {
        page: 1,
        per_page: 10,
        saved_objects: [
          {
            score: 0,
            ...(await soClient.get(
              'ingest-outputs',
              outputIdToUuid(options.defaultOutputMonitoringId)
            )),
          },
        ],
        total: 1,
      };
    }

    if (
      options?.defaultOutputId &&
      findOptions.searchFields &&
      findOptions.searchFields.includes('is_default') &&
      findOptions.search === 'true'
    ) {
      return {
        page: 1,
        per_page: 10,
        saved_objects: [
          {
            score: 0,
            ...(await soClient.get('ingest-outputs', outputIdToUuid(options.defaultOutputId))),
          },
        ],
        total: 1,
      };
    }

    return {
      page: 1,
      per_page: 10,
      saved_objects: [],
      total: 0,
    };
  });

  mockedAppContextService.getInternalUserSOClient.mockReturnValue(soClient);
  mockedAppContextService.getInternalUserSOClientWithoutSpaceExtension.mockReturnValue(soClient);
  mockedAppContextService.getInternalUserSOClientForSpaceId.mockReturnValue(soClient);

  return soClient;
}

describe('Output Service', () => {
  const esClientMock = elasticsearchServiceMock.createElasticsearchClient();

  const mockedAgentPolicyWithFleetServerResolvedValue = {
    items: [
      {
        name: 'fleet server policy',
        id: 'fleet_server_policy',
        is_default_fleet_server: true,
        package_policies: [
          {
            name: 'fleet-server-123',
            package: {
              name: 'fleet_server',
            },
          },
        ],
      },
      {
        name: 'agent policy 1',
        id: 'agent_policy_1',
        is_managed: false,
        package_policies: [
          {
            name: 'nginx',
            package: {
              name: 'nginx',
            },
          },
        ],
      },
    ],
  } as unknown as ReturnType<typeof mockedAgentPolicyService.list>;

  const mockedPackagePolicyWithFleetServerResolvedValue = {
    items: [
      {
        name: 'fleet-server-123',
        policy_ids: ['fleet_server_policy'],
        package: {
          name: 'fleet_server',
        },
      },
    ],
  } as unknown as ReturnType<typeof mockedPackagePolicyService.list>;

  const mockedAgentPolicyWithSyntheticsResolvedValue = {
    items: [
      {
        name: 'synthetics policy',
        id: 'synthetics_policy',
        package_policies: [
          {
            name: 'synthetics-123',
            package: {
              name: 'synthetics',
            },
          },
        ],
      },
      {
        name: 'agent policy 1',
        id: 'agent_policy_1',
        is_managed: false,
        package_policies: [
          {
            name: 'nginx',
            package: {
              name: 'nginx',
            },
          },
        ],
      },
    ],
  } as unknown as ReturnType<typeof mockedAgentPolicyService.list>;

  const mockedPackagePolicyWithSyntheticsResolvedValue = {
    items: [
      {
        name: 'synthetics-123',
        policy_ids: ['synthetics_policy'],
        package: {
          name: 'synthetics',
        },
      },
    ],
  } as unknown as ReturnType<typeof mockedPackagePolicyService.list>;

  const mockedAgentlessPolicyResolvedValue = {
    items: [
      {
        name: 'agentless policy',
        id: 'agentless_policy',
        supports_agentless: true,
        package_policies: [
          {
            name: 'elastic_connectors',
            package: {
              name: 'elastic_connectors',
            },
          },
        ],
      },
    ],
  } as unknown as ReturnType<typeof mockedAgentPolicyService.list>;

  beforeEach(() => {
    mockedAgentPolicyService.getByIDs.mockResolvedValue([]);
    mockedAgentPolicyService.list.mockClear();
    mockedPackagePolicyService.list.mockReset();
    mockedAgentPolicyService.hasAPMIntegration.mockClear();
    mockedAgentPolicyService.hasFleetServerIntegration.mockClear();
    mockedAgentPolicyService.hasSyntheticsIntegration.mockClear();
    mockedAgentPolicyService.removeOutputFromAll.mockReset();
    mockedPackagePolicyService.removeOutputFromAll.mockReset();
    mockedAppContextService.getInternalUserSOClient.mockReset();
    mockedAppContextService.getEncryptedSavedObjectsSetup.mockReset();
    mockedAuditLoggingService.writeCustomSoAuditLog.mockReset();
    mockedAgentPolicyService.update.mockReset();
    mockedPackagePolicyService.list.mockResolvedValue({
      items: [],
    } as any);
    mockedFindAgentlessPolicies.mockResolvedValue([]);
  });

  afterEach(() => {
    mockedAgentPolicyService.getByIDs.mockClear();
  });

  describe('create', () => {
    describe('elasticsearch output', () => {
      it('works with a predefined id', async () => {
        const soClient = getMockedSoClient();

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test' }
        );

        expect(soClient.create).toBeCalled();

        // ID should always be the same for a predefined id
        expect(soClient.create.mock.calls[0][2]?.id).toEqual(outputIdToUuid('output-test'));
        expect((soClient.create.mock.calls[0][1] as OutputSOAttributes).output_id).toEqual(
          'output-test'
        );
      });

      it('should create a new default output if none exists before', async () => {
        const soClient = getMockedSoClient();

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test' }
        );

        expect(soClient.update).not.toBeCalled();
      });

      it('should update existing default output when creating a new default output', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'existing-default-output',
        });

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test' }
        );

        expect(soClient.update).toBeCalledTimes(1);
        expect(soClient.update).toBeCalledWith(
          expect.anything(),
          outputIdToUuid('existing-default-output'),
          { is_default: false }
        );
      });

      it('should create a new default monitoring output if none exists before', async () => {
        const soClient = getMockedSoClient();

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: true,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test' }
        );

        expect(soClient.update).not.toBeCalled();
      });

      it('should update existing default monitoring output when creating a new default output', async () => {
        const soClient = getMockedSoClient({
          defaultOutputMonitoringId: 'existing-default-monitoring-output',
        });

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: true,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test' }
        );

        expect(soClient.update).toBeCalledTimes(1);
        expect(soClient.update).toBeCalledWith(
          expect.anything(),
          outputIdToUuid('existing-default-monitoring-output'),
          { is_default_monitoring: false }
        );
      });

      it('should call audit logger', async () => {
        const soClient = getMockedSoClient();

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: true,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test' }
        );

        expect(mockedAuditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledWith({
          action: 'create',
          id: outputIdToUuid('output-test'),
          savedObjectType: OUTPUT_SAVED_OBJECT_TYPE,
        });
      });

      it('should set preset: balanced by default when creating a new ES output', async () => {
        const soClient = getMockedSoClient({});

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
          },
          {
            id: 'output-1',
          }
        );

        expect(soClient.create).toBeCalledWith(
          OUTPUT_SAVED_OBJECT_TYPE,
          // Preset should be inferred as balanced if not provided
          expect.objectContaining({
            preset: 'balanced',
          }),
          expect.anything()
        );
      });

      it('should set preset: balanced by default when creating a new remote ES output', async () => {
        const soClient = getMockedSoClient({});
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'remote_elasticsearch',
          },
          {
            id: 'output-1',
          }
        );

        expect(soClient.create).toBeCalledWith(
          OUTPUT_SAVED_OBJECT_TYPE,
          // Preset should be inferred as balanced if not provided
          expect.objectContaining({
            preset: 'balanced',
          }),
          expect.anything()
        );
      });

      it('should set preset: custom when config_yaml contains a reserved key', async () => {
        const soClient = getMockedSoClient({});

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
            config_yaml: `
              bulk_max_size: 1000
            `,
          },
          {
            id: 'output-1',
          }
        );

        expect(soClient.create).toBeCalledWith(
          OUTPUT_SAVED_OBJECT_TYPE,
          expect.objectContaining({
            preset: 'custom',
          }),
          expect.anything()
        );
      });

      it('should honor preset: custom in attributes', async () => {
        const soClient = getMockedSoClient({});

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
            config_yaml: `
              some_non_reserved_key: foo
            `,
            preset: 'custom',
          },
          {
            id: 'output-1',
          }
        );

        expect(soClient.create).toBeCalledWith(
          OUTPUT_SAVED_OBJECT_TYPE,
          expect.objectContaining({
            preset: 'custom',
          }),
          expect.anything()
        );
      });

      it('should throw an error when preset: balanced is provided but config_yaml contains a reserved key', async () => {
        const soClient = getMockedSoClient({});

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Test',
              type: 'elasticsearch',
              config_yaml: `
              bulk_max_size: 1000
            `,
              preset: 'balanced',
            },
            {
              id: 'output-1',
            }
          )
        ).rejects.toThrow(
          `preset cannot be balanced when config_yaml contains one of ${RESERVED_CONFIG_YML_KEYS.join(
            ', '
          )}`
        );

        expect(soClient.create).not.toBeCalled();
      });

      // With preconfigured outputs
      it('should throw when an existing preconfigured default output and creating a new default output outside of preconfiguration', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'existing-preconfigured-default-output',
        });

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: true,
              is_default_monitoring: false,
              name: 'Test',
              type: 'elasticsearch',
            },
            { id: 'output-test' }
          )
        ).rejects.toThrow(
          `Preconfigured output existing-preconfigured-default-output is_default cannot be updated outside of kibana config file.`
        );
      });

      it('should update existing default preconfigured monitoring output when creating a new default output from preconfiguration', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'existing-preconfigured-default-output',
        });

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: true,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test', fromPreconfiguration: true }
        );

        expect(soClient.update).toBeCalledTimes(1);
        expect(soClient.update).toBeCalledWith(
          expect.anything(),
          outputIdToUuid('existing-preconfigured-default-output'),
          { is_default: false }
        );
      });
    });

    describe('logstash output', () => {
      it('should throw if encryptedSavedObject is not configured', async () => {
        const soClient = getMockedSoClient({});

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Test',
              type: 'logstash',
            },
            { id: 'output-test' }
          )
        ).rejects.toThrow(`logstash output needs encrypted saved object api key to be set`);
      });

      it('should work if encryptedSavedObject is configured', async () => {
        const soClient = getMockedSoClient({});
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
          },
          { id: 'output-test' }
        );
        expect(soClient.create).toBeCalled();
      });

      it('should update fleet server policies with data_output_id=default_output_id if a new default logstash output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
        mockedPackagePolicyService.list.mockResolvedValue(
          mockedPackagePolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.getByIDs.mockResolvedValue(
          (await mockedAgentPolicyWithFleetServerResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toBeCalledWith(
          expect.anything(),
          expect.anything(),
          'fleet_server_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });

      it('reassigns policy data outputs through a space-scoped internal client, not the caller client', async () => {
        // Creating a non-ES default output reassigns the data output of Fleet Server / Synthetics /
        // agentless policies. That is a Fleet internal side effect: the caller only holds the
        // privilege to write the output (Settings: All), not agent policies, so the reassignment
        // must go through the internal client or it 403s. It must also be scoped to each policy's
        // own space, or a policy in a non-default space is not found. Regression guard for the
        // privilege narrowing (403) and its space-scoping follow-up.
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        const internalSpaceSoClient = savedObjectsClientMock.create();
        mockedAppContextService.getInternalUserSOClientForSpaceId.mockReturnValue(
          internalSpaceSoClient
        );
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
        mockedPackagePolicyService.list.mockResolvedValue(
          mockedPackagePolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.getByIDs.mockResolvedValue(
          (await mockedAgentPolicyWithFleetServerResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
          },
          { id: 'output-1' }
        );

        expect(mockedAppContextService.getInternalUserSOClientForSpaceId).toHaveBeenCalled();
        expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
          internalSpaceSoClient,
          expect.anything(),
          'fleet_server_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
        // the caller client is never used to write agent policies
        expect(mockedAgentPolicyService.update).not.toHaveBeenCalledWith(
          soClient,
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.anything()
        );
      });

      it('should update synthetics policies with data_output_id=default_output_id if a new default logstash output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithSyntheticsResolvedValue
        );
        mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
        mockedPackagePolicyService.list.mockResolvedValue(
          mockedPackagePolicyWithSyntheticsResolvedValue
        );
        mockedAgentPolicyService.getByIDs.mockResolvedValue(
          (await mockedAgentPolicyWithSyntheticsResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toBeCalledWith(
          expect.anything(),
          expect.anything(),
          'synthetics_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });

      it('should update agentless policies with data_output_id=default_output_id if a new default logstash output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
        mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
        mockedFindAgentlessPolicies.mockResolvedValueOnce(
          (await mockedAgentlessPolicyResolvedValue).items
        );
        mockedAgentPolicyService.getByIDs.mockResolvedValue(
          (await mockedAgentlessPolicyResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toBeCalledWith(
          expect.anything(),
          expect.anything(),
          'agentless_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });

      it('should allow to create a new logstash output with no errors if is not set as default', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
          },
          { id: 'output-1' }
        );
      });

      it('should store output secrets as plain text if disabled', async () => {
        const soClient = getMockedSoClient({});
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
            ssl: {
              certificate: 'xxx',
            },
            secrets: {
              ssl: {
                key: 'secretKey',
              },
            },
          },
          { id: 'output-test' }
        );
        expect(soClient.create).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            ssl: JSON.stringify({ certificate: 'xxx', key: 'secretKey' }),
          }),
          expect.anything()
        );
      });
    });

    describe('kafka output', () => {
      it('should throw if encryptedSavedObject is not configured', async () => {
        const soClient = getMockedSoClient({});

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Test',
              type: 'kafka',
              topics: [{ topic: 'test' }],
            },
            { id: 'output-test' }
          )
        ).rejects.toThrow(`kafka output needs encrypted saved object api key to be set`);
      });

      it('should update fleet server policies with data_output_id=default_output_id if a new default kafka output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
        mockedPackagePolicyService.list.mockResolvedValue(
          mockedPackagePolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.getByIDs.mockResolvedValue(
          (await mockedAgentPolicyWithFleetServerResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'kafka',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toBeCalledWith(
          expect.anything(),
          expect.anything(),
          'fleet_server_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });

      it('should update synthetics policies with data_output_id=default_output_id if a new default kafka output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithSyntheticsResolvedValue
        );
        mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
        mockedPackagePolicyService.list.mockResolvedValue(
          mockedPackagePolicyWithSyntheticsResolvedValue
        );
        mockedAgentPolicyService.getByIDs.mockResolvedValue(
          (await mockedAgentPolicyWithSyntheticsResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'kafka',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toBeCalledWith(
          expect.anything(),
          expect.anything(),
          'synthetics_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });

      it('should update agentless policies with data_output_id=default_output_id if a new default kafka output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
        mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
        mockedFindAgentlessPolicies.mockResolvedValueOnce(
          (await mockedAgentlessPolicyResolvedValue).items
        );
        mockedAgentPolicyService.getByIDs.mockResolvedValue(
          (await mockedAgentlessPolicyResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'kafka',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toBeCalledWith(
          expect.anything(),
          expect.anything(),
          'agentless_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });

      it('should allow to create a new kafka output with no errors if is not set as default', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'kafka',
          },
          { id: 'output-1' }
        );
      });

      it('should clear proxy_id when creating a kafka output that has proxy_id set', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'kafka',
            proxy_id: 'proxy-1',
          },
          { id: 'output-1' }
        );

        expect(soClient.create).toBeCalledWith(
          expect.anything(),
          expect.objectContaining({ proxy_id: null }),
          expect.anything()
        );
      });
    });

    describe('remote elasticsearch output', () => {
      it('should update agentless policies with data_output_id=default_output_id if a new default remote es output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
        mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
        mockedFindAgentlessPolicies.mockResolvedValueOnce(
          (await mockedAgentlessPolicyResolvedValue).items
        );
        mockedAgentPolicyService.getByIDs.mockResolvedValue(
          (await mockedAgentlessPolicyResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'remote_elasticsearch',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toBeCalledWith(
          expect.anything(),
          expect.anything(),
          'agentless_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });
      it('should not throw when a remote es output is attempted to be created as default data output', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: true,
              is_default_monitoring: false,
              name: 'Test',
              type: 'remote_elasticsearch',
            },
            { id: 'output-1' }
          )
        ).resolves.not.toThrow();
      });
    });

    it('should throw FleetError when given an invalid id', async () => {
      const soClient = getMockedSoClient();

      await expect(
        outputService.create(
          soClient,
          esClientMock,
          { is_default: false, is_default_monitoring: false, name: 'Test', type: 'elasticsearch' },
          { id: '../bad-id' }
        )
      ).rejects.toThrow('id is not valid');
    });
  });

  describe('update', () => {
    it('should update existing default output when updating an output to become the default output', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'existing-default-output',
      });
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'output-test', {
        is_default: true,
      });

      expect(soClient.update).toBeCalledTimes(2);
      expect(soClient.update).toBeCalledWith(expect.anything(), outputIdToUuid('output-test'), {
        is_default: true,
      });
      expect(soClient.update).toBeCalledWith(
        expect.anything(),
        outputIdToUuid('existing-default-output'),
        { is_default: false }
      );
    });

    it('should not update existing default output when the output is already the default one', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'existing-default-output',
      });
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-default-output', {
        is_default: true,
        name: 'Test',
      });

      expect(soClient.update).toBeCalledTimes(1);
      expect(soClient.update).toBeCalledWith(
        expect.anything(),
        outputIdToUuid('existing-default-output'),
        { is_default: true, name: 'Test' }
      );
    });

    it('should not set default output to false when the output is already the default one', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'existing-default-and-default-monitoring-output',
      });

      await expect(
        outputService.update(
          soClient,
          esClientMock,
          'existing-default-and-default-monitoring-output',
          {
            is_default: false,
            name: 'Test',
          }
        )
      ).rejects.toThrow(
        `Default output existing-default-and-default-monitoring-output cannot be set to is_default=false or is_default_monitoring=false manually. Make another output the default first.`
      );
    });

    it('should not set default monitoring output to false when the output is already the default one', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'existing-default-and-default-monitoring-output',
      });

      await expect(
        outputService.update(
          soClient,
          esClientMock,
          'existing-default-and-default-monitoring-output',
          {
            is_default_monitoring: false,
            name: 'Test',
          }
        )
      ).rejects.toThrow(
        `Default output existing-default-and-default-monitoring-output cannot be set to is_default=false or is_default_monitoring=false manually. Make another output the default first.`
      );
    });

    it('should update existing default monitoring output when updating an output to become the default monitoring output', async () => {
      const soClient = getMockedSoClient({
        defaultOutputMonitoringId: 'existing-default-monitoring-output',
      });

      await outputService.update(soClient, esClientMock, 'output-test', {
        is_default_monitoring: true,
      });

      expect(soClient.update).toBeCalledTimes(2);
      expect(soClient.update).toBeCalledWith(expect.anything(), outputIdToUuid('output-test'), {
        is_default_monitoring: true,
      });
      expect(soClient.update).toBeCalledWith(
        expect.anything(),
        outputIdToUuid('existing-default-monitoring-output'),
        { is_default_monitoring: false }
      );
    });

    // With preconfigured outputs
    it('Do not allow to update a preconfigured output outside from preconfiguration', async () => {
      const soClient = getMockedSoClient();
      await expect(
        outputService.update(soClient, esClientMock, 'existing-preconfigured-default-output', {
          config_yaml: 'test: 123',
        })
      ).rejects.toThrow(
        'Preconfigured output existing-preconfigured-default-output config_yaml cannot be updated outside of kibana config file.'
      );
    });

    it('Allow to update a preconfigured output from preconfiguration', async () => {
      const soClient = getMockedSoClient();
      await outputService.update(
        soClient,
        esClientMock,
        'existing-preconfigured-default-output',
        {
          config_yaml: '',
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toBeCalled();
    });

    it('Allow to update preconfigured output allowed to edit field from preconfiguration', async () => {
      const soClient = getMockedSoClient();
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
      await outputService.update(
        soClient,
        esClientMock,
        'existing-preconfigured-default-output-allow-edit-name',
        {
          name: 'test 123',
        },
        {
          fromPreconfiguration: false,
        }
      );

      expect(soClient.update).toBeCalled();
    });

    it('Should throw when an existing preconfigured default output and updating an output to become the default one outside of preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'existing-preconfigured-default-output',
      });
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await expect(
        outputService.update(soClient, esClientMock, 'output-test', {
          is_default: true,
          is_default_monitoring: false,
          name: 'Test',
          type: 'elasticsearch',
        })
      ).rejects.toThrow(
        `Preconfigured output existing-preconfigured-default-output is_default cannot be updated outside of kibana config file.`
      );
    });

    it('Should update existing default preconfigured monitoring output when updating an output to become the default one from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'existing-default-output',
      });
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          is_default: true,
          is_default_monitoring: false,
          name: 'Test',
          type: 'elasticsearch',
        },
        { fromPreconfiguration: true }
      );

      expect(soClient.update).toBeCalledTimes(2);
      expect(soClient.update).toBeCalledWith(
        expect.anything(),
        outputIdToUuid('existing-default-output'),
        { is_default: false }
      );
    });

    // With ES output
    it('Should delete Logstash specific fields if the output type change to ES', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-logstash-output', {
        type: 'elasticsearch',
        hosts: ['http://test:4343'],
      });

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'elasticsearch',
        hosts: ['http://test:4343'],
        ssl: null,
        preset: 'balanced',
      });
    });

    it('Should delete Kafka specific fields if the output type change to ES', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-kafka-output', {
        type: 'elasticsearch',
        hosts: ['http://test:4343'],
      });

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'elasticsearch',
        hosts: ['http://test:4343'],
        auth_type: null,
        connection_type: null,
        broker_timeout: null,
        required_acks: null,
        client_id: null,
        compression: null,
        compression_level: null,
        hash: null,
        key: null,
        partition: null,
        password: null,
        random: null,
        round_robin: null,
        sasl: null,
        ssl: null,
        timeout: null,
        topic: null,
        topics: null,
        headers: null,
        username: null,
        version: null,
        preset: 'balanced',
      });
    });

    it('should clear proxy_id when updating a kafka output that has proxy_id set', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-kafka-output', {
        proxy_id: 'proxy-1',
        name: 'updated kafka',
      });

      expect(soClient.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ proxy_id: null })
      );
    });

    // With logstash output
    it('Should work if you try to make that output the default output and no policies using default output has APM integration', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-logstash-output', {
        is_default: true,
      });

      expect(soClient.update).toBeCalled();
    });

    it('Should call update with null fields if', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-logstash-output', {
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        config_yaml: null,
        ssl: null,
      });

      expect(soClient.update).toBeCalled();
      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        config_yaml: null,
        ssl: null,
      });
    });

    it('Should throw if you try to make that output the default output and some policies using default output has APM integration', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await expect(
        outputService.update(soClient, esClientMock, 'existing-logstash-output', {
          is_default: true,
        })
      ).rejects.toThrow(`Logstash output cannot be used with APM integration.`);
    });

    it('Should delete ES specific fields if the output type changes to logstash', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);

      await outputService.update(soClient, esClientMock, 'existing-es-output', {
        type: 'logstash',
        hosts: ['test:4343'],
      });

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        ca_sha256: null,
        ca_trusted_fingerprint: null,
      });
    });

    it('Should delete Kafka specific fields if the output type changes to logstash', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-kafka-output', {
        type: 'logstash',
        hosts: ['test:4343'],
      });

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        auth_type: null,
        connection_type: null,
        broker_timeout: null,
        required_acks: null,
        client_id: null,
        compression: null,
        compression_level: null,
        hash: null,
        ssl: null,
        key: null,
        partition: null,
        password: null,
        random: null,
        round_robin: null,
        sasl: null,
        timeout: null,
        topic: null,
        topics: null,
        headers: null,
        username: null,
        version: null,
      });
    });

    it('Should update fleet server policies with data_output_id=default_output_id if a default ES output is changed to logstash', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(
        mockedAgentPolicyWithFleetServerResolvedValue
      );
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithFleetServerResolvedValue
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
      });

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
      });
      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'fleet_server_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('Should update fleet server policies with data_output_id=default_output_id and force=true if a default ES output is changed to logstash, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(
        mockedAgentPolicyWithFleetServerResolvedValue
      );
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithFleetServerResolvedValue
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'logstash',
          hosts: ['test:4343'],
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
      });
      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'fleet_server_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('should update synthetics policies with data_output_id=default_output_id if a default ES output is changed to logstash', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentPolicyWithSyntheticsResolvedValue);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithSyntheticsResolvedValue
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
      });

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
      });
      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'synthetics_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('should update synthetics policies with data_output_id=default_output_id and force=true if a default ES output is changed to logstash, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentPolicyWithSyntheticsResolvedValue);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithSyntheticsResolvedValue
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'logstash',
          hosts: ['test:4343'],
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
      });
      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'synthetics_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('should update agentless policies with data_output_id=default_output_id if a default ES output is changed to logstash', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
      });

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
      });
      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('should update agentless policies with data_output_id=default_output_id and force=true if a default ES output is changed to logstash, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'logstash',
          hosts: ['test:4343'],
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
      });
      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('Should return an error if trying to change the output to logstash for fleet server policy', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue(
        mockedAgentPolicyWithFleetServerResolvedValue
      );
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithFleetServerResolvedValue
      );

      await expect(
        outputService.update(soClient, esClientMock, 'existing-es-output', {
          type: 'logstash',
          hosts: ['test:4343'],
        })
      ).rejects.toThrowError(
        'Logstash output cannot be used with Fleet Server integration in fleet server policy. Please create a new Elasticsearch output.'
      );
    });

    it('Should return an error if trying to change the output to logstash for synthetics policy', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentPolicyWithSyntheticsResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithSyntheticsResolvedValue
      );

      await expect(
        outputService.update(soClient, esClientMock, 'existing-es-output', {
          type: 'logstash',
          hosts: ['test:4343'],
        })
      ).rejects.toThrowError(
        'Logstash output cannot be used with Synthetics integration in synthetics policy. Please create a new Elasticsearch output.'
      );
    });

    it('Should return an error if trying to change the output to logstash for agentless policy', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );
      await expect(
        outputService.update(soClient, esClientMock, 'existing-es-output', {
          type: 'logstash',
          hosts: ['test:4343'],
        })
      ).rejects.toThrowError(
        'Logstash output cannot be used with agentless integration in agentless policy. Please create a new Elasticsearch output.'
      );
    });

    it('should call audit logger', async () => {
      const soClient = getMockedSoClient({ defaultOutputId: 'existing-es-output' });

      await outputService.update(soClient, esClientMock, 'existing-es-output', {
        hosts: ['new-host:443'],
      });

      expect(mockedAuditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledWith({
        action: 'update',
        id: outputIdToUuid('existing-es-output'),
        savedObjectType: OUTPUT_SAVED_OBJECT_TYPE,
      });
    });

    // With Kafka output
    it('Should delete ES specific fields if the output type changes to kafka', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [],
      } as any);

      await outputService.update(soClient, esClientMock, 'existing-es-output', {
        type: 'kafka',
        hosts: ['test:4343'],
      });

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        broker_timeout: 10,
        required_acks: 1,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        proxy_id: null,
      });
    });

    it('Should delete Logstash specific fields if the output type changes to kafka', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [],
      } as any);

      await outputService.update(soClient, esClientMock, 'existing-logstash-output', {
        type: 'kafka',
        hosts: ['test:4343'],
      });

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        hosts: ['test:4343'],
        broker_timeout: 10,
        required_acks: 1,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        type: 'kafka',
        version: '1.0.0',
        proxy_id: null,
      });
    });

    it('Should update fleet server policies with data_output_id=default_output_id if a default ES output is changed to kafka', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(
        mockedAgentPolicyWithFleetServerResolvedValue
      );
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithFleetServerResolvedValue
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
      });

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        broker_timeout: 10,
        required_acks: 1,
        proxy_id: null,
      });
      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'fleet_server_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('Should update fleet server policies with data_output_id=default_output_id and force=true if a default ES output is changed to kafka, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(
        mockedAgentPolicyWithFleetServerResolvedValue
      );
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithFleetServerResolvedValue
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'kafka',
          hosts: ['test:4343'],
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        broker_timeout: 10,
        required_acks: 1,
        proxy_id: null,
      });
      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'fleet_server_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('should update synthetics policies with data_output_id=default_output_id if a default ES output is changed to kafka', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentPolicyWithSyntheticsResolvedValue);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithSyntheticsResolvedValue
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
      });

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        broker_timeout: 10,
        required_acks: 1,
        proxy_id: null,
      });
      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'synthetics_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('should update synthetics policies with data_output_id=default_output_id and force=true if a default ES output is changed to kafka, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentPolicyWithSyntheticsResolvedValue);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithSyntheticsResolvedValue
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'kafka',
          hosts: ['test:4343'],
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        broker_timeout: 10,
        required_acks: 1,
        proxy_id: null,
      });
      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'synthetics_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('should update agentless policies with data_output_id=default_output_id if a default ES output is changed to kafka', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
      });

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        broker_timeout: 10,
        required_acks: 1,
        proxy_id: null,
      });
      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('should update agentless policies with data_output_id=default_output_id and force=true if a default ES output is changed to kafka, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'kafka',
          hosts: ['test:4343'],
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        broker_timeout: 10,
        required_acks: 1,
        proxy_id: null,
      });
      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('Should return an error if trying to change the output to kafka for agentless policy', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );
      await expect(
        outputService.update(soClient, esClientMock, 'existing-es-output', {
          type: 'kafka',
          hosts: ['test:4343'],
        })
      ).rejects.toThrowError(
        'Kafka output cannot be used with agentless integration in agentless policy. Please create a new Elasticsearch output.'
      );
    });

    // remote ES
    it('should not throw when a remote es output is attempted to be updated as default data output', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });

      await expect(
        outputService.update(soClient, esClientMock, 'output-test', {
          is_default: true,
          is_default_monitoring: false,
          name: 'Test',
          type: 'remote_elasticsearch',
        })
      ).resolves.not.toThrow();
    });

    it('Should delete service_token if updated remote es output does not have a value', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);

      await outputService.update(soClient, esClientMock, 'existing-remote-es-output', {
        type: 'remote_elasticsearch',
      });

      expect(soClient.update).toBeCalledWith(expect.anything(), expect.anything(), {
        type: 'remote_elasticsearch',
        service_token: null,
        preset: 'balanced',
      });
    });

    it('should update agentless policies with data_output_id=default_output_id if a default ES output is changed to remote ES', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'remote_elasticsearch',
        is_default: true,
      });

      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('should update agentless policies with data_output_id=default_output_id and force=true if a default ES output is changed to remote ES, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'remote_elasticsearch',
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(mockedAgentPolicyService.update).toBeCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('Should return an error if trying to change the output to remote es for agentless policy', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );
      await expect(
        outputService.update(soClient, esClientMock, 'existing-es-output', {
          type: 'remote_elasticsearch',
        })
      ).rejects.toThrowError(
        'Remote_elasticsearch output cannot be used with agentless integration in agentless policy. Please create a new Elasticsearch output.'
      );
    });
  });

  describe('delete', () => {
    // Preconfigured output
    it('Do not allow to delete a preconfigured output outisde from preconfiguration', async () => {
      const soClient = getMockedSoClient();
      await expect(
        outputService.delete(soClient, 'existing-preconfigured-default-output')
      ).rejects.toThrow(
        'Preconfigured output existing-preconfigured-default-output cannot be deleted outside of kibana config file.'
      );
    });

    it('Allow to delete a preconfigured output from preconfiguration', async () => {
      const soClient = getMockedSoClient();
      await outputService.delete(soClient, 'existing-preconfigured-default-output', {
        fromPreconfiguration: true,
      });

      expect(soClient.delete).toBeCalled();
    });

    it('Call removeOutputFromAll before deleting the output', async () => {
      const soClient = getMockedSoClient();
      await outputService.delete(soClient, 'output-test');
      expect(mockedAgentPolicyService.removeOutputFromAll).toBeCalledWith(
        undefined,
        'output-test',
        {
          force: false,
        }
      );
      expect(mockedPackagePolicyService.removeOutputFromAll).toBeCalledWith(
        undefined,
        'output-test',
        {
          force: false,
        }
      );
      expect(soClient.delete).toBeCalled();
    });

    it('Call removeOutputFromAll with with force before deleting the output, if deleted from preconfiguration', async () => {
      const soClient = getMockedSoClient();
      await outputService.delete(soClient, 'existing-preconfigured-default-output', {
        fromPreconfiguration: true,
      });
      expect(mockedAgentPolicyService.removeOutputFromAll).toBeCalledWith(
        undefined,
        'existing-preconfigured-default-output',
        {
          force: true,
        }
      );
      expect(mockedPackagePolicyService.removeOutputFromAll).toBeCalledWith(
        undefined,
        'existing-preconfigured-default-output',
        {
          force: true,
        }
      );
      expect(soClient.delete).toBeCalled();
    });

    it('should call audit logger', async () => {
      const soClient = getMockedSoClient();
      await outputService.delete(soClient, 'existing-es-output');

      expect(mockedAuditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledWith({
        action: 'delete',
        id: outputIdToUuid('existing-es-output'),
        savedObjectType: OUTPUT_SAVED_OBJECT_TYPE,
      });
    });
  });

  describe('get', () => {
    it('work with a predefined id', async () => {
      const soClient = getMockedSoClient();
      const output = await outputService.get(soClient, 'output-test');

      expect(soClient.get).toHaveBeenCalledWith('ingest-outputs', outputIdToUuid('output-test'));

      expect(output.id).toEqual('output-test');
    });

    it('should call audit logger', async () => {
      const soClient = getMockedSoClient();
      await outputService.get(soClient, 'existing-es-output');

      expect(mockedAuditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledWith({
        action: 'get',
        id: outputIdToUuid('existing-es-output'),
        savedObjectType: OUTPUT_SAVED_OBJECT_TYPE,
      });
    });
  });

  describe('ensureDefaultOutput', () => {
    it('returns the existing default output via targeted queries without creating a new one', async () => {
      const soClient = getMockedSoClient({ defaultOutputId: 'existing-default-output' });

      const output = await outputService.ensureDefaultOutput(soClient, esClientMock);

      expect(output.id).toEqual('existing-default-output');
      expect(soClient.create).not.toHaveBeenCalled();
    });
  });

  describe('getDefaultDataOutputId', () => {
    it('work with a predefined id', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      const defaultId = await outputService.getDefaultDataOutputId(soClient);

      expect(soClient.find).toHaveBeenCalled();

      expect(defaultId).toEqual('output-test');
    });
  });

  describe('getDefaultMonitoringOutputOd', () => {
    it('work with a predefined id', async () => {
      const soClient = getMockedSoClient({
        defaultOutputMonitoringId: 'output-test',
      });
      const defaultId = await outputService.getDefaultMonitoringOutputId(soClient);

      expect(soClient.find).toHaveBeenCalled();

      expect(defaultId).toEqual('output-test');
    });
  });

  describe('getDefaultESHosts', () => {
    afterEach(() => {
      mockedAppContextService.getConfig.mockReset();
      mockedAppContextService.getConfig.mockReset();
    });
    it('Should use cloud plugin as the source of truth for ES hosts', () => {
      // @ts-expect-error
      mockedAppContextService.getCloud.mockReturnValue({
        isCloudEnabled: true,
        cloudId: CLOUD_ID,
        elasticsearchUrl: 'https://cec6f261a74bf24ce33bb8811b84294f.us-east-1.aws.found.io:443',
      });

      mockedAppContextService.getConfig.mockReturnValue(CONFIG_WITH_ES_HOSTS);

      const hosts = outputService.getDefaultESHosts();

      expect(hosts).toEqual([
        'https://cec6f261a74bf24ce33bb8811b84294f.us-east-1.aws.found.io:443',
      ]);
    });

    it('Should use the value from the config if not in cloud', () => {
      // @ts-expect-error
      mockedAppContextService.getCloud.mockReturnValue({
        isCloudEnabled: false,
      });

      mockedAppContextService.getConfig.mockReturnValue(CONFIG_WITH_ES_HOSTS);

      const hosts = outputService.getDefaultESHosts();

      expect(hosts).toEqual(['http://host1.com']);
    });

    it('Should use the default value if there is no config', () => {
      // @ts-expect-error
      mockedAppContextService.getCloud.mockReturnValue({
        isCloudEnabled: false,
      });

      mockedAppContextService.getConfig.mockReturnValue(CONFIG_WITHOUT_ES_HOSTS);

      const hosts = outputService.getDefaultESHosts();

      expect(hosts).toEqual(['http://localhost:9200']);
    });
  });

  describe('getLatestOutputHealth', () => {
    let soClient: any;
    beforeEach(() => {
      soClient = getMockedSoClient();
    });

    it('should return unknown state if no hits', async () => {
      esClientMock.search.mockResolvedValue({
        hits: {
          hits: [],
        },
      } as any);

      const response = await outputService.getLatestOutputHealth(esClientMock, 'id');

      expect(response).toEqual({
        state: 'UNKNOWN',
        message: '',
        timestamp: '',
      });
    });

    it('should return state from hits', async () => {
      esClientMock.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _source: {
                state: 'DEGRADED',
                message: 'connection error',
                '@timestamp': '2023-11-30T14:25:31Z',
              },
            },
          ],
        },
      } as any);

      const response = await outputService.getLatestOutputHealth(esClientMock, 'id');

      expect(response).toEqual({
        state: 'DEGRADED',
        message: 'connection error',
        timestamp: '2023-11-30T14:25:31Z',
      });
    });

    it('should apply range filter if updated_at available', async () => {
      const updatedAt = '2023-11-30T14:25:31Z';
      soClient.get.mockResolvedValue(
        mockOutputSO(
          'id',
          {
            type: 'remote_elasticsearch',
          },
          updatedAt
        )
      );

      await outputService.getLatestOutputHealth(esClientMock, 'id');

      expect((esClientMock.search.mock.lastCall?.[0] as any)?.query.bool.must).toEqual([
        {
          range: {
            '@timestamp': {
              gte: updatedAt,
            },
          },
        },
      ]);
    });

    it('should not apply range filter if updated_at is not available', async () => {
      soClient.get.mockResolvedValue(
        mockOutputSO('id', {
          type: 'remote_elasticsearch',
        })
      );

      await outputService.getLatestOutputHealth(esClientMock, 'id');

      expect((esClientMock.search.mock.lastCall?.[0] as any)?.query.bool.must).toEqual([]);
    });

    it('should not apply range filter if output query returns error', async () => {
      soClient.get.mockResolvedValue({ error: { message: 'error' } });

      await outputService.getLatestOutputHealth(esClientMock, 'id');

      expect((esClientMock.search.mock.lastCall?.[0] as any)?.query.bool.must).toEqual([]);
    });
  });

  describe('backfillAllOutputPresets', () => {
    beforeEach(() => {
      mockedAgentPolicyService.bumpAllAgentPoliciesForOutput.mockClear();
    });

    it('backfills the preset for ES outputs that are missing one without decrypting all outputs', async () => {
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
      const soClient = getMockedSoClient({});
      soClient.find.mockResolvedValue({
        page: 1,
        per_page: 1,
        total: 1,
        saved_objects: [
          {
            ...mockOutputSO('output-without-preset', {
              is_preconfigured: false,
              type: 'elasticsearch',
            }),
            score: 0,
          },
        ],
      });

      await expect(
        outputService.backfillAllOutputPresets(soClient, esClientMock)
      ).resolves.not.toThrow();

      expect(soClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          type: OUTPUT_SAVED_OBJECT_TYPE,
          filter: expect.stringContaining('not ingest-outputs.attributes.preset:*'),
        })
      );
      expect(soClient.update).toHaveBeenCalledWith(
        OUTPUT_SAVED_OBJECT_TYPE,
        outputIdToUuid('output-without-preset'),
        expect.objectContaining({ preset: 'balanced' })
      );
      expect(mockedAgentPolicyService.bumpAllAgentPoliciesForOutput).toHaveBeenCalled();
    });

    it('exits early without updating anything when no outputs are missing a preset', async () => {
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
      const soClient = getMockedSoClient({});
      soClient.find.mockResolvedValue({
        page: 1,
        per_page: 1,
        total: 0,
        saved_objects: [],
      });

      await expect(
        outputService.backfillAllOutputPresets(soClient, esClientMock)
      ).resolves.not.toThrow();

      expect(soClient.update).not.toHaveBeenCalled();
      expect(mockedAgentPolicyService.bumpAllAgentPoliciesForOutput).not.toHaveBeenCalled();
    });
  });

  describe('outputSavedObjectToOutput', () => {
    it('should return output object with parsed SSL when SSL is a valid JSON string', () => {
      const so = mockOutputSO('output-test', {
        ssl: '{ "certificate": "cert", "key": "key" }',
      });

      const output = outputSavedObjectToOutput(so);

      expect(output.ssl).toEqual({ certificate: 'cert', key: 'key' });
    });

    it('should return output object with no SSL field when SSL is an invalid JSON string', () => {
      const so = mockOutputSO('output-test', {
        ssl: 'invalid-json',
      });

      const output = outputSavedObjectToOutput(so);

      expect(output.ssl).toEqual(undefined);
      expect(mockedLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`Unable to parse ssl for output ${so.id}`)
      );
      expect(mockedLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`ssl value: invalid-json`)
      );
    });

    it('should return output object with no SSL field when SSL is not a string', () => {
      const so = mockOutputSO('output-test', {
        ssl: { certificate: 'cert', key: 'key' },
      });

      const output = outputSavedObjectToOutput(so);

      expect(output.ssl).toEqual(undefined);
    });

    it('should use canonical output_id even when attributes contain a poisoned id field', () => {
      const so = mockOutputSO('output-test', {
        type: 'elasticsearch',
        id: '../../../malicious-id',
      });

      const output = outputSavedObjectToOutput(so);

      expect(output.id).toBe('output-test');
    });

    it('should use so.id as fallback when output_id is absent, not attributes.id', () => {
      const so = {
        id: 'uuid-fallback',
        type: 'ingest-outputs',
        references: [],
        attributes: {
          name: 'Test',
          type: 'elasticsearch',
          id: 'poisoned-id',
        },
      };

      const output = outputSavedObjectToOutput(so as any);

      expect(output.id).toBe('uuid-fallback');
    });

    it('OTLP branch: canonical output_id wins over poisoned attributes.id', () => {
      const so = mockOutputSO('otlp-output-test', {
        type: 'otlp',
        id: 'poisoned-otlp-id',
        otlp_exporter: {
          endpoint: 'https://otel.example.com:4317',
          protocol: 'grpc',
        },
      });

      const output = outputSavedObjectToOutput(so);

      expect(output.id).toBe('otlp-output-test');
    });

    it('OTLP branch: uses so.id fallback when output_id absent and attributes.id is poisoned', () => {
      const so = {
        id: 'otlp-uuid-fallback',
        type: 'ingest-outputs',
        references: [],
        attributes: {
          name: 'Test OTLP',
          type: 'otlp',
          id: 'poisoned-otlp-id',
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
          },
        },
      };

      const output = outputSavedObjectToOutput(so as any);

      expect(output.id).toBe('otlp-uuid-fallback');
    });
  });

  describe('getAgentAndPolicyCountForOutput', () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();

    async function* makeIdPages(...pages: string[][]): AsyncIterable<string[]> {
      for (const page of pages) {
        yield page;
      }
    }

    async function* makePkgPages(
      ...pages: Array<Array<{ policy_ids: string[] }>>
    ): AsyncIterable<Array<{ policy_ids: string[] }>> {
      for (const page of pages) {
        yield page;
      }
    }

    const MOCK_RUNTIME_MAPPINGS = { status: { type: 'keyword', script: { source: '...' } } };

    beforeEach(() => {
      getMockedSoClient();
      mockedGetAgentCountForAgentPolicies.mockReset();
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({});
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockReset();
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockResolvedValue(makeIdPages([]));
      mockedPackagePolicyService.fetchAllItems.mockReset();
      mockedPackagePolicyService.fetchAllItems.mockResolvedValue(makePkgPages([]) as any);
      mockedBuildAgentStatusRuntimeField.mockReset();
      mockedBuildAgentStatusRuntimeField.mockResolvedValue(MOCK_RUNTIME_MAPPINGS as any);
    });

    it('returns zero counts when no policies reference the output', async () => {
      const result = await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      expect(result).toEqual({ agentPolicyCount: 0, agentCount: 0 });
      expect(mockedGetAgentCountForAgentPolicies).not.toHaveBeenCalled();
    });

    it('includes monitoring_output_id in kuery for non-default output', async () => {
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockResolvedValue(
        makeIdPages(['policy-monitoring-only'])
      );
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({ 'policy-monitoring-only': 4 });

      const result = await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      const kuery = mockedAgentPolicyService.fetchAllAgentPolicyIds.mock.calls[0][1]
        ?.kuery as string;
      expect(kuery).toContain('monitoring_output_id:"output-test"');
      expect(kuery).toContain('data_output_id:"output-test"');
      expect(kuery).not.toContain('not ingest-agent-policies.data_output_id:*');
      expect(result).toEqual({ agentPolicyCount: 1, agentCount: 4 });
    });

    it('adds is_default fallback clause for default output', async () => {
      await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: true,
      } as any);

      const kuery = mockedAgentPolicyService.fetchAllAgentPolicyIds.mock.calls[0][1]
        ?.kuery as string;
      expect(kuery).toContain('not ingest-agent-policies.data_output_id:*');
    });

    it('adds is_default_monitoring fallback clause for default monitoring output', async () => {
      await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
        is_default_monitoring: true,
      } as any);

      const kuery = mockedAgentPolicyService.fetchAllAgentPolicyIds.mock.calls[0][1]
        ?.kuery as string;
      expect(kuery).toContain('not ingest-agent-policies.monitoring_output_id:*');
      expect(kuery).not.toContain('not ingest-agent-policies.data_output_id:*');
    });

    it('includes package-policy-derived policy IDs', async () => {
      mockedPackagePolicyService.fetchAllItems.mockResolvedValue(
        makePkgPages([{ policy_ids: ['policy-from-pkg'] }]) as any
      );
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({ 'policy-from-pkg': 2 });

      const result = await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      expect(mockedGetAgentCountForAgentPolicies).toHaveBeenCalledWith(
        esClient,
        expect.arrayContaining(['policy-from-pkg']),
        { runtimeMappings: MOCK_RUNTIME_MAPPINGS }
      );
      expect(result).toEqual({ agentPolicyCount: 1, agentCount: 2 });
    });

    it('deduplicates policy IDs present in both direct and package-policy results', async () => {
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockResolvedValue(
        makeIdPages(['shared-policy'])
      );
      mockedPackagePolicyService.fetchAllItems.mockResolvedValue(
        makePkgPages([{ policy_ids: ['shared-policy', 'extra-policy'] }]) as any
      );
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({
        'shared-policy': 1,
        'extra-policy': 3,
      });

      const result = await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      const calledIds = mockedGetAgentCountForAgentPolicies.mock.calls[0][1] as string[];
      expect(calledIds.filter((id) => id === 'shared-policy')).toHaveLength(1);
      expect(result).toEqual({ agentPolicyCount: 2, agentCount: 4 });
    });

    it('sums agent counts across all policies and iterates multiple pages', async () => {
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockResolvedValue(
        makeIdPages(['p1'], ['p2'])
      );
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({ p1: 10, p2: 5 });

      const result = await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      expect(result).toEqual({ agentPolicyCount: 2, agentCount: 15 });
    });

    it('passes prebuilt runtimeMappings to each chunk to exclude stale-checkin agents', async () => {
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockResolvedValue(makeIdPages(['p1']));
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({ p1: 5 });

      await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      expect(mockedBuildAgentStatusRuntimeField).toHaveBeenCalledTimes(1);
      expect(mockedGetAgentCountForAgentPolicies).toHaveBeenCalledWith(
        esClient,
        expect.any(Array),
        { runtimeMappings: MOCK_RUNTIME_MAPPINGS }
      );
    });

    it('chunks IDs into batches of 1000 to avoid ES max_buckets limit', async () => {
      const ids = Array.from({ length: 1500 }, (_, i) => `policy-${i}`);
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockResolvedValue(makeIdPages(ids));
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({});

      await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      expect(mockedGetAgentCountForAgentPolicies).toHaveBeenCalledTimes(2);
      expect(mockedGetAgentCountForAgentPolicies.mock.calls[0][1]).toHaveLength(1000);
      expect(mockedGetAgentCountForAgentPolicies.mock.calls[1][1]).toHaveLength(500);
    });
  });
});
