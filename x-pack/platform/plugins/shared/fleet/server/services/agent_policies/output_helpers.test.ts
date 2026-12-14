/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';

import { savedObjectsClientMock } from '@kbn/core/server/mocks';

import { securityMock } from '@kbn/security-plugin/server/mocks';

import {
  AGENT_POLICY_SAVED_OBJECT_TYPE,
  BEATS_OUTPUT_TYPES,
  ECH_AGENTLESS_MANAGED_BULK_OUTPUT_ID,
  LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE,
  OUTPUT_SAVED_OBJECT_TYPE,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  SERVERLESS_AGENTLESS_MANAGED_BULK_OUTPUT_ID,
  outputType,
} from '../../../common/constants';
import { appContextService } from '..';
import { outputService } from '../output';
import { agentPolicyService } from '../agent_policy';
import { packagePolicyService } from '../package_policy';
import { auditLoggingService } from '../audit_logging';
import type { AgentPolicy, PackagePolicy } from '../../types';
import { isSpaceAwarenessEnabled } from '../spaces/helpers';

import { validateOutputForPolicy } from '.';
import {
  isPackageUsingRemoteElasticsearchOutput,
  validateAgentPolicyOutputForIntegration,
} from './outputs_helpers';

jest.mock('../app_context');
jest.mock('../output');
jest.mock('../spaces/helpers', () => ({
  ...jest.requireActual('../spaces/helpers'),
  isSpaceAwarenessEnabled: jest.fn(),
}));

const mockedAppContextService = appContextService as jest.Mocked<typeof appContextService>;
mockedAppContextService.getSecuritySetup.mockImplementation(() => ({
  ...securityMock.createSetup(),
}));

const mockedOutputService = outputService as jest.Mocked<typeof outputService>;

function mockHasLicence(res: boolean) {
  mockedAppContextService.getSecurityLicense.mockReturnValue({
    hasAtLeast: () => res,
  } as any);
}

