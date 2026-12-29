/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { SslConfig } from '@kbn/server-http-tools';
import type { Logger } from '@kbn/core/server';

import type { AxiosRequestConfig, AxiosResponse } from 'axios';
import axios from 'axios';
import apm from 'elastic-apm-node';

import { AgentlessAgentCreateFleetUnreachableError } from '../../../common/errors';
import {
  AgentlessAgentConfigError,
  AgentlessAgentCreateOverProvisionnedError,
  AgentlessAgentListNotFoundError,
} from '../../errors';
import type { AgentPolicy, NewAgentPolicy } from '../../types';
import {
  type AgentlessApiDeploymentResponse,
  AgentlessApiDeploymentResponseCode,
} from '../../../common/types';

import { appContextService } from '../app_context';
import { agentPolicyService } from '../agent_policy';
import { packagePolicyService } from '../package_policy';
import { listEnrollmentApiKeys } from '../api_keys';
import { fleetServerHostService } from '../fleet_server_host';

import { agentlessAgentService } from './agentless_agent';

jest.mock('axios');
jest.mock('elastic-apm-node', () => ({ currentTransaction: null }));

jest.mock('../fleet_server_host');
jest.mock('../api_keys');
jest.mock('../output');
jest.mock('../download_source');
jest.mock('../agent_policy_update');
jest.mock('../package_policy');
jest.mock('../app_context');
jest.mock('../audit_logging');
jest.mock('../agent_policies/full_agent_policy');
jest.mock('../agent_policies/outputs_helpers');

const mockedAppContextService = appContextService as jest.Mocked<typeof appContextService>;
mockedAppContextService.getSecuritySetup.mockImplementation(() => ({
  ...securityMock.createSetup(),
}));

const mockedListEnrollmentApiKeys = listEnrollmentApiKeys as jest.Mock<
  ReturnType<typeof listEnrollmentApiKeys>
>;
const mockedFleetServerHostService = fleetServerHostService as jest.Mocked<
  typeof fleetServerHostService
>;

function getAgentPolicyCreateMock() {
  const soClient = savedObjectsClientMock.create();
  soClient.create.mockImplementation(async (type, attributes) => {
    return {
      attributes: attributes as unknown as NewAgentPolicy,
      id: 'mocked',
      type: 'mocked',
      references: [],
    };
  });
  return soClient;
}
let mockedLogger: jest.Mocked<Logger>;

const mockAgentlessDeploymentResponse: Partial<AxiosResponse<AgentlessApiDeploymentResponse>> = {
  data: {
    code: AgentlessApiDeploymentResponseCode.Success,
    error: null,
  },
};

const AxiosError = jest.requireActual('axios').AxiosError;

jest.mock('@kbn/server-http-tools', () => ({
  ...jest.requireActual('@kbn/server-http-tools'),
  SslConfig: jest.fn().mockImplementation(({ certificate, key, certificateAuthorities }) => ({
    certificate,
    key,
    certificateAuthorities: [certificateAuthorities],
  })),
}));

describe('Agentless Agent service', () => {
  beforeEach(() => {
    axios.isAxiosError = jest.requireActual('axios').isAxiosError;
    mockedLogger = loggerMock.create();
    mockedAppContextService.getLogger.mockReturnValue(mockedLogger);
    mockedAppContextService.getExperimentalFeatures.mockReturnValue({ agentless: false } as any);
    jest.mocked(axios).mockReset();
    jest.spyOn(agentPolicyService, 'getFullAgentPolicy').mockResolvedValue({
      outputs: { default: {} as any },
    } as any);
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('should create agentless agent for ESS', async () => {
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    const soClient = getAgentPolicyCreateMock();
    // ignore unrelated unique name constraint
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
    jest
      .spyOn(appContextService, 'getKibanaVersion')
      .mockReturnValue('mocked-kibana-version-infinite');
    mockedFleetServerHostService.get.mockResolvedValue({
      id: 'mocked-fleet-server-id',
      host: 'http://fleetserver:8220',
      active: true,
      is_default: true,
      host_urls: ['http://fleetserver:8220'],
    } as any);
    mockedListEnrollmentApiKeys.mockResolvedValue({
      items: [
        {
          id: 'mocked-fleet-enrollment-token-id',
          policy_id: 'mocked-fleet-enrollment-policy-id',
          api_key: 'mocked-fleet-enrollment-api-key',
        },
      ],
    } as any);

    const createAgentlessAgentReturnValue = await agentlessAgentService.createAgentlessAgent(
      esClient,
      soClient,
      {
        id: 'mocked-agentless-agent-policy-id',
        name: 'agentless agent policy',
        namespace: 'default',
        fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
        data_output_id: 'mock-fleet-default-output',
        supports_agentless: true,
        global_data_tags: [
          {
            name: 'organization',
            value: 'elastic',
          },
          {
            name: 'division',
            value: 'cloud',
          },
          {
            name: 'team',
            value: 'fleet',
          },
        ],
      } as AgentPolicy
    );

    expect(axios).toHaveBeenCalledTimes(1);
    expect(createAgentlessAgentReturnValue).toEqual(mockAgentlessDeploymentResponse);
    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fleet_token: 'mocked-fleet-enrollment-api-key',
          fleet_url: 'http://fleetserver:8220',
          policy_id: 'mocked-agentless-agent-policy-id',
          stack_version: 'mocked-kibana-version-infinite',
          is_elastic_staff_owned: false,
          labels: {
            owner: {
              org: 'elastic',
              division: 'cloud',
              team: 'fleet',
            },
          },
          secrets: {
            fleet_app_token: 'fleet-app-token',
            elasticsearch_app_token: 'es-app-token',
          },
          policy_details: {
            output_name: 'default',
          },
        }),
        headers: expect.anything(),
        httpsAgent: expect.anything(),
        method: 'POST',
        url: 'http://api.agentless.com/api/v1/ess/deployments',
      })
    );
  });

  describe('policy_details.package', () => {
    const setup = () => {
      jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: { url: 'http://api.agentless.com', tls: { certificate: 'c', key: 'k', ca: 'ca' } },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockResolvedValue({
        id: 'id',
        host: 'http://fleetserver:8220',
        active: true,
        is_default: true,
        host_urls: ['http://fleetserver:8220'],
      } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [{ id: 't', policy_id: 'p', api_key: 'k' }],
      } as any);
    };
    const create = () =>
      agentlessAgentService.createAgentlessAgent(
        elasticsearchServiceMock.createClusterClient().asInternalUser,
        getAgentPolicyCreateMock(),
        {
          id: 'otel-policy',
          name: 'otel',
          namespace: 'default',
          fleet_server_host_id: 'h',
          data_output_id: 'o',
          supports_agentless: true,
        } as AgentPolicy
      );

    const otelPackagePolicies = (version: string) =>
      [
        { package: { name: 'system', version: '2.0.0' }, inputs: [] },
        {
          package: { name: 'aws_cloudwatch_input_otel', version },
          inputs: [
            { type: 'otelcol', enabled: false, policy_template: 'disabled_template' },
            { type: 'otelcol', enabled: true, policy_template: 'cloudwatch' },
          ],
        },
      ] as any;

    it('sends the non-system integration package so OTel policies can be labelled', async () => {
      setup();
      jest
        .mocked(packagePolicyService.findAllForAgentPolicy)
        .mockResolvedValue(otelPackagePolicies('0.8.0'));

      await create();

      expect(axios).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            policy_details: {
              output_name: 'default',
              package: {
                name: 'aws_cloudwatch_input_otel',
                version: '0.8.0',
                policy_template: 'cloudwatch',
                release: 'beta',
              },
            },
          }),
        })
      );
    });

    it.each([
      ['1.2.0', 'ga'],
      ['1.0.0-beta.1', 'beta'],
    ])('derives the release of version %s as %s', async (version, release) => {
      setup();
      jest
        .mocked(packagePolicyService.findAllForAgentPolicy)
        .mockResolvedValue(otelPackagePolicies(version));

      await create();

      expect(axios).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            policy_details: {
              output_name: 'default',
              package: {
                name: 'aws_cloudwatch_input_otel',
                version,
                policy_template: 'cloudwatch',
                release,
              },
            },
          }),
        })
      );
    });

    it('still sends name and version when the version is not valid semver', async () => {
      setup();
      jest
        .mocked(packagePolicyService.findAllForAgentPolicy)
        .mockResolvedValue(otelPackagePolicies('not-a-version'));

      await create();

      expect(axios).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            policy_details: {
              output_name: 'default',
              package: {
                name: 'aws_cloudwatch_input_otel',
                version: 'not-a-version',
                policy_template: 'cloudwatch',
              },
            },
          }),
        })
      );
    });

    it('omits policy_template when the policy has no enabled input', async () => {
      setup();
      jest
        .mocked(packagePolicyService.findAllForAgentPolicy)
        .mockResolvedValue([
          { package: { name: 'aws_cloudwatch_input_otel', version: '0.8.0' }, inputs: [] },
        ] as any);

      await create();

      expect(axios).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            policy_details: {
              output_name: 'default',
              package: { name: 'aws_cloudwatch_input_otel', version: '0.8.0', release: 'beta' },
            },
          }),
        })
      );
    });

    it('does not fail the deployment when the package cannot be resolved', async () => {
      setup();
      jest.mocked(packagePolicyService.findAllForAgentPolicy).mockRejectedValue(new Error('boom'));

      await create();

      expect(axios).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ policy_details: { output_name: 'default' } }),
        })
      );
    });
  });

  it('should include is_elastic_staff_owned when cloud reports elastic staff owned deployment', async () => {
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    const soClient = getAgentPolicyCreateMock();
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest
      .spyOn(appContextService, 'getCloud')
      .mockReturnValue({ isCloudEnabled: true, isElasticStaffOwned: true } as any);
    jest
      .spyOn(appContextService, 'getKibanaVersion')
      .mockReturnValue('mocked-kibana-version-infinite');
    mockedFleetServerHostService.get.mockResolvedValue({
      id: 'mocked-fleet-server-id',
      host: 'http://fleetserver:8220',
      active: true,
      is_default: true,
      host_urls: ['http://fleetserver:8220'],
    } as any);
    mockedListEnrollmentApiKeys.mockResolvedValue({
      items: [
        {
          id: 'mocked-fleet-enrollment-token-id',
          policy_id: 'mocked-fleet-enrollment-policy-id',
          api_key: 'mocked-fleet-enrollment-api-key',
        },
      ],
    } as any);

    await agentlessAgentService.createAgentlessAgent(esClient, soClient, {
      id: 'mocked-agentless-agent-policy-id',
      name: 'agentless agent policy',
      namespace: 'default',
      fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
      data_output_id: 'mock-fleet-default-output',
      supports_agentless: true,
    } as AgentPolicy);

    expect(axios).toHaveBeenCalledTimes(1);
    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          policy_id: 'mocked-agentless-agent-policy-id',
          is_elastic_staff_owned: true,
          stack_version: 'mocked-kibana-version-infinite',
        }),
        method: 'POST',
        url: 'http://api.agentless.com/api/v1/ess/deployments',
      })
    );
  });

  it('should include deployment_id and elasticsearch_cluster_id for ECH', async () => {
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    const soClient = getAgentPolicyCreateMock();
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({
      isCloudEnabled: true,
      deploymentId: 'mocked-deployment-id',
      elasticsearchClusterId: 'mocked-es-cluster-id',
    } as any);
    jest
      .spyOn(appContextService, 'getKibanaVersion')
      .mockReturnValue('mocked-kibana-version-infinite');
    mockedFleetServerHostService.get.mockResolvedValue({
      id: 'mocked-fleet-server-id',
      host: 'http://fleetserver:8220',
      active: true,
      is_default: true,
      host_urls: ['http://fleetserver:8220'],
    } as any);
    mockedListEnrollmentApiKeys.mockResolvedValue({
      items: [
        {
          id: 'mocked-fleet-enrollment-token-id',
          policy_id: 'mocked-fleet-enrollment-policy-id',
          api_key: 'mocked-fleet-enrollment-api-key',
        },
      ],
    } as any);

    await agentlessAgentService.createAgentlessAgent(esClient, soClient, {
      id: 'mocked-agentless-agent-policy-id',
      name: 'agentless agent policy',
      namespace: 'default',
      fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
      data_output_id: 'mock-fleet-default-output',
      supports_agentless: true,
    } as AgentPolicy);

    expect(axios).toHaveBeenCalledTimes(1);
    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          policy_id: 'mocked-agentless-agent-policy-id',
          stack_version: 'mocked-kibana-version-infinite',
          deployment_id: 'mocked-deployment-id',
          elasticsearch_cluster_id: 'mocked-es-cluster-id',
        }),
        method: 'POST',
        url: 'http://api.agentless.com/api/v1/ess/deployments',
      })
    );
  });

  it('should not include deployment_id and elasticsearch_cluster_id for serverless', async () => {
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    const soClient = getAgentPolicyCreateMock();
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({
      isCloudEnabled: true,
      isServerlessEnabled: true,
      deploymentId: 'mocked-deployment-id',
      elasticsearchClusterId: 'mocked-es-cluster-id',
    } as any);
    jest
      .spyOn(appContextService, 'getKibanaVersion')
      .mockReturnValue('mocked-kibana-version-infinite');
    mockedFleetServerHostService.get.mockResolvedValue({
      id: 'mocked-fleet-server-id',
      host: 'http://fleetserver:8220',
      active: true,
      is_default: true,
      host_urls: ['http://fleetserver:8220'],
    } as any);
    mockedListEnrollmentApiKeys.mockResolvedValue({
      items: [
        {
          id: 'mocked-fleet-enrollment-token-id',
          policy_id: 'mocked-fleet-enrollment-policy-id',
          api_key: 'mocked-fleet-enrollment-api-key',
        },
      ],
    } as any);

    await agentlessAgentService.createAgentlessAgent(esClient, soClient, {
      id: 'mocked-agentless-agent-policy-id',
      name: 'agentless agent policy',
      namespace: 'default',
      fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
      data_output_id: 'mock-fleet-default-output',
      supports_agentless: true,
    } as AgentPolicy);

    expect(axios).toHaveBeenCalledTimes(1);
    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ deployment_id: expect.anything() }),
      })
    );
    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ elasticsearch_cluster_id: expect.anything() }),
      })
    );
  });

  it('should create agentless agent for serverless', async () => {
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    const soClient = getAgentPolicyCreateMock();
    // ignore unrelated unique name constraint
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest
      .spyOn(appContextService, 'getCloud')
      .mockReturnValue({ isCloudEnabled: true, isServerlessEnabled: true } as any);
    jest
      .spyOn(appContextService, 'getKibanaVersion')
      .mockReturnValue('mocked-kibana-version-infinite');
    mockedFleetServerHostService.get.mockResolvedValue({
      id: 'mocked-fleet-server-id',
      host: 'http://fleetserver:8220',
      active: true,
      is_default: true,
      host_urls: ['http://fleetserver:8220'],
    } as any);
    mockedListEnrollmentApiKeys.mockResolvedValue({
      items: [
        {
          id: 'mocked-fleet-enrollment-token-id',
          policy_id: 'mocked-fleet-enrollment-policy-id',
          api_key: 'mocked-fleet-enrollment-api-key',
        },
      ],
    } as any);

    const createAgentlessAgentReturnValue = await agentlessAgentService.createAgentlessAgent(
      esClient,
      soClient,
      {
        id: 'mocked-agentless-agent-policy-id',
        name: 'agentless agent policy',
        namespace: 'default',
        fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
        data_output_id: 'mock-fleet-default-output',
        supports_agentless: true,
        global_data_tags: [
          {
            name: 'organization',
            value: 'elastic',
          },
          {
            name: 'division',
            value: 'cloud',
          },
          {
            name: 'team',
            value: 'fleet',
          },
        ],
      } as AgentPolicy
    );

    expect(axios).toHaveBeenCalledTimes(1);
    expect(createAgentlessAgentReturnValue).toEqual(mockAgentlessDeploymentResponse);
    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fleet_token: 'mocked-fleet-enrollment-api-key',
          fleet_url: 'http://fleetserver:8220',
          policy_id: 'mocked-agentless-agent-policy-id',
          labels: {
            owner: {
              org: 'elastic',
              division: 'cloud',
              team: 'fleet',
            },
          },
          secrets: {
            fleet_app_token: 'fleet-app-token',
            elasticsearch_app_token: 'es-app-token',
          },
          policy_details: {
            output_name: 'default',
          },
        }),
        headers: expect.anything(),
        httpsAgent: expect.anything(),
        method: 'POST',
        url: 'http://api.agentless.com/api/v1/serverless/deployments',
      })
    );
  });

  it('should retry creating agentless agent on 500 error', async () => {
    const axiosError = new AxiosError('Test Error');
    axiosError.response = {
      status: 500,
    } as any;

    jest.mocked(axios).mockRejectedValueOnce(axiosError);
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    const soClient = getAgentPolicyCreateMock();
    // ignore unrelated unique name constraint
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest
      .spyOn(appContextService, 'getCloud')
      .mockReturnValue({ isCloudEnabled: true, isServerlessEnabled: true } as any);
    jest
      .spyOn(appContextService, 'getKibanaVersion')
      .mockReturnValue('mocked-kibana-version-infinite');
    mockedFleetServerHostService.get.mockResolvedValue({
      id: 'mocked-fleet-server-id',
      host: 'http://fleetserver:8220',
      active: true,
      is_default: true,
      host_urls: ['http://fleetserver:8220'],
    } as any);
    mockedListEnrollmentApiKeys.mockResolvedValue({
      items: [
        {
          id: 'mocked-fleet-enrollment-token-id',
          policy_id: 'mocked-fleet-enrollment-policy-id',
          api_key: 'mocked-fleet-enrollment-api-key',
        },
      ],
    } as any);

    const createAgentlessAgentReturnValue = await agentlessAgentService.createAgentlessAgent(
      esClient,
      soClient,
      {
        id: 'mocked-agentless-agent-policy-id',
        name: 'agentless agent policy',
        namespace: 'default',
        fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
        data_output_id: 'mock-fleet-default-output',
        supports_agentless: true,
        global_data_tags: [
          {
            name: 'organization',
            value: 'elastic',
          },
          {
            name: 'division',
            value: 'cloud',
          },
          {
            name: 'team',
            value: 'fleet',
          },
        ],
      } as AgentPolicy
    );

    expect(axios).toHaveBeenCalledTimes(2);
    expect(createAgentlessAgentReturnValue).toEqual(mockAgentlessDeploymentResponse);
    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fleet_token: 'mocked-fleet-enrollment-api-key',
          fleet_url: 'http://fleetserver:8220',
          policy_id: 'mocked-agentless-agent-policy-id',
          labels: {
            owner: {
              org: 'elastic',
              division: 'cloud',
              team: 'fleet',
            },
          },
          secrets: {
            fleet_app_token: 'fleet-app-token',
            elasticsearch_app_token: 'es-app-token',
          },
          policy_details: {
            output_name: 'default',
          },
        }),
        headers: expect.anything(),
        httpsAgent: expect.anything(),
        method: 'POST',
        url: 'http://api.agentless.com/api/v1/serverless/deployments',
      })
    );
  });

  it('should create agentless agent with resources', async () => {
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    const soClient = getAgentPolicyCreateMock();
    // ignore unrelated unique name constraint
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest
      .spyOn(appContextService, 'getCloud')
      .mockReturnValue({ isCloudEnabled: true, isServerlessEnabled: true } as any);
    jest
      .spyOn(appContextService, 'getKibanaVersion')
      .mockReturnValue('mocked-kibana-version-infinite');
    mockedFleetServerHostService.get.mockResolvedValue({
      id: 'mocked-fleet-server-id',
      host: 'http://fleetserver:8220',
      active: true,
      is_default: true,
      host_urls: ['http://fleetserver:8220'],
    } as any);
    mockedListEnrollmentApiKeys.mockResolvedValue({
      items: [
        {
          id: 'mocked-fleet-enrollment-token-id',
          policy_id: 'mocked-fleet-enrollment-policy-id',
          api_key: 'mocked-fleet-enrollment-api-key',
        },
      ],
    } as any);

    const createAgentlessAgentReturnValue = await agentlessAgentService.createAgentlessAgent(
      esClient,
      soClient,
      {
        id: 'mocked-agentless-agent-policy-id',
        name: 'agentless agent policy',
        namespace: 'default',
        fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
        data_output_id: 'mock-fleet-default-output',
        supports_agentless: true,
        agentless: {
          resources: {
            requests: {
              memory: '1Gi',
              cpu: '500m',
            },
          },
        },
        global_data_tags: [
          {
            name: 'organization',
            value: 'elastic',
          },
          {
            name: 'division',
            value: 'cloud',
          },
          {
            name: 'team',
            value: 'fleet',
          },
        ],
      } as AgentPolicy
    );

    expect(axios).toHaveBeenCalledTimes(1);
    expect(createAgentlessAgentReturnValue).toEqual(mockAgentlessDeploymentResponse);
    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fleet_token: 'mocked-fleet-enrollment-api-key',
          fleet_url: 'http://fleetserver:8220',
          policy_id: 'mocked-agentless-agent-policy-id',
          resources: {
            requests: {
              memory: '1Gi',
              cpu: '500m',
            },
          },
          labels: {
            owner: {
              org: 'elastic',
              division: 'cloud',
              team: 'fleet',
            },
          },
          secrets: {
            fleet_app_token: 'fleet-app-token',
            elasticsearch_app_token: 'es-app-token',
          },
          policy_details: {
            output_name: 'default',
          },
        }),
        headers: expect.anything(),
        httpsAgent: expect.anything(),
        method: 'POST',
        url: 'http://api.agentless.com/api/v1/serverless/deployments',
      })
    );
  });

  it('should create agentless agent with cloud_connectors', async () => {
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    const soClient = getAgentPolicyCreateMock();
    // ignore unrelated unique name constraint
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest
      .spyOn(appContextService, 'getCloud')
      .mockReturnValue({ isCloudEnabled: true, isServerlessEnabled: true } as any);
    jest
      .spyOn(appContextService, 'getKibanaVersion')
      .mockReturnValue('mocked-kibana-version-infinite');
    mockedFleetServerHostService.get.mockResolvedValue({
      id: 'mocked-fleet-server-id',
      host: 'http://fleetserver:8220',
      active: true,
      is_default: true,
      host_urls: ['http://fleetserver:8220'],
    } as any);
    mockedListEnrollmentApiKeys.mockResolvedValue({
      items: [
        {
          id: 'mocked-fleet-enrollment-token-id',
          policy_id: 'mocked-fleet-enrollment-policy-id',
          api_key: 'mocked-fleet-enrollment-api-key',
        },
      ],
    } as any);

    const createAgentlessAgentReturnValue = await agentlessAgentService.createAgentlessAgent(
      esClient,
      soClient,
      {
        id: 'mocked-agentless-agent-policy-id',
        name: 'agentless agent policy',
        namespace: 'default',
        fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
        data_output_id: 'mock-fleet-default-output',
        supports_agentless: true,
        agentless: {
          resources: {
            requests: {
              memory: '1Gi',
              cpu: '500m',
            },
          },
          cloud_connectors: {
            target_csp: 'aws',
            enabled: true,
          },
        },
        global_data_tags: [
          {
            name: 'organization',
            value: 'elastic',
          },
          {
            name: 'division',
            value: 'cloud',
          },
          {
            name: 'team',
            value: 'fleet',
          },
        ],
      } as AgentPolicy
    );

    expect(axios).toHaveBeenCalledTimes(1);
    expect(createAgentlessAgentReturnValue).toEqual(mockAgentlessDeploymentResponse);
    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fleet_token: 'mocked-fleet-enrollment-api-key',
          fleet_url: 'http://fleetserver:8220',
          policy_id: 'mocked-agentless-agent-policy-id',
          resources: {
            requests: {
              memory: '1Gi',
              cpu: '500m',
            },
          },
          cloud_connectors: {
            target_csp: 'aws',
            enabled: true,
          },
          labels: {
            owner: {
              org: 'elastic',
              division: 'cloud',
              team: 'fleet',
            },
          },
          secrets: {
            fleet_app_token: 'fleet-app-token',
            elasticsearch_app_token: 'es-app-token',
          },
          policy_details: {
            output_name: 'default',
          },
        }),
        headers: expect.anything(),
        httpsAgent: expect.anything(),
        method: 'POST',
        url: 'http://api.agentless.com/api/v1/serverless/deployments',
      })
    );
  });

  it('should create agentless agent when no labels are given', async () => {
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    const soClient = getAgentPolicyCreateMock();
    // ignore unrelated unique name constraint
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
    jest
      .spyOn(appContextService, 'getKibanaVersion')
      .mockReturnValue('mocked-kibana-version-infinite');
    mockedFleetServerHostService.get.mockResolvedValue({
      id: 'mocked-fleet-server-id',
      host: 'http://fleetserver:8220',
      active: true,
      is_default: true,
      host_urls: ['http://fleetserver:8220'],
    } as any);
    mockedListEnrollmentApiKeys.mockResolvedValue({
      items: [
        {
          id: 'mocked-fleet-enrollment-token-id',
          policy_id: 'mocked-fleet-enrollment-policy-id',
          api_key: 'mocked-fleet-enrollment-api-key',
        },
      ],
    } as any);

    const createAgentlessAgentReturnValue = await agentlessAgentService.createAgentlessAgent(
      esClient,
      soClient,
      {
        id: 'mocked-agentless-agent-policy-id',
        name: 'agentless agent policy',
        namespace: 'default',
        fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
        data_output_id: 'mock-fleet-default-output',
        supports_agentless: true,
      } as AgentPolicy
    );

    expect(axios).toHaveBeenCalledTimes(1);
    expect(createAgentlessAgentReturnValue).toEqual(mockAgentlessDeploymentResponse);
    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fleet_token: 'mocked-fleet-enrollment-api-key',
          fleet_url: 'http://fleetserver:8220',
          policy_id: 'mocked-agentless-agent-policy-id',
          stack_version: 'mocked-kibana-version-infinite',
        }),
        headers: expect.anything(),
        httpsAgent: expect.anything(),
        method: 'POST',
        url: 'http://api.agentless.com/api/v1/ess/deployments',
      })
    );
  });

  it('should delete agentless agent for ESS', async () => {
    const returnValue = {
      id: 'mocked',
    };

    jest.mocked(axios).mockResolvedValueOnce(returnValue);
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);

    const deleteAgentlessAgentReturnValue = await agentlessAgentService.deleteAgentlessAgent(
      'mocked-agentless-agent-policy-id'
    );

    expect(axios).toHaveBeenCalledTimes(1);
    expect(deleteAgentlessAgentReturnValue).toEqual(returnValue);
    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.anything(),
        httpsAgent: expect.anything(),
        method: 'DELETE',
        url: 'http://api.agentless.com/api/v1/ess/deployments/mocked-agentless-agent-policy-id',
      })
    );
  });

  it('should upgraded agentless agent for ESS', async () => {
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest.spyOn(appContextService, 'getKibanaVersion').mockReturnValue('8.18.0');
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);

    await agentlessAgentService.upgradeAgentlessDeployment('mocked-agentless-agent-policy-id');

    expect(axios).toHaveBeenCalledTimes(1);

    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.anything(),
        httpsAgent: expect.anything(),
        method: 'PUT',
        data: {
          stack_version: '8.18.0',
        },
        url: 'http://api.agentless.com/api/v1/ess/deployments/mocked-agentless-agent-policy-id',
      })
    );
  });

  it('should include deployment_id and elasticsearch_cluster_id when upgrading agentless agent for ESS', async () => {
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest.spyOn(appContextService, 'getKibanaVersion').mockReturnValue('8.18.0');
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({
      isCloudEnabled: true,
      deploymentId: 'mocked-deployment-id',
      elasticsearchClusterId: 'mocked-es-cluster-id',
    } as any);

    await agentlessAgentService.upgradeAgentlessDeployment('mocked-agentless-agent-policy-id');

    expect(axios).toHaveBeenCalledTimes(1);

    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.anything(),
        httpsAgent: expect.anything(),
        method: 'PUT',
        data: {
          stack_version: '8.18.0',
          deployment_id: 'mocked-deployment-id',
          elasticsearch_cluster_id: 'mocked-es-cluster-id',
        },
        url: 'http://api.agentless.com/api/v1/ess/deployments/mocked-agentless-agent-policy-id',
      })
    );
  });

  it('should delete agentless agent for serverless', async () => {
    const returnValue = {
      id: 'mocked',
    };

    jest.mocked(axios).mockResolvedValueOnce(returnValue);
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest
      .spyOn(appContextService, 'getCloud')
      .mockReturnValue({ isCloudEnabled: true, isServerlessEnabled: true } as any);

    const deleteAgentlessAgentReturnValue = await agentlessAgentService.deleteAgentlessAgent(
      'mocked-agentless-agent-policy-id'
    );

    expect(axios).toHaveBeenCalledTimes(1);
    expect(deleteAgentlessAgentReturnValue).toEqual(returnValue);
    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.anything(),
        httpsAgent: expect.anything(),
        method: 'DELETE',
        url: 'http://api.agentless.com/api/v1/serverless/deployments/mocked-agentless-agent-policy-id',
      })
    );
  });

  it('should redact sensitive information from debug logs', async () => {
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    const soClient = getAgentPolicyCreateMock();
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
    jest
      .spyOn(appContextService, 'getKibanaVersion')
      .mockReturnValue('mocked-kibana-version-infinite');

    mockedFleetServerHostService.get.mockResolvedValue({
      id: 'mocked-fleet-server-id',
      host: 'http://fleetserver:8220',
      active: true,
      is_default: true,
      host_urls: ['http://fleetserver:8220'],
    } as any);

    mockedListEnrollmentApiKeys.mockResolvedValue({
      items: [
        {
          id: 'mocked-fleet-enrollment-token-id',
          policy_id: 'mocked-fleet-enrollment-policy-id',
          api_key: 'mocked-fleet-enrollment-api-key',
        },
      ],
    } as any);

    await agentlessAgentService.createAgentlessAgent(esClient, soClient, {
      id: 'mocked-agentless-agent-policy-id',
      name: 'agentless agent policy',
      namespace: 'default',
      fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
      data_output_id: 'mock-fleet-default-output',
      supports_agentless: true,
    } as AgentPolicy);

    // Assert that sensitive information is redacted
    expect(mockedLogger.debug).toHaveBeenCalledWith(
      expect.stringContaining('fleet_token: [REDACTED]')
    );
    expect(mockedLogger.debug).toHaveBeenCalledWith(expect.stringContaining('cert: [REDACTED]'));
    expect(mockedLogger.debug).toHaveBeenCalledWith(expect.stringContaining('key: [REDACTED]'));
    expect(mockedLogger.debug).toHaveBeenCalledWith(expect.stringContaining('ca: [REDACTED]'));
  });

  it('should log "undefined" on debug logs when tls configuration is missing', async () => {
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    const soClient = getAgentPolicyCreateMock();
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
        },
      },
    } as any);
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
    jest
      .spyOn(appContextService, 'getKibanaVersion')
      .mockReturnValue('mocked-kibana-version-infinite');

    mockedFleetServerHostService.get.mockResolvedValue({
      id: 'mocked-fleet-server-id',
      host: 'http://fleetserver:8220',
      active: true,
      is_default: true,
      host_urls: ['http://fleetserver:8220'],
    } as any);

    mockedListEnrollmentApiKeys.mockResolvedValue({
      items: [
        {
          id: 'mocked-fleet-enrollment-token-id',
          policy_id: 'mocked-fleet-enrollment-policy-id',
          api_key: 'mocked-fleet-enrollment-api-key',
        },
      ],
    } as any);

    await expect(
      agentlessAgentService.createAgentlessAgent(esClient, soClient, {
        id: 'mocked-agentless-agent-policy-id',
        name: 'agentless agent policy',
        namespace: 'default',
        fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
        data_output_id: 'mock-fleet-default-output',
        supports_agentless: true,
      } as AgentPolicy)
    ).rejects.toThrow();

    // Assert that tls configuration is missing
    expect(mockedLogger.debug).toHaveBeenCalledWith(expect.stringContaining('cert: undefined'));
    expect(mockedLogger.debug).toHaveBeenCalledWith(expect.stringContaining('key: undefined'));
    expect(mockedLogger.debug).toHaveBeenCalledWith(expect.stringContaining('ca: undefined'));
  });

  it('should redact sensitive information from error logs', async () => {
    const soClient = getAgentPolicyCreateMock();
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);

    mockedFleetServerHostService.get.mockResolvedValue({
      id: 'mocked-fleet-server-id',
      host: 'http://fleetserver:8220',
      active: true,
      is_default: true,
      host_urls: ['http://fleetserver:8220'],
    } as any);

    mockedListEnrollmentApiKeys.mockResolvedValue({
      items: [
        {
          id: 'mocked-fleet-enrollment-token-id',
          policy_id: 'mocked-fleet-enrollment-policy-id',
          api_key: 'mocked-fleet-enrollment-api-key',
        },
      ],
    } as any);
    // Force axios to throw an AxiosError to simulate an error response
    const axiosError = new AxiosError('Test Error');
    jest.mocked(axios).mockRejectedValueOnce(axiosError);

    await expect(
      agentlessAgentService.createAgentlessAgent(esClient, soClient, {
        id: 'mocked-agentless-agent-policy-id',
        name: 'agentless agent policy',
        namespace: 'default',
        fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
        data_output_id: 'mock-fleet-default-output',
        supports_agentless: true,
      } as AgentPolicy)
    ).rejects.toThrow();

    // Assert that sensitive information is redacted
    expect(mockedLogger.error).toHaveBeenCalledWith(
      expect.stringContaining(`\"fleet_token\":\"[REDACTED]\"`),
      expect.any(Object)
    );
  });

  it(`should have x-elastic-internal-origin in the headers when the request is internal`, async () => {
    jest.mocked(axios).mockResolvedValueOnce(mockAgentlessDeploymentResponse);
    const soClient = getAgentPolicyCreateMock();
    // ignore unrelated unique name constraint
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: {
        enabled: true,
        api: {
          url: 'http://api.agentless.com',
          tls: {
            certificate: '/path/to/cert',
            key: '/path/to/key',
            ca: '/path/to/ca',
          },
        },
        deploymentSecrets: {
          fleetAppToken: 'fleet-app-token',
          elasticsearchAppToken: 'es-app-token',
        },
      },
    } as any);
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
    jest
      .spyOn(appContextService, 'getKibanaVersion')
      .mockReturnValue('mocked-kibana-version-infinite');
    mockedFleetServerHostService.get.mockResolvedValue({
      id: 'mocked-fleet-server-id',
      host: 'http://fleetserver:8220',
      active: true,
      is_default: true,
      host_urls: ['http://fleetserver:8220'],
    } as any);
    mockedListEnrollmentApiKeys.mockResolvedValue({
      items: [
        {
          id: 'mocked-fleet-enrollment-token-id',
          policy_id: 'mocked-fleet-enrollment-policy-id',
          api_key: 'mocked-fleet-enrollment-api-key',
        },
      ],
    } as any);

    await agentlessAgentService.createAgentlessAgent(esClient, soClient, {
      id: 'mocked-agentless-agent-policy-id',
      name: 'agentless agent policy',
      namespace: 'default',
      fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
      data_output_id: 'mock-fleet-default-output',
      supports_agentless: true,
    } as AgentPolicy);

    expect(axios).toHaveBeenCalledTimes(1);
    expect(axios).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({
          'x-elastic-internal-origin': 'Kibana',
        }),
      })
    );
  });

  describe('error handling', () => {
    it('should throw AgentlessAgentConfigError if agentless policy does not support_agentless', async () => {
      const soClient = getAgentPolicyCreateMock();
      // ignore unrelated unique name constraint
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com/api/v1/ess',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: false,
        } as AgentPolicy)
      ).rejects.toThrow(
        new AgentlessAgentConfigError(
          'Agentless agent policy does not have supports_agentless enabled'
        )
      );
    });

    it('should throw AgentlessAgentConfigError if cloud and serverless is not enabled', async () => {
      const soClient = getAgentPolicyCreateMock();
      // ignore unrelated unique name constraint
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest
        .spyOn(appContextService, 'getCloud')
        .mockReturnValue({ isCloudEnabled: false, isServerlessEnabled: false } as any);
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com/api/v1/ess',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow(
        new AgentlessAgentConfigError(
          'Agentless agents are only supported in cloud deployment and serverless projects'
        )
      );
    });

    it('should throw AgentlessAgentConfigError if agentless configuration is not found', async () => {
      const soClient = getAgentPolicyCreateMock();
      // ignore unrelated unique name constraint
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({} as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow(
        new AgentlessAgentConfigError('missing Agentless API configuration in Kibana')
      );
    });

    it('should throw AgentlessAgentConfigError if fleet hosts are not found', async () => {
      const soClient = getAgentPolicyCreateMock();
      // ignore unrelated unique name constraint
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com/api/v1/ess',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockRejectedValue(new Error('NOT FOUND'));
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [
          {
            id: 'mocked',
            policy_id: 'mocked',
            api_key: 'mocked',
          },
        ],
      } as any);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-invalid-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow(new AgentlessAgentConfigError('missing default Fleet server host'));
    });

    it('should throw AgentlessAgentConfigError if enrollment tokens are not found', async () => {
      const soClient = getAgentPolicyCreateMock();
      // ignore unrelated unique name constraint
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com/api/v1/ess',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockResolvedValue({
        id: 'mocked',
        host: 'http://fleetserver:8220',
        active: true,
        is_default: true,
      } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [],
      } as any);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow(new AgentlessAgentConfigError('missing Fleet enrollment token'));
    });

    it('should throw AgentlessAgentConfigError if agent policy is missing fleet_server_host_id', async () => {
      const soClient = getAgentPolicyCreateMock();
      // ignore unrelated unique name constraint
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com/api/v1/ess',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [
          {
            id: 'mocked',
            policy_id: 'mocked',
            api_key: 'mocked',
          },
        ],
      } as any);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked',
          name: 'agentless agent policy',
          namespace: 'default',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow(new AgentlessAgentConfigError('missing fleet_server_host_id'));
    });

    it('should throw an error and log and error when the Agentless API returns a status not handled and not in the 2xx series', async () => {
      const soClient = getAgentPolicyCreateMock();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
              ca: '/path/to/ca',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockResolvedValue({
        id: 'mocked-fleet-server-id',
        host: 'http://fleetserver:8220',
        active: true,
        is_default: true,
        host_urls: ['http://fleetserver:8220'],
      } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [
          {
            id: 'mocked-fleet-enrollment-token-id',
            policy_id: 'mocked-policy-id',
            api_key: 'mocked-api-key',
          },
        ],
      } as any);
      // Force axios to throw an AxiosError to simulate an error response
      const axiosError = new AxiosError('Test Error');
      axiosError.response = {
        status: 999,
        data: {
          message: 'This is a fake error status that is never to be handled handled',
        },
      } as AxiosResponse;
      jest.mocked(axios).mockRejectedValueOnce(axiosError);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked-agentless-agent-policy-id',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow();

      // Assert that the error is logged
      expect(mockedLogger.error).toHaveBeenCalledTimes(1);
    });

    it('should throw an error and log and error when the Agentless API returns status 500', async () => {
      const soClient = getAgentPolicyCreateMock();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
              ca: '/path/to/ca',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockResolvedValue({
        id: 'mocked-fleet-server-id',
        host: 'http://fleetserver:8220',
        active: true,
        is_default: true,
        host_urls: ['http://fleetserver:8220'],
      } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [
          {
            id: 'mocked-fleet-enrollment-token-id',
            policy_id: 'mocked-policy-id',
            api_key: 'mocked-api-key',
          },
        ],
      } as any);
      // Force axios to throw an AxiosError to simulate an error response
      const axiosError = new AxiosError('Test Error');
      axiosError.response = {
        status: 500,
        data: {
          message: 'Internal Server Error',
        },
      } as AxiosResponse;

      jest.mocked(axios).mockRejectedValueOnce(axiosError);
      jest.mocked(axios).mockRejectedValueOnce(axiosError);
      jest.mocked(axios).mockRejectedValueOnce(axiosError);
      jest.mocked(axios).mockRejectedValueOnce(axiosError);
      jest.mocked(axios).mockRejectedValueOnce(axiosError);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked-agentless-agent-policy-id',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow();

      // Assert that the error is logged
      expect(mockedLogger.error).toHaveBeenCalledTimes(1);
      expect(mockedLogger.error).toHaveBeenCalledWith(
        expect.stringMatching(
          /\[Agentless API\] Creating the agentless agent failed with a status 500/
        ),
        {
          trace: expect.anything(),
          http: {
            request: {
              id: undefined,
            },
            response: {
              status_code: 500,
            },
          },
        }
      );
    });

    it('should throw an error and log and error when the Agentless API returns status 429', async () => {
      const soClient = getAgentPolicyCreateMock();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
              ca: '/path/to/ca',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockResolvedValue({
        id: 'mocked-fleet-server-id',
        host: 'http://fleetserver:8220',
        active: true,
        is_default: true,
        host_urls: ['http://fleetserver:8220'],
      } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [
          {
            id: 'mocked-fleet-enrollment-token-id',
            policy_id: 'mocked-policy-id',
            api_key: 'mocked-api-key',
          },
        ],
      } as any);
      // Force axios to throw an AxiosError to simulate an error response
      const axiosError = new AxiosError('Test Error');
      axiosError.response = {
        status: 429,
        data: {
          message: 'Limit exceeded',
        },
      } as AxiosResponse;

      jest.mocked(axios).mockRejectedValueOnce(axiosError);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked-agentless-agent-policy-id',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow();

      // Assert that the error is logged
      expect(mockedLogger.error).toHaveBeenCalledTimes(1);
    });

    it('should throw an error and log and error when the Agentless API returns status 408', async () => {
      const soClient = getAgentPolicyCreateMock();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
              ca: '/path/to/ca',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockResolvedValue({
        id: 'mocked-fleet-server-id',
        host: 'http://fleetserver:8220',
        active: true,
        is_default: true,
        host_urls: ['http://fleetserver:8220'],
      } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [
          {
            id: 'mocked-fleet-enrollment-token-id',
            policy_id: 'mocked-policy-id',
            api_key: 'mocked-api-key',
          },
        ],
      } as any);
      // Force axios to throw an AxiosError to simulate an error response
      const axiosError = new AxiosError('Test Error');
      axiosError.response = {
        status: 408,
        data: {
          message: 'Request timed out',
        },
      } as AxiosResponse;

      jest.mocked(axios).mockRejectedValueOnce(axiosError);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked-agentless-agent-policy-id',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow();

      // Assert that the error is logged
      expect(mockedLogger.error).toHaveBeenCalledTimes(1);
    });

    it('should throw an error and log and error when the Agentless API returns status 404', async () => {
      const soClient = getAgentPolicyCreateMock();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
              ca: '/path/to/ca',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockResolvedValue({
        id: 'mocked-fleet-server-id',
        host: 'http://fleetserver:8220',
        active: true,
        is_default: true,
        host_urls: ['http://fleetserver:8220'],
      } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [
          {
            id: 'mocked-fleet-enrollment-token-id',
            policy_id: 'mocked-policy-id',
            api_key: 'mocked-api-key',
          },
        ],
      } as any);
      // Force axios to throw an AxiosError to simulate an error response
      const axiosError = new AxiosError('Test Error');
      axiosError.response = {
        status: 404,
        data: {
          message: 'Not Found',
        },
      } as AxiosResponse;
      jest.mocked(axios).mockRejectedValueOnce(axiosError);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked-agentless-agent-policy-id',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow();

      // Assert that the error is logged
      expect(mockedLogger.error).toHaveBeenCalledTimes(1);
    });

    it('should throw an error and log and error when the Agentless API returns status 403', async () => {
      const soClient = getAgentPolicyCreateMock();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
              ca: '/path/to/ca',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockResolvedValue({
        id: 'mocked-fleet-server-id',
        host: 'http://fleetserver:8220',
        active: true,
        is_default: true,
        host_urls: ['http://fleetserver:8220'],
      } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [
          {
            id: 'mocked-fleet-enrollment-token-id',
            policy_id: 'mocked-policy-id',
            api_key: 'mocked-api-key',
          },
        ],
      } as any);
      // Force axios to throw an AxiosError to simulate an error response
      const axiosError = new AxiosError('Test Error');
      axiosError.response = {
        status: 403,
        data: {
          message: 'Forbidden',
        },
      } as AxiosResponse;

      jest.mocked(axios).mockRejectedValueOnce(axiosError);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked-agentless-agent-policy-id',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow();

      // Assert that the error is logged
      expect(mockedLogger.error).toHaveBeenCalledTimes(1);
    });

    it('should throw an error and log and error when the Agentless API returns status 401', async () => {
      const soClient = getAgentPolicyCreateMock();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
              ca: '/path/to/ca',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockResolvedValue({
        id: 'mocked-fleet-server-id',
        host: 'http://fleetserver:8220',
        active: true,
        is_default: true,
        host_urls: ['http://fleetserver:8220'],
      } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [
          {
            id: 'mocked-fleet-enrollment-token-id',
            policy_id: 'mocked-policy-id',
            api_key: 'mocked-api-key',
          },
        ],
      } as any);
      // Force axios to throw an AxiosError to simulate an error response
      const axiosError = new AxiosError('Test Error');
      axiosError.response = {
        status: 401,
        data: {
          message: 'Unauthorized',
        },
      } as AxiosResponse;

      jest.mocked(axios).mockRejectedValueOnce(axiosError);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked-agentless-agent-policy-id',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow();

      // Assert that the error is logged
      expect(mockedLogger.error).toHaveBeenCalledTimes(1);
    });

    it('should throw an error and log and error when the Agentless API returns status 400', async () => {
      const soClient = getAgentPolicyCreateMock();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
              ca: '/path/to/ca',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockResolvedValue({
        id: 'mocked-fleet-server-id',
        host: 'http://fleetserver:8220',
        active: true,
        is_default: true,
        host_urls: ['http://fleetserver:8220'],
      } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [
          {
            id: 'mocked-fleet-enrollment-token-id',
            policy_id: 'mocked-policy-id',
            api_key: 'mocked-api-key',
          },
        ],
      } as any);
      // Force axios to throw an AxiosError to simulate an error response
      const axiosError = new AxiosError('Bad Request');
      axiosError.response = {
        status: 400,
        data: {
          message: 'Bad Request',
        },
      } as AxiosResponse;

      jest.mocked(axios).mockRejectedValueOnce(axiosError);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked-agentless-agent-policy-id',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow();

      // Assert that the error is logged
      expect(mockedLogger.error).toHaveBeenCalledTimes(1);
    });

    it('should throw an error and log and error when the Agentless API returns status 400 with code FLEET_UNREACHABLE', async () => {
      const soClient = getAgentPolicyCreateMock();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
              ca: '/path/to/ca',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockResolvedValue({
        id: 'mocked-fleet-server-id',
        host: 'http://fleetserver:8220',
        active: true,
        is_default: true,
        host_urls: ['http://fleetserver:8220'],
      } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [
          {
            id: 'mocked-fleet-enrollment-token-id',
            policy_id: 'mocked-policy-id',
            api_key: 'mocked-api-key',
          },
        ],
      } as any);

      const mockedError = new AxiosError('Bad Request');

      mockedError.response = {
        status: 400,
        data: {
          code: 'FLEET_UNREACHABLE',
          message: 'Bad Request',
        },
      } as AxiosResponse;
      // Force axios to throw an AxiosError to simulate an error response
      jest.mocked(axios).mockRejectedValueOnce(mockedError);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked-agentless-agent-policy-id',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow(AgentlessAgentCreateFleetUnreachableError);

      // Assert that the error is logged
      expect(mockedLogger.error).toHaveBeenCalledTimes(1);
    });

    it('should throw an error and log and error when the Agentless API returns status 429 with code OVER_PROVISIONED', async () => {
      const soClient = getAgentPolicyCreateMock();
      const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
              ca: '/path/to/ca',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockResolvedValue({
        id: 'mocked-fleet-server-id',
        host: 'http://fleetserver:8220',
        active: true,
        is_default: true,
        host_urls: ['http://fleetserver:8220'],
      } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [
          {
            id: 'mocked-fleet-enrollment-token-id',
            policy_id: 'mocked-policy-id',
            api_key: 'mocked-api-key',
          },
        ],
      } as any);

      const mockedError = new AxiosError('reached limit: 5');

      mockedError.response = {
        status: 429,
        data: {
          code: 'OVER_PROVISIONED',
          message: 'reached limit: 5',
        },
      } as AxiosResponse;
      // Force axios to throw an AxiosError to simulate an error response
      jest.mocked(axios).mockRejectedValueOnce(mockedError);

      await expect(
        agentlessAgentService.createAgentlessAgent(esClient, soClient, {
          id: 'mocked-agentless-agent-policy-id',
          name: 'agentless agent policy',
          namespace: 'default',
          fleet_server_host_id: 'mock-fleet-default-fleet-server-host',
          data_output_id: 'mock-fleet-default-output',
          supports_agentless: true,
        } as AgentPolicy)
      ).rejects.toThrow(AgentlessAgentCreateOverProvisionnedError);

      // Assert that the error is logged
      expect(mockedLogger.error).toHaveBeenCalledTimes(1);
    });

    it('Agentless list API should handle 404', async () => {
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: {
          enabled: true,
          api: {
            url: 'http://api.agentless.com',
            tls: {
              certificate: '/path/to/cert',
              key: '/path/to/key',
              ca: '/path/to/ca',
            },
          },
          deploymentSecrets: {
            fleetAppToken: 'fleet-app-token',
            elasticsearchAppToken: 'es-app-token',
          },
        },
      } as any);
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      mockedFleetServerHostService.get.mockResolvedValue({
        id: 'mocked-fleet-server-id',
        host: 'http://fleetserver:8220',
        active: true,
        is_default: true,
        host_urls: ['http://fleetserver:8220'],
      } as any);
      mockedListEnrollmentApiKeys.mockResolvedValue({
        items: [
          {
            id: 'mocked-fleet-enrollment-token-id',
            policy_id: 'mocked-policy-id',
            api_key: 'mocked-api-key',
          },
        ],
      } as any);

      const mockedError = new AxiosError('reached limit: 5');

      mockedError.response = {
        status: 404,
        data: {},
      } as AxiosResponse;
      // Force axios to throw an AxiosError to simulate an error response
      jest.mocked(axios).mockRejectedValueOnce(mockedError);

      await expect(agentlessAgentService.listAgentlessDeployments()).rejects.toThrow(
        AgentlessAgentListNotFoundError
      );

      // Assert that the error is logged
      expect(mockedLogger.error).toHaveBeenCalledTimes(1);
    });
  });
});