describe('validateOutputForPolicy', () => {
  beforeEach(() => {
    mockedOutputService.get.mockResolvedValue({ type: 'elasticsearch' } as any);
  });

  describe('Without oldData (create)', () => {
    it('should allow default outputs without platinum licence', async () => {
      mockHasLicence(false);
      await validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: null, monitoring_output_id: null },
        {},
        BEATS_OUTPUT_TYPES
      );
    });

    it('should allow default outputs with platinum licence', async () => {
      mockHasLicence(false);
      await validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: null, monitoring_output_id: null },
        {},
        BEATS_OUTPUT_TYPES
      );
    });

    it('should not allow custom data outputs without platinum licence', async () => {
      mockHasLicence(false);
      const res = validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: 'test1', monitoring_output_id: null },
        {},
        BEATS_OUTPUT_TYPES
      );
      await expect(res).rejects.toThrow(
        'Invalid licence to set per policy output, you need platinum licence'
      );
    });

    it('should not allow custom monitoring outputs without platinum licence', async () => {
      mockHasLicence(false);
      const res = validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: null, monitoring_output_id: 'test1' },
        {},
        BEATS_OUTPUT_TYPES
      );
      await expect(res).rejects.toThrow(
        'Invalid licence to set per policy output, you need platinum licence'
      );
    });

    it('should allow custom data output with platinum licence', async () => {
      mockHasLicence(true);
      await validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: 'test1', monitoring_output_id: null },
        {},
        BEATS_OUTPUT_TYPES
      );
    });

    it('should allow custom monitoring output with platinum licence', async () => {
      mockHasLicence(true);
      await validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: null, monitoring_output_id: 'test1' },
        {},
        BEATS_OUTPUT_TYPES
      );
    });

    it('should allow custom outputs for managed preconfigured policy without licence', async () => {
      mockHasLicence(false);
      await validateOutputForPolicy(
        savedObjectsClientMock.create(),
        {
          is_managed: true,
          is_preconfigured: true,
          data_output_id: 'test1',
          monitoring_output_id: 'test1',
        },
        {},
        BEATS_OUTPUT_TYPES
      );
    });
  });

  describe('With oldData (update)', () => {
    it('should allow default outputs without platinum licence', async () => {
      mockHasLicence(false);
      await validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: null, monitoring_output_id: null },
        { data_output_id: 'test1', monitoring_output_id: 'test1' },
        BEATS_OUTPUT_TYPES
      );
    });

    it('should not allow custom data outputs without platinum licence', async () => {
      mockHasLicence(false);
      const res = validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: 'test1', monitoring_output_id: null },
        { data_output_id: null, monitoring_output_id: null },
        BEATS_OUTPUT_TYPES
      );
      await expect(res).rejects.toThrow(
        'Invalid licence to set per policy output, you need platinum licence'
      );
    });

    it('should not allow custom monitoring outputs without platinum licence', async () => {
      mockHasLicence(false);
      const res = validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: null, monitoring_output_id: 'test1' },
        { data_output_id: null, monitoring_output_id: null },
        BEATS_OUTPUT_TYPES
      );
      await expect(res).rejects.toThrow(
        'Invalid licence to set per policy output, you need platinum licence'
      );
    });

    it('should allow custom data output with platinum licence', async () => {
      mockHasLicence(true);
      await validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: 'test1', monitoring_output_id: null },
        { data_output_id: 'test1', monitoring_output_id: null },
        BEATS_OUTPUT_TYPES
      );
    });

    it('should allow custom monitoring output with platinum licence', async () => {
      mockHasLicence(true);
      await validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: null, monitoring_output_id: 'test1' },
        {},
        BEATS_OUTPUT_TYPES
      );
    });

    it('should allow custom outputs for managed preconfigured policy without licence', async () => {
      mockHasLicence(false);
      await validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: 'test1', monitoring_output_id: 'test1' },
        { is_managed: true, is_preconfigured: true },
        BEATS_OUTPUT_TYPES
      );
    });

    it('should allow custom outputs if they did not change without licence', async () => {
      mockHasLicence(false);
      await validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: 'test1', monitoring_output_id: 'test1' },
        { data_output_id: 'test1', monitoring_output_id: 'test1' },
        BEATS_OUTPUT_TYPES
      );
    });

    it('should not allow logstash output to be used with a policy using fleet server, synthetics or APM', async () => {
      mockHasLicence(true);
      mockedOutputService.get.mockResolvedValue({
        type: 'logstash',
      } as any);
      await expect(
        validateOutputForPolicy(
          savedObjectsClientMock.create(),
          {
            name: 'Fleet server policy',
            data_output_id: 'test1',
            monitoring_output_id: 'test1',
          },
          { data_output_id: 'newdataoutput', monitoring_output_id: 'test1' },
          ['elasticsearch']
        )
      ).rejects.toThrow(
        'Output of type "logstash" is not usable with policy "Fleet server policy".'
      );
    });

    it('should allow elasticsearch output to be used with a policy using fleet server, synthetics or APM', async () => {
      mockHasLicence(true);
      mockedOutputService.get.mockResolvedValue({
        type: 'elasticsearch',
      } as any);

      await validateOutputForPolicy(
        savedObjectsClientMock.create(),
        {
          data_output_id: 'test1',
          monitoring_output_id: 'test1',
        },
        { data_output_id: 'newdataoutput', monitoring_output_id: 'test1' },
        ['elasticsearch']
      );
    });

    it('should allow logstash output for a policy not using APM', async () => {
      mockHasLicence(true);
      mockedOutputService.get.mockResolvedValue({
        type: 'logstash',
      } as any);

      await validateOutputForPolicy(
        savedObjectsClientMock.create(),
        {
          data_output_id: 'test1',
          monitoring_output_id: 'test1',
        },
        { data_output_id: 'newdataoutput', monitoring_output_id: 'test1' },
        ['logstash', 'elasticsearch']
      );
    });
  });
});

describe('validateOutputForPolicy managed bulk guard', () => {
  it('should reject a non-agentless policy setting data_output_id to the ECH managed bulk output', async () => {
    mockHasLicence(true);
    await expect(
      validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: ECH_AGENTLESS_MANAGED_BULK_OUTPUT_ID, monitoring_output_id: null },
        {},
        BEATS_OUTPUT_TYPES
      )
    ).rejects.toThrow(
      `Output "${ECH_AGENTLESS_MANAGED_BULK_OUTPUT_ID}" can only be used with an agentless agent policy.`
    );
  });

  it('should reject a non-agentless policy setting monitoring_output_id to the serverless managed bulk output', async () => {
    mockHasLicence(true);
    await expect(
      validateOutputForPolicy(
        savedObjectsClientMock.create(),
        { data_output_id: null, monitoring_output_id: SERVERLESS_AGENTLESS_MANAGED_BULK_OUTPUT_ID },
        {},
        BEATS_OUTPUT_TYPES
      )
    ).rejects.toThrow(
      `Output "${SERVERLESS_AGENTLESS_MANAGED_BULK_OUTPUT_ID}" can only be used with an agentless agent policy.`
    );
  });

  it('should allow an agentless policy to use the managed bulk output via newData', async () => {
    mockHasLicence(true);
    await validateOutputForPolicy(
      savedObjectsClientMock.create(),
      {
        supports_agentless: true,
        data_output_id: ECH_AGENTLESS_MANAGED_BULK_OUTPUT_ID,
        monitoring_output_id: ECH_AGENTLESS_MANAGED_BULK_OUTPUT_ID,
      },
      {},
      BEATS_OUTPUT_TYPES
    );
  });
});