describe('getDefaultFleetServerId', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should return the ECH fleet server id when cloud is enabled', () => {
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);

    expect(agentlessAgentService.getDefaultFleetServerId()).toBe('internal-agentless-fleet-server');
  });

  it('should return the serverless fleet server id when serverless is enabled', () => {
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isServerlessEnabled: true } as any);

    expect(agentlessAgentService.getDefaultFleetServerId()).toBe('default-fleet-server-internal');
  });

  it('should return undefined when self-managed', () => {
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({} as any);

    expect(agentlessAgentService.getDefaultFleetServerId()).toBeUndefined();
  });
});

describe('getDefaultOutputId', () => {
  const CONNECTOR_POLICY = {
    package_policies: [{ package: { name: 'elastic_connectors' } }],
  };
  const OTEL_POLICY = {
    package_policies: [{ package: { name: 'otel' }, inputs: [{ type: 'otelcol', enabled: true }] }],
  };
  const PLAIN_POLICY = {
    package_policies: [{ package: { name: 'nginx' }, inputs: [{ type: 'log', enabled: true }] }],
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('ECH', () => {
    beforeEach(() => {
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({
        isCloudEnabled: true,
        managedOtlp: { url: 'https://managed-otlp.example.com' },
      } as any);
    });

    it('should return the direct-ES output for a connector policy, even when managed bulk is enabled', () => {
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: { managedBulk: { enabled: true } },
      } as any);

      expect(agentlessAgentService.getDefaultOutputId(CONNECTOR_POLICY)).toBe(
        'es-agentless-output'
      );
    });

    it('should return the direct-ES output for an OTel policy, even when managed bulk is enabled', () => {
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: { managedBulk: { enabled: true } },
      } as any);

      expect(agentlessAgentService.getDefaultOutputId(OTEL_POLICY)).toBe('es-agentless-output');
    });

    it('should return the direct-ES output for a plain policy when managed bulk is disabled', () => {
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: { managedBulk: { enabled: false } },
      } as any);

      expect(agentlessAgentService.getDefaultOutputId(PLAIN_POLICY)).toBe('es-agentless-output');
    });

    it('should return the managed bulk output for a plain policy when managed bulk is enabled', () => {
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: { managedBulk: { enabled: true } },
      } as any);

      expect(agentlessAgentService.getDefaultOutputId(PLAIN_POLICY)).toBe(
        'es-managed-bulk-agentless-output'
      );
    });

    it('should return the direct-ES output for a plain policy when managedOtlp.url is absent', () => {
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: { managedBulk: { enabled: true } },
      } as any);

      expect(agentlessAgentService.getDefaultOutputId(PLAIN_POLICY)).toBe('es-agentless-output');
    });
  });

  describe('Serverless', () => {
    beforeEach(() => {
      jest.spyOn(appContextService, 'getCloud').mockReturnValue({
        isServerlessEnabled: true,
        managedOtlp: { url: 'https://managed-otlp.example.com' },
      } as any);
    });

    it('should return the direct-ES output for a connector policy, even when managed bulk is enabled', () => {
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: { managedBulk: { enabled: true } },
      } as any);

      expect(agentlessAgentService.getDefaultOutputId(CONNECTOR_POLICY)).toBe(
        'es-default-output-internal'
      );
    });

    it('should return the managed bulk output for a plain policy when managed bulk is enabled', () => {
      jest.spyOn(appContextService, 'getConfig').mockReturnValue({
        agentless: { managedBulk: { enabled: true } },
      } as any);

      expect(agentlessAgentService.getDefaultOutputId(PLAIN_POLICY)).toBe(
        'es-managed-bulk-agentless-output-internal'
      );
    });
  });

  it('should return undefined when self-managed', () => {
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({} as any);
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: { managedBulk: { enabled: true } },
    } as any);

    expect(agentlessAgentService.getDefaultOutputId(PLAIN_POLICY)).toBeUndefined();
  });
});

describe('getDefaultSettings', () => {
  const PLAIN_POLICY = {
    package_policies: [{ package: { name: 'nginx' }, inputs: [{ type: 'log', enabled: true }] }],
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should combine the direct-ES output id and fleet server id for ECH when managed bulk is disabled', () => {
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({ isCloudEnabled: true } as any);
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: { managedBulk: { enabled: false } },
    } as any);

    expect(agentlessAgentService.getDefaultSettings(PLAIN_POLICY)).toEqual({
      outputId: 'es-agentless-output',
      fleetServerId: 'internal-agentless-fleet-server',
    });
  });

  it('should combine the managed bulk output id and fleet server id for ECH when managed bulk is enabled', () => {
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({
      isCloudEnabled: true,
      managedOtlp: { url: 'https://managed-otlp.example.com' },
    } as any);
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: { managedBulk: { enabled: true } },
    } as any);

    expect(agentlessAgentService.getDefaultSettings(PLAIN_POLICY)).toEqual({
      outputId: 'es-managed-bulk-agentless-output',
      fleetServerId: 'internal-agentless-fleet-server',
    });
  });

  it('should combine the direct-ES output id and fleet server id for Serverless when managed bulk is disabled', () => {
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({
      isServerlessEnabled: true,
      managedOtlp: { url: 'https://managed-otlp.example.com' },
    } as any);
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: { managedBulk: { enabled: false } },
    } as any);

    expect(agentlessAgentService.getDefaultSettings(PLAIN_POLICY)).toEqual({
      outputId: 'es-default-output-internal',
      fleetServerId: 'default-fleet-server-internal',
    });
  });

  it('should combine the managed bulk output id and fleet server id for Serverless when managed bulk is enabled', () => {
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({
      isServerlessEnabled: true,
      managedOtlp: { url: 'https://managed-otlp.example.com' },
    } as any);
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: { managedBulk: { enabled: true } },
    } as any);

    expect(agentlessAgentService.getDefaultSettings(PLAIN_POLICY)).toEqual({
      outputId: 'es-managed-bulk-agentless-output-internal',
      fleetServerId: 'default-fleet-server-internal',
    });
  });

  it('should return undefined for both when self-managed', () => {
    jest.spyOn(appContextService, 'getCloud').mockReturnValue({} as any);
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({
      agentless: { managedBulk: { enabled: true } },
    } as any);

    expect(agentlessAgentService.getDefaultSettings(PLAIN_POLICY)).toEqual({
      outputId: undefined,
      fleetServerId: undefined,
    });
  });
});