describe('validateAgentPolicyOutputForIntegration', () => {
  it('should not allow fleet_server integration to be added or edited to a policy using a logstash output', async () => {
    mockHasLicence(true);
    mockedOutputService.get.mockResolvedValue({
      type: 'logstash',
    } as any);
    await expect(
      validateAgentPolicyOutputForIntegration(
        savedObjectsClientMock.create(),
        {
          name: 'Agent policy',
          data_output_id: 'test1',
          monitoring_output_id: 'test1',
        } as any,
        {} as any,
        'fleet_server'
      )
    ).rejects.toThrow(
      'Integration "fleet_server" cannot be added to agent policy "Agent policy" because it uses output type "logstash".'
    );
    await expect(
      validateAgentPolicyOutputForIntegration(
        savedObjectsClientMock.create(),
        {
          name: 'Agent policy',
          data_output_id: 'test1',
          monitoring_output_id: 'test1',
        } as any,
        {} as any,
        'fleet_server',
        false
      )
    ).rejects.toThrow(
      'Agent policy "Agent policy" uses output type "logstash" which cannot be used for integration "fleet_server".'
    );
  });

  it('should not allow apm integration to be added or edited to a policy using a kafka output', async () => {
    mockHasLicence(true);
    mockedOutputService.get.mockResolvedValue({
      type: 'kafka',
    } as any);
    await expect(
      validateAgentPolicyOutputForIntegration(
        savedObjectsClientMock.create(),
        {
          name: 'Agent policy',
          data_output_id: 'test1',
          monitoring_output_id: 'test1',
        } as any,
        {} as any,
        'apm'
      )
    ).rejects.toThrow(
      'Integration "apm" cannot be added to agent policy "Agent policy" because it uses output type "kafka".'
    );
    await expect(
      validateAgentPolicyOutputForIntegration(
        savedObjectsClientMock.create(),
        {
          name: 'Agent policy',
          data_output_id: 'test1',
          monitoring_output_id: 'test1',
        } as any,
        {} as any,
        'apm',
        false
      )
    ).rejects.toThrow(
      'Agent policy "Agent policy" uses output type "kafka" which cannot be used for integration "apm".'
    );
  });

  it('should not allow synthetics integration to be added to a policy using a default logstash output', async () => {
    mockHasLicence(true);
    mockedOutputService.get.mockResolvedValue({
      type: 'logstash',
    } as any);
    mockedOutputService.getDefaultDataOutputId.mockResolvedValue('default');
    await expect(
      validateAgentPolicyOutputForIntegration(
        savedObjectsClientMock.create(),
        {
          name: 'Agent policy',
        } as any,
        {} as any,
        'synthetics'
      )
    ).rejects.toThrow(
      'Integration "synthetics" cannot be added to agent policy "Agent policy" because it uses output type "logstash".'
    );
  });

  it('should allow other integration to be added to a policy using logstash output', async () => {
    mockHasLicence(true);
    mockedOutputService.get.mockResolvedValue({
      type: 'logstash',
    } as any);

    await validateAgentPolicyOutputForIntegration(
      savedObjectsClientMock.create(),
      {
        name: 'Agent policy',
      } as any,
      {} as any,
      'nginx'
    );
  });

  it('should allow fleet_server integration to be added to a policy using elasticsearch output', async () => {
    mockHasLicence(true);
    mockedOutputService.get.mockResolvedValue({
      type: 'elasticsearch',
    } as any);

    await validateAgentPolicyOutputForIntegration(
      savedObjectsClientMock.create(),
      {
        name: 'Agent policy',
      } as any,
      {} as any,
      'fleet_server'
    );
  });

  it('should allow an OTel-only integration to be added to a policy using an otlp output', async () => {
    mockHasLicence(true);
    mockedOutputService.get.mockResolvedValue({
      type: 'otlp',
    } as any);

    await validateAgentPolicyOutputForIntegration(
      savedObjectsClientMock.create(),
      {
        name: 'Agent policy',
        data_output_id: 'otlp-output',
      } as any,
      {
        inputs: [{ type: 'otelcol', enabled: true }],
      } as any,
      'test_otel_dynamic'
    );
  });

  it('should not allow a beats integration to be added to a policy using an otlp output', async () => {
    mockHasLicence(true);
    mockedOutputService.get.mockResolvedValue({
      type: 'otlp',
    } as any);

    await expect(
      validateAgentPolicyOutputForIntegration(
        savedObjectsClientMock.create(),
        {
          name: 'OTel policy',
          data_output_id: 'otlp-output',
        } as any,
        {
          inputs: [{ type: 'logfile', enabled: true }],
        } as any,
        'filetest'
      )
    ).rejects.toThrow(
      'Integration "filetest" cannot be added to agent policy "OTel policy" because it uses output type "otlp".'
    );
  });

  it('should not allow a mixed OTel+beats integration to be added to a policy using an otlp output', async () => {
    mockHasLicence(true);
    mockedOutputService.get.mockResolvedValue({
      type: 'otlp',
    } as any);

    await expect(
      validateAgentPolicyOutputForIntegration(
        savedObjectsClientMock.create(),
        {
          name: 'OTel policy',
          data_output_id: 'otlp-output',
        } as any,
        {
          inputs: [
            { type: 'otelcol', enabled: true },
            { type: 'logfile', enabled: true },
          ],
        } as any,
        'mixed_package'
      )
    ).rejects.toThrow(
      'Integration "mixed_package" cannot be added to agent policy "OTel policy" because it uses output type "otlp".'
    );
  });

  it('should not allow non-local ES output to be added or edited to an agentless policy', async () => {
    mockHasLicence(true);
    mockedOutputService.get.mockResolvedValue({
      type: 'logstash',
    } as any);
    mockedOutputService.getDefaultDataOutputId.mockResolvedValue('default');
    await expect(
      validateAgentPolicyOutputForIntegration(
        savedObjectsClientMock.create(),
        {
          name: 'Agent policy',
        } as any,
        {
          supports_agentless: true,
        } as any,
        'some_package'
      )
    ).rejects.toThrow(
      'Integration "some_package" cannot be added to agent policy "Agent policy" because it uses output type "logstash".'
    );
  });
});