describe('createRumClient', () => {
  // The versioned public route. Change the version here when it moves.
  const RUM_API_PATH = '/api/extensions/v1/rum-config';
  const token = 'rum_client.SECRET_TOKEN';
  const minted = {
    id: 'rum_client',
    sha256: 'a'.repeat(64),
    created_at: '2026-11-25T10:00:00Z',
    token,
  };
  const policy = {
    revision: 2,
    enabled: true,
    deleted: false,
    allowed_origins: ['https://example.org'],
    client_tokens: [{ id: 'rum_client', sha256: 'b'.repeat(64), created_at: minted.created_at }],
  };
  const tls = { certificate: '/path/to/cert', key: '/path/to/key', ca: '/path/to/ca' };
  const traceId = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';

  const configure = (api: Record<string, unknown> | undefined) =>
    jest.spyOn(appContextService, 'getConfig').mockReturnValue({ agentless: { api } } as any);
  const lastRequest = () => jest.mocked(axios).mock.calls.at(-1)?.[0] as AxiosRequestConfig;
  const loggedCalls = () =>
    JSON.stringify([mockedLogger.warn.mock.calls, mockedLogger.debug.mock.calls]);

  beforeEach(() => {
    axios.isAxiosError = jest.requireActual('axios').isAxiosError;
    mockedLogger = loggerMock.create();
    mockedAppContextService.getLogger.mockReturnValue(mockedLogger);
    jest.mocked(axios).mockReset();
    jest.replaceProperty(apm, 'currentTransaction', {
      traceparent: traceId,
    } as typeof apm.currentTransaction);
    // Earlier suites reset all mocks, including the module-level SslConfig implementation.
    jest.mocked(SslConfig).mockReset();
    jest
      .mocked(SslConfig)
      .mockImplementation(
        ({ certificate, key, certificateAuthorities }) =>
          ({ certificate, key, certificateAuthorities: [certificateAuthorities] }) as any
      );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['there is no endpoint', { tls }],
    ['the endpoint is not HTTPS', { url: 'http://agentless.example', tls }],
    ['the RUM endpoint is not HTTPS', { rumUrl: 'http://rum.example', tls }],
    ['the RUM endpoint cannot be parsed', { rumUrl: 'https://rum.example:65536', tls }],
    ['the certificate is missing', { url: 'https://agentless.example', tls: { key: tls.key } }],
    [
      'the key is missing',
      { url: 'https://agentless.example', tls: { certificate: tls.certificate } },
    ],
  ])('is not configured when %s', async (_, api) => {
    configure(api);
    const client = agentlessAgentService.createRumClient();

    expect(client.isConfigured()).toBe(false);
    await expect(client.publish(policy)).rejects.toThrow(
      'Failed to publish the RUM policy to Agentless API'
    );
    expect(axios).not.toHaveBeenCalled();
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      `[Agentless API] Publishing the RUM policy skipped: the Agentless RUM API is not configured [Request Id: ${traceId}]`
    );
  });

  it('prefers rumUrl, drops any base path, and falls back to url', async () => {
    configure({ url: 'https://agentless.example/api/v1/ess', rumUrl: 'https://rum.example', tls });
    jest.mocked(axios).mockResolvedValue({ status: 204 });
    await agentlessAgentService.createRumClient().publish(policy);
    expect(lastRequest().url).toBe(`https://rum.example${RUM_API_PATH}`);

    configure({ url: 'https://agentless.example/api/v1/ess', tls });
    await agentlessAgentService.createRumClient().publish(policy);
    expect(lastRequest().url).toBe(`https://agentless.example${RUM_API_PATH}`);
  });

  it('uses the current config on every request', async () => {
    jest.mocked(axios).mockResolvedValue({ status: 204 });
    configure({ tls });
    const client = agentlessAgentService.createRumClient();
    expect(client.isConfigured()).toBe(false);

    configure({ rumUrl: 'https://rum.example', tls: { ...tls, key: '/path/to/new-key' } });
    expect(client.isConfigured()).toBe(true);
    await client.publish(policy);
    expect(lastRequest().url).toBe(`https://rum.example${RUM_API_PATH}`);
    expect(lastRequest().httpsAgent.options.key).toBe('/path/to/new-key');

    configure({ tls });
    expect(client.isConfigured()).toBe(false);
    await expect(client.publish(policy)).rejects.toThrow(
      'Failed to publish the RUM policy to Agentless API'
    );
    expect(axios).toHaveBeenCalledTimes(1);
  });

  it('forces certificate verification, blocks redirects, and builds TLS per request', async () => {
    configure({ url: 'https://agentless.example', tls });
    jest.mocked(axios).mockResolvedValue({ status: 200 });
    const client = agentlessAgentService.createRumClient();
    await client.publish(policy);
    const first = lastRequest();
    await client.publish(policy);
    const second = lastRequest();

    expect(SslConfig).toHaveBeenCalledTimes(2);
    expect(first.httpsAgent).not.toBe(second.httpsAgent);
    expect(first.httpsAgent.options).toMatchObject({
      rejectUnauthorized: true,
      cert: tls.certificate,
      key: tls.key,
      allowPartialTrustChain: true,
    });
    expect(first).toMatchObject({ method: 'PUT', data: policy, maxRedirects: 0, timeout: 10_000 });
  });

  it.each([200, 201, 204])('publishes when the API returns %s', async (status) => {
    configure({ url: 'https://agentless.example', tls });
    jest.mocked(axios).mockResolvedValueOnce({ status });
    await expect(agentlessAgentService.createRumClient().publish(policy)).resolves.toBeUndefined();
  });

  it('resolves with the stored revision when the API reports a revision conflict', async () => {
    configure({ url: 'https://agentless.example', tls });
    const conflict = new AxiosError('Conflict');
    conflict.response = {
      status: 409,
      data: { code: 'RUM_REVISION_CONFLICT', error: 'stale', current_revision: 42 },
    } as AxiosResponse;
    jest.mocked(axios).mockRejectedValueOnce(conflict);
    await expect(agentlessAgentService.createRumClient().publish(policy)).resolves.toBe(42);
  });

  it('rejects a 409 that does not carry a stored revision', async () => {
    configure({ url: 'https://agentless.example', tls });
    const conflict = new AxiosError('Conflict');
    conflict.response = {
      status: 409,
      data: { code: 'RUM_REVISION_CONFLICT', error: 'stale' },
    } as AxiosResponse;
    jest.mocked(axios).mockRejectedValueOnce(conflict);
    await expect(agentlessAgentService.createRumClient().publish(policy)).rejects.toThrow(
      'Failed to publish the RUM policy to Agentless API'
    );
  });

  it('rejects an unexpected publish status and logs it', async () => {
    configure({ url: 'https://agentless.example', tls });
    jest.mocked(axios).mockResolvedValueOnce({ status: 202 });
    await expect(agentlessAgentService.createRumClient().publish(policy)).rejects.toThrow(
      'Failed to publish the RUM policy to Agentless API'
    );
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      `[Agentless API] Publishing the RUM policy returned unexpected status 202 [Request Id: ${traceId}]`
    );
  });

  it('forwards the abort signal and does not warn when the request is cancelled', async () => {
    configure({ url: 'https://agentless.example', tls });
    const controller = new AbortController();
    jest.mocked(axios).mockRejectedValueOnce(new AxiosError('canceled', 'ERR_CANCELED'));
    await expect(
      agentlessAgentService.createRumClient().publish(policy, { signal: controller.signal })
    ).rejects.toThrow('Failed to publish the RUM policy to Agentless API');
    expect(lastRequest().signal).toBe(controller.signal);
    expect(mockedLogger.warn).not.toHaveBeenCalled();
    expect(mockedLogger.debug).toHaveBeenCalledWith(
      `[Agentless API] Publishing the RUM policy was cancelled [Request Id: ${traceId}]`
    );
  });

  it('mints a token on 201 and ignores unknown response fields', async () => {
    configure({ url: 'https://agentless.example', tls });
    jest.mocked(axios).mockResolvedValueOnce({ status: 201, data: { ...minted, extra: 'field' } });
    await expect(agentlessAgentService.createRumClient().mintToken()).resolves.toEqual(minted);
    expect(lastRequest()).toMatchObject({
      method: 'POST',
      url: `https://agentless.example${RUM_API_PATH}/client-tokens`,
      headers: { 'X-Request-ID': traceId },
    });
  });

  it('accepts fractional seconds in the minted token and stores whole seconds', async () => {
    configure({ url: 'https://agentless.example', tls });
    jest.mocked(axios).mockResolvedValueOnce({
      status: 201,
      data: { ...minted, created_at: '2026-11-25T10:00:00.123456789Z' },
    });
    await expect(agentlessAgentService.createRumClient().mintToken()).resolves.toEqual(minted);
  });

  it('rejects a mint response that is not 201', async () => {
    configure({ url: 'https://agentless.example', tls });
    jest.mocked(axios).mockResolvedValueOnce({ status: 200, data: minted });
    await expect(agentlessAgentService.createRumClient().mintToken()).rejects.toThrow(
      'Failed to mint a RUM token in Agentless API'
    );
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      `[Agentless API] Minting a RUM token returned unexpected status 200 [Request Id: ${traceId}]`
    );
  });

  it.each([
    ['id', { id: 'a b' }],
    ['id', { id: 'a'.repeat(129) }],
    ['sha256', { sha256: 'A'.repeat(64) }],
    ['sha256', { sha256: 'a'.repeat(63) }],
    ['created_at', { created_at: '0001-01-01T00:00:00Z' }],
    ['created_at', { created_at: '2026-11-25T10:00:00.Z' }],
    ['created_at', { created_at: '2026-02-30T10:00:00.123Z' }],
    ['created_at', { created_at: '2026-11-25T10:00:00+01:00' }],
    ['token', { token: '' }],
  ])('rejects a minted token with an invalid %s without leaking it', async (field, change) => {
    configure({ url: 'https://agentless.example', tls });
    jest.mocked(axios).mockResolvedValueOnce({ status: 201, data: { ...minted, ...change } });
    const error = await agentlessAgentService
      .createRumClient()
      ?.mintToken()
      .catch((e) => e);

    expect(error.message).toBe('Failed to mint a RUM token in Agentless API');
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      `[Agentless API] Minting a RUM token returned an invalid response [field: ${field}] [Request Id: ${traceId}]`
    );
    expect(`${error.message} ${JSON.stringify(error)} ${loggedCalls()}`).not.toContain(
      'SECRET_TOKEN'
    );
  });

  it('validates a policy: 204 is valid and 400 is invalid', async () => {
    configure({ url: 'https://agentless.example', tls });
    const client = agentlessAgentService.createRumClient();

    jest.mocked(axios).mockResolvedValueOnce({ status: 204 });
    await expect(client.validate(policy)).resolves.toBe(true);
    expect(lastRequest()).toMatchObject({
      method: 'POST',
      url: `https://agentless.example${RUM_API_PATH}/_validate`,
      data: policy,
      headers: { 'X-Request-ID': traceId },
    });

    jest.mocked(axios).mockResolvedValueOnce({ status: 400 });
    await expect(client.validate(policy)).resolves.toBe(false);
  });

  it('treats only 204 and 400 as answers to a validate request', async () => {
    configure({ url: 'https://agentless.example', tls });
    jest.mocked(axios).mockResolvedValueOnce({ status: 204 });
    await agentlessAgentService.createRumClient().validate(policy);
    const { validateStatus } = lastRequest();
    expect([204, 400, 200, 409, 500].map((code) => validateStatus?.(code))).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it('fails when Agentless API cannot validate the policy', async () => {
    configure({ url: 'https://agentless.example', tls });
    const error = new AxiosError('Request failed', 'ERR_BAD_RESPONSE', undefined, undefined, {
      status: 503,
    } as any);
    jest.mocked(axios).mockRejectedValueOnce(error);
    await expect(agentlessAgentService.createRumClient().validate(policy)).rejects.toThrow(
      'Failed to validate the RUM policy in Agentless API'
    );
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      `[Agentless API] Validating the RUM policy failed [status: 503, code: ERR_BAD_RESPONSE] [Request Id: ${traceId}]`
    );
  });

  it('logs only the status and code of a failed request', async () => {
    configure({ url: 'https://agentless.example', tls });
    const error = new AxiosError(
      `Request failed ${token}`,
      'ERR_BAD_RESPONSE',
      { data: token, httpsAgent: { key: tls.key } } as any,
      undefined,
      { status: 503, data: token } as any
    );
    jest.mocked(axios).mockRejectedValueOnce(error);
    const thrown = await agentlessAgentService
      .createRumClient()
      ?.mintToken()
      .catch((e) => e);

    expect(mockedLogger.warn).toHaveBeenCalledWith(
      `[Agentless API] Minting a RUM token failed [status: 503, code: ERR_BAD_RESPONSE] [Request Id: ${traceId}]`
    );
    const exposed = `${thrown.message} ${JSON.stringify(thrown)} ${loggedCalls()}`;
    expect(exposed).not.toContain('SECRET_TOKEN');
    expect(exposed).not.toContain(tls.key);
  });

  it('logs only the error code when the TLS files cannot be loaded', async () => {
    configure({ url: 'https://agentless.example', tls });
    jest.mocked(SslConfig).mockImplementationOnce(() => {
      throw Object.assign(new Error(`ENOENT: ${tls.key}`), { code: 'ENOENT' });
    });
    await expect(agentlessAgentService.createRumClient().publish(policy)).rejects.toThrow(
      'Failed to publish the RUM policy to Agentless API'
    );
    expect(axios).not.toHaveBeenCalled();
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      `[Agentless API] Publishing the RUM policy failed [code: ENOENT] [Request Id: ${traceId}]`
    );
    expect(loggedCalls()).not.toContain(tls.key);
  });
});