describe('isPackageUsingRemoteElasticsearchOutput', () => {
  interface FakeOutput {
    soId: string;
    type: string;
    outputId?: string;
  }

  const output = (soId: string, type: string, outputId?: string): FakeOutput => ({
    soId,
    type,
    outputId,
  });

  const toIterable = <T>(items: T[]): AsyncIterable<T[]> =>
    (async function* () {
      yield items;
    })();

  const setup = ({
    outputs,
    outputsPerPage = outputs.length,
    defaultDataOutputId = 'es-default',
    packagePolicies = [],
    agentPolicies = [],
  }: {
    outputs: FakeOutput[];
    outputsPerPage?: number;
    defaultDataOutputId?: string;
    packagePolicies?: Array<{ output_id?: string; policy_ids: string[] }>;
    agentPolicies?: Array<{ id: string; data_output_id?: string }>;
  }) => {
    mockedOutputService.getDefaultDataOutputId.mockResolvedValue(defaultDataOutputId);

    const soClient = savedObjectsClientMock.create();
    soClient.openPointInTimeForType.mockResolvedValue({ id: 'pit-1' });
    for (const [pageIndex, page] of chunk(outputs, outputsPerPage).entries()) {
      soClient.find.mockResolvedValueOnce({
        saved_objects: page.map(({ soId, type, outputId }, index) => ({
          id: soId,
          type: OUTPUT_SAVED_OBJECT_TYPE,
          attributes: outputId ? { type, output_id: outputId } : { type },
          references: [],
          score: 0,
          sort: [pageIndex, index],
        })),
        total: outputs.length,
        per_page: outputsPerPage,
        page: 1,
        pit_id: 'pit-1',
      });
    }
    soClient.find.mockResolvedValue({
      saved_objects: [],
      total: outputs.length,
      per_page: outputsPerPage,
      page: 1,
      pit_id: 'pit-1',
    });
    mockedAppContextService.getInternalUserSOClientWithoutSpaceExtension.mockReturnValue(soClient);

    const fetchAllItems = jest
      .spyOn(packagePolicyService, 'fetchAllItems')
      .mockResolvedValue(toIterable(packagePolicies as PackagePolicy[]));
    const fetchAllAgentPolicies = jest
      .spyOn(agentPolicyService, 'fetchAllAgentPolicies')
      .mockResolvedValue(toIterable(agentPolicies as AgentPolicy[]));

    return { soClient, fetchAllItems, fetchAllAgentPolicies };
  };

  const esDefault = output('es-default', outputType.Elasticsearch);
  const remote = output('remote-1', outputType.RemoteElasticsearch);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(isSpaceAwarenessEnabled).mockResolvedValue(true);
    jest.spyOn(auditLoggingService, 'writeCustomSoAuditLog').mockImplementation(() => {});
  });

  it('should return false without querying policies when there is no remote output', async () => {
    const { soClient, fetchAllItems } = setup({
      outputs: [esDefault, output('logstash-1', outputType.Logstash)],
      packagePolicies: [{ output_id: 'logstash-1', policy_ids: ['ap-1'] }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(false);
    expect(soClient.find).toHaveBeenCalledWith(
      expect.objectContaining({ type: OUTPUT_SAVED_OBJECT_TYPE, fields: ['output_id', 'type'] })
    );
    expect(fetchAllItems).not.toHaveBeenCalled();
    expect(mockedOutputService.getDefaultDataOutputId).not.toHaveBeenCalled();
  });

  it('should find a remote output past the first page of outputs', async () => {
    setup({
      outputs: [esDefault, output('es-2', outputType.Elasticsearch), remote],
      outputsPerPage: 2,
      packagePolicies: [{ output_id: 'remote-1', policy_ids: ['ap-1'] }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(true);
  });

  it('should look up outputs without listing (decrypting) them', async () => {
    setup({
      outputs: [esDefault, remote],
      packagePolicies: [{ output_id: 'remote-1', policy_ids: ['ap-1'] }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(true);
    expect(mockedOutputService.list).not.toHaveBeenCalled();
    expect(auditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledWith({
      action: 'find',
      id: 'remote-1',
      savedObjectType: OUTPUT_SAVED_OBJECT_TYPE,
    });
  });

  it('should return true when a package policy output_id is a remote output', async () => {
    const { fetchAllItems, fetchAllAgentPolicies } = setup({
      outputs: [esDefault, remote],
      packagePolicies: [{ output_id: 'remote-1', policy_ids: ['ap-1'] }],
      agentPolicies: [{ id: 'ap-1' }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(true);
    expect(fetchAllItems).toHaveBeenCalledWith(expect.anything(), {
      kuery: `${PACKAGE_POLICY_SAVED_OBJECT_TYPE}.package.name:"endpoint"`,
      fields: ['output_id', 'policy_ids'],
      spaceIds: ['*'],
    });
    expect(fetchAllAgentPolicies).not.toHaveBeenCalled();
  });

  it('should match a preconfigured remote output by its output_id', async () => {
    setup({
      outputs: [
        esDefault,
        output('preconfigured-so-id', outputType.RemoteElasticsearch, 'my-remote-es'),
      ],
      packagePolicies: [{ output_id: 'my-remote-es', policy_ids: ['ap-1'] }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(true);
  });

  it('should match a preconfigured remote output by its saved object id', async () => {
    setup({
      outputs: [
        esDefault,
        output('preconfigured-so-id', outputType.RemoteElasticsearch, 'my-remote-es'),
      ],
      packagePolicies: [{ output_id: 'preconfigured-so-id', policy_ids: ['ap-1'] }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(true);
  });

  it('should return false when the package policy output_id overrides a remote agent policy output', async () => {
    const { fetchAllAgentPolicies } = setup({
      outputs: [esDefault, remote],
      packagePolicies: [{ output_id: 'es-default', policy_ids: ['ap-1'] }],
      agentPolicies: [{ id: 'ap-1', data_output_id: 'remote-1' }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(false);
    expect(fetchAllAgentPolicies).not.toHaveBeenCalled();
  });

  it('should fall back to the agent policy data output when the package policy output is missing', async () => {
    setup({
      outputs: [esDefault, remote],
      packagePolicies: [{ output_id: 'deleted-output', policy_ids: ['ap-1'] }],
      agentPolicies: [{ id: 'ap-1', data_output_id: 'remote-1' }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(true);
  });

  it('should return true when an agent policy holding a package policy has a remote data_output_id', async () => {
    const { fetchAllAgentPolicies } = setup({
      outputs: [esDefault, remote],
      packagePolicies: [{ policy_ids: ['ap-1', 'ap-2'] }],
      agentPolicies: [{ id: 'ap-2', data_output_id: 'remote-1' }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(true);
    expect(fetchAllAgentPolicies).toHaveBeenCalledWith(expect.anything(), {
      kuery: `${AGENT_POLICY_SAVED_OBJECT_TYPE}.data_output_id:("remote-1")`,
      fields: ['data_output_id'],
      spaceId: '*',
    });
  });

  it('should query the legacy agent policy type when space awareness is disabled', async () => {
    jest.mocked(isSpaceAwarenessEnabled).mockResolvedValue(false);
    const { fetchAllAgentPolicies } = setup({
      outputs: [esDefault, remote],
      packagePolicies: [{ policy_ids: ['ap-1'] }],
      agentPolicies: [{ id: 'ap-1', data_output_id: 'remote-1' }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(true);
    expect(fetchAllAgentPolicies).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        kuery: `${LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE}.data_output_id:("remote-1")`,
      })
    );
  });

  it('should return false when the remote agent policy does not hold a package policy of the package', async () => {
    setup({
      outputs: [esDefault, remote],
      packagePolicies: [{ policy_ids: ['ap-1'] }],
      agentPolicies: [{ id: 'ap-2', data_output_id: 'remote-1' }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(false);
  });

  it('should return true when the default data output is remote and the agent policy has no data_output_id', async () => {
    const { fetchAllAgentPolicies } = setup({
      outputs: [output('es-1', outputType.Elasticsearch), remote],
      defaultDataOutputId: 'remote-1',
      packagePolicies: [{ policy_ids: ['ap-1'] }],
      agentPolicies: [{ id: 'ap-1' }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(true);
    expect(fetchAllAgentPolicies).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        kuery: `${AGENT_POLICY_SAVED_OBJECT_TYPE}.data_output_id:("remote-1") or (not ${AGENT_POLICY_SAVED_OBJECT_TYPE}.data_output_id:*)`,
      })
    );
  });

  it('should return false when the default data output is remote but the agent policy sets a local data_output_id', async () => {
    setup({
      outputs: [output('es-1', outputType.Elasticsearch), remote],
      defaultDataOutputId: 'remote-1',
      packagePolicies: [{ policy_ids: ['ap-1'] }],
      agentPolicies: [{ id: 'ap-1', data_output_id: 'es-1' }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(false);
  });

  it('should return false when no package policy of the package exists', async () => {
    const { fetchAllAgentPolicies } = setup({
      outputs: [esDefault, remote],
      packagePolicies: [],
      agentPolicies: [{ id: 'ap-2', data_output_id: 'remote-1' }],
    });

    await expect(isPackageUsingRemoteElasticsearchOutput('endpoint')).resolves.toBe(false);
    expect(fetchAllAgentPolicies).not.toHaveBeenCalled();
  });
});
