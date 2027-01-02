/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { SavedObjectsClientContract } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import type { MonitorFields, HeartbeatConfig } from '../../../common/runtime_types';
import {
  ConfigKey,
  MonitorTypeEnum,
  ScheduleUnit,
  SourceType,
} from '../../../common/runtime_types';
import {
  BROWSER_TEST_NOW_RUN,
  LIGHTWEIGHT_TEST_NOW_RUN,
} from '../synthetics_monitor/synthetics_monitor_client';
import { SyntheticsPrivateLocation } from './synthetics_private_location';
import { testMonitorPolicy } from './test_policy';
import { formatSyntheticsPolicy } from '../formatters/private_formatters/format_synthetics_policy';
import { handleMultilineStringFormatter } from '../formatters/formatting_utils';
import { savedObjectsServiceMock } from '@kbn/core-saved-objects-server-mocks';
import type { SyntheticsServerSetup } from '../../types';
import type { PrivateLocationAttributes } from '../../runtime_types/private_locations';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { licenseMock } from '@kbn/licensing-plugin/common/licensing.mock';
import {
  agentIdCondition,
  agentIdFromCondition,
  assignAgentById,
  UNASSIGNED_CONDITION,
} from './assign_by_condition';
import { PackagePolicyService } from './package_policy_service';
import * as getPrivateLocationsModule from '../get_private_locations';
import * as getSecretConnectionModule from '../get_secret_connection';
import { SecretConnectionError, type HeartbeatVaultConfig } from '../get_secret_connection';
import {
  VAULT_PACKAGE_UPGRADE_MESSAGE,
  VAULT_SECRET_STORAGE_DISABLED_MESSAGE,
} from '../formatters/private_formatters/format_synthetics_policy';
import { scheduleTestNowCleanUp } from '../../tasks/clean_up_package_policies_task';

jest.mock('../../tasks/clean_up_package_policies_task', () => ({
  scheduleTestNowCleanUp: jest.fn(),
}));

describe('SyntheticsPrivateLocation', () => {
  const mockPrivateLocation: PrivateLocationAttributes = {
    id: 'policyId',
    label: 'Test Location',
    agentPolicyId: 'policyId',
    isServiceManaged: false,
  };
  const testConfig = {
    id: 'testId',
    type: 'http',
    enabled: true,
    schedule: '@every 3m',
    'service.name': 'test service',
    locations: [mockPrivateLocation],
    tags: [],
    timeout: '16',
    name: 'Test Monitor',
    urls: 'https://www.google.com',
    max_redirects: '0',
    password: '12345678',
    proxy_url: '',
    'check.response.body.negative': [],
    'check.response.body.positive': [],
    'response.include_body': 'on_error',
    'check.response.headers': {},
    'response.include_headers': true,
    'check.response.status': [],
    'check.request.body': { type: 'text', value: '' },
    'check.request.headers': {},
    'check.request.method': 'GET',
    username: '',
  } as unknown as HeartbeatConfig;
  const mockBuildPackagePolicy = jest.fn().mockReturnValue(undefined);

  const enterpriseLicensing = {
    getLicense: jest
      .fn()
      .mockResolvedValue(licenseMock.createLicense({ license: { type: 'enterprise' } })),
  };

  const serverMock: SyntheticsServerSetup = {
    syntheticsEsClient: { search: jest.fn() },
    logger: loggerMock.create(),
    config: {
      service: {
        username: 'dev',
        password: '12345',
        manifestUrl: 'http://localhost:8080/api/manifest',
      },
    },
    fleet: {
      packagePolicyService: {
        get: jest.fn().mockReturnValue({}),
        buildPackagePolicyFromPackage: mockBuildPackagePolicy,
        bulkCreate: jest.fn(),
        getByIDs: jest.fn().mockReturnValue([{ policy_ids: ['policyId'] }]),
      },
      agentPolicyService: { getByIds: jest.fn().mockReturnValue([]) },
      runWithCache: async (cb: any) => await cb(),
    },
    spaces: {
      spacesService: {
        getSpaceId: jest.fn().mockReturnValue('nonDefaultSpace'),
      },
    },
    coreStart: {
      savedObjects: savedObjectsServiceMock.createStartContract(),
      elasticsearch: elasticsearchServiceMock.createStart(),
    },
    pluginsStart: { licensing: enterpriseLicensing },
  } as unknown as SyntheticsServerSetup;
  beforeEach(() => {
    mockBuildPackagePolicy.mockReturnValue(undefined);
    (serverMock.fleet.packagePolicyService.getByIDs as jest.Mock).mockResolvedValue([]);
  });

  describe('inspectPackagePolicy', () => {
    const request = {
      privateConfig: { config: testConfig, globalParams: {} },
      maintenanceWindows: [],
      spaceId: 'default',
    };

    it('skips Fleet template lookup for an unknown private location', async () => {
      const service = new SyntheticsPrivateLocation(serverMock);
      await expect(
        service.inspectPackagePolicy({ ...request, allPrivateLocations: [] })
      ).resolves.toBeNull();
      expect(mockBuildPackagePolicy).not.toHaveBeenCalled();
    });

    it('returns no preview when the package is missing without requesting installation', async () => {
      const service = new SyntheticsPrivateLocation(serverMock);
      await expect(
        service.inspectPackagePolicy({ ...request, allPrivateLocations: [mockPrivateLocation] })
      ).resolves.toBeNull();
      expect(mockBuildPackagePolicy).toHaveBeenCalledWith(
        expect.anything(),
        'synthetics',
        expect.objectContaining({ installMissingPackage: false })
      );
    });
  });

  describe('getPolicyNamespace', () => {
    it('prioritizes config namespace', async () => {
      const configNamespace = 'nonDefaultSpace';
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const result = await syntheticsPrivateLocation.getPolicyNamespace(configNamespace);
      expect(result).toEqual(configNamespace);
    });

    it('falls back to undefined when config namespace and private location namespace are not defined', async () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const result = await syntheticsPrivateLocation.getPolicyNamespace('default');
      expect(result).toEqual(undefined);
    });
  });

  describe('getPolicyId', () => {
    it('returns space-agnostic policy ID format', () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const config = { id: 'monitor-123', origin: SourceType.UI };
      const result = syntheticsPrivateLocation.getPolicyId(config, 'location-456');
      expect(result).toEqual('monitor-123-location-456');
    });

    it('returns same format for project monitors', () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const config = { id: 'project-monitor-123', origin: SourceType.PROJECT };
      const result = syntheticsPrivateLocation.getPolicyId(config, 'location-456');
      expect(result).toEqual('project-monitor-123-location-456');
    });

    it('does not include spaceId in policy ID (space-agnostic)', () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const config = { id: 'monitor-123', origin: SourceType.UI };
      const result = syntheticsPrivateLocation.getPolicyId(config, 'location-456');
      expect(result).toEqual('monitor-123-location-456');
    });
  });

  describe('getLegacyPolicyId', () => {
    it('returns legacy policy ID format with spaceId', () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const result = syntheticsPrivateLocation.getLegacyPolicyId(
        'monitor-123',
        'location-456',
        'space-789'
      );
      expect(result).toEqual('monitor-123-location-456-space-789');
    });
  });

  describe('getPolicyName', () => {
    it('returns correct policy name for UI monitors', () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const config = {
        ...testConfig,
        [ConfigKey.MONITOR_SOURCE_TYPE]: SourceType.UI,
        [ConfigKey.NAME]: 'My Monitor',
      } as unknown as HeartbeatConfig;
      const result = syntheticsPrivateLocation.getPolicyName(config, 'US East');
      expect(result).toEqual('My Monitor-US East');
    });

    it('returns correct policy name for project monitors', () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const config = {
        ...testConfig,
        id: 'project-monitor-123',
        [ConfigKey.MONITOR_SOURCE_TYPE]: SourceType.PROJECT,
        [ConfigKey.NAME]: 'My Monitor',
      } as unknown as HeartbeatConfig;
      const result = syntheticsPrivateLocation.getPolicyName(config, 'US East');
      expect(result).toEqual('project-monitor-123-US East');
    });
  });

  describe('getPolicyIdFormatInfo', () => {
    it('detects new format policy', () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const config = { id: 'monitor-1' };
      const existingPolicies = [{ id: 'monitor-1-loc-1' }];
      const allSpaces = new Set(['default']);

      const result = syntheticsPrivateLocation.getPolicyIdFormatInfo(
        config,
        'loc-1',
        existingPolicies,
        allSpaces
      );

      expect(result.hasNewFormatPolicyId).toBe(true);
      expect(result.hasAnyLegacyPolicyId).toBe(false);
      expect(result.legacyPolicyIds).toEqual([]);
    });

    it('detects legacy format policy for known space', () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const config = { id: 'monitor-1' };
      const existingPolicies = [{ id: 'monitor-1-loc-1-space-a' }];
      const allSpaces = new Set(['default', 'space-a']);

      const result = syntheticsPrivateLocation.getPolicyIdFormatInfo(
        config,
        'loc-1',
        existingPolicies,
        allSpaces
      );

      expect(result.hasNewFormatPolicyId).toBe(false);
      expect(result.hasAnyLegacyPolicyId).toBe(true);
      expect(result.legacyPolicyIds).toEqual(['monitor-1-loc-1-space-a']);
    });

    it('does not match legacy policies from unknown spaces', () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const config = { id: 'monitor-1' };
      const existingPolicies = [{ id: 'monitor-1-loc-1-unknown-space' }];
      const allSpaces = new Set(['default', 'space-a']);

      const result = syntheticsPrivateLocation.getPolicyIdFormatInfo(
        config,
        'loc-1',
        existingPolicies,
        allSpaces
      );

      expect(result.hasNewFormatPolicyId).toBe(false);
      expect(result.hasAnyLegacyPolicyId).toBe(false);
      expect(result.legacyPolicyIds).toEqual([]);
    });

    it('avoids false positives from prefix collisions', () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const config = { id: 'monitor-a' };
      const existingPolicies = [{ id: 'monitor-a-loc-b-default' }];
      const allSpaces = new Set(['default']);

      const result = syntheticsPrivateLocation.getPolicyIdFormatInfo(
        config,
        'loc-b',
        existingPolicies,
        allSpaces
      );

      expect(result.hasNewFormatPolicyId).toBe(false);
      expect(result.hasAnyLegacyPolicyId).toBe(true);
      expect(result.legacyPolicyIds).toEqual(['monitor-a-loc-b-default']);

      // Monitor "monitor-a-loc-b" should NOT match the same policy
      const otherConfig = { id: 'monitor-a-loc-b' };
      const otherResult = syntheticsPrivateLocation.getPolicyIdFormatInfo(
        otherConfig,
        'default',
        existingPolicies,
        allSpaces
      );

      expect(otherResult.hasAnyLegacyPolicyId).toBe(false);
      expect(otherResult.legacyPolicyIds).toEqual([]);
    });

    it('detects both new and legacy format policies', () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const config = { id: 'monitor-1' };
      const existingPolicies = [
        { id: 'monitor-1-loc-1' },
        { id: 'monitor-1-loc-1-default' },
        { id: 'monitor-1-loc-1-space-a' },
      ];
      const allSpaces = new Set(['default', 'space-a']);

      const result = syntheticsPrivateLocation.getPolicyIdFormatInfo(
        config,
        'loc-1',
        existingPolicies,
        allSpaces
      );

      expect(result.hasNewFormatPolicyId).toBe(true);
      expect(result.hasAnyLegacyPolicyId).toBe(true);
      expect(result.legacyPolicyIds).toEqual([
        'monitor-1-loc-1-default',
        'monitor-1-loc-1-space-a',
      ]);
    });

    it('handles undefined existingPolicies', () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const config = { id: 'monitor-1' };
      const allSpaces = new Set(['default']);

      const result = syntheticsPrivateLocation.getPolicyIdFormatInfo(
        config,
        'loc-1',
        undefined,
        allSpaces
      );

      expect(result.hasNewFormatPolicyId).toBe(false);
      expect(result.hasAnyLegacyPolicyId).toBe(false);
      expect(result.legacyPolicyIds).toEqual([]);
    });
  });

  it.each([['Unable to create Synthetics package policy template for private location']])(
    'throws errors for create monitor',
    async (error) => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
        },
      });

      try {
        await syntheticsPrivateLocation.createPackagePolicies(
          [{ config: testConfig, globalParams: {} }],
          [mockPrivateLocation],
          'test-space',
          []
        );
      } catch (e) {
        expect(e).toEqual(new Error(error));
      }
    }
  );

  it.each([['Unable to create Synthetics package policy template for private location']])(
    'throws errors for edit monitor',
    async (error) => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
        },
      });

      try {
        await syntheticsPrivateLocation.editMonitors(
          [{ config: testConfig, globalParams: {} }],
          [mockPrivateLocation],
          'test-space',
          []
        );
      } catch (e) {
        expect(e).toEqual(new Error(error));
      }
    }
  );

  it.each([
    [
      'Unable to delete Synthetics package policy for monitor Test Monitor with private location Test Location',
    ],
    [
      'Unable to delete Synthetics package policy for monitor Test Monitor. Fleet write permissions are needed to use Synthetics private locations.',
    ],
  ])('throws errors for delete monitor', async (error) => {
    const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
      ...serverMock,
      fleet: {
        ...serverMock.fleet,
        packagePolicyService: {
          ...serverMock.fleet.packagePolicyService,
          getByIDs: jest.fn().mockResolvedValue([{ id: 'testId-policyId' }]),
          delete(
            soClient: SavedObjectsClientContract,
            esClient: any,
            ids: string[],
            options?: any
          ): any {
            throw new Error(error);
          },
        },
      },
    });
    try {
      await syntheticsPrivateLocation.deleteMonitors([testConfig], 'test-space');
    } catch (e) {
      expect(e).toEqual(new Error(error));
    }
  });

  it('deleteMonitors only deletes legacy package policy ids that exist', async () => {
    const deleteMock = jest.fn().mockResolvedValue(undefined);
    const getByIDsMock = jest.fn().mockResolvedValue([{ id: 'testId-policyId' }]);
    const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
      ...serverMock,
      fleet: {
        ...serverMock.fleet,
        packagePolicyService: {
          ...serverMock.fleet.packagePolicyService,
          getByIDs: getByIDsMock,
          delete: deleteMock,
        },
      },
    });

    await syntheticsPrivateLocation.deleteMonitors([testConfig], 'test-space');

    expect(deleteMock).toHaveBeenCalledTimes(1);
    const deletedIds = deleteMock.mock.calls[0][2] as string[];
    expect(deletedIds).toContain('testId-policyId');
    expect(deletedIds).not.toContain('testId-policyId-test-space');
    expect(deletedIds.length).toBe(1);
  });

  it('deleteMonitors deletes legacy package policy ids when they exist', async () => {
    const deleteMock = jest.fn().mockResolvedValue(undefined);
    const getByIDsMock = jest
      .fn()
      .mockResolvedValue([{ id: 'testId-policyId' }, { id: 'testId-policyId-test-space' }]);
    const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
      ...serverMock,
      fleet: {
        ...serverMock.fleet,
        packagePolicyService: {
          ...serverMock.fleet.packagePolicyService,
          getByIDs: getByIDsMock,
          delete: deleteMock,
        },
      },
    });

    await syntheticsPrivateLocation.deleteMonitors([testConfig], 'test-space');

    const deletedIds = deleteMock.mock.calls[0][2] as string[];
    expect(deletedIds).toContain('testId-policyId');
    expect(deletedIds).toContain('testId-policyId-test-space');
  });

  it('deleteMonitors only deletes new-format id when that policy exists', async () => {
    const deleteMock = jest.fn().mockResolvedValue(undefined);
    const getByIDsMock = jest.fn().mockResolvedValue([{ id: 'testId-policyId-test-space' }]);
    const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
      ...serverMock,
      fleet: {
        ...serverMock.fleet,
        packagePolicyService: {
          ...serverMock.fleet.packagePolicyService,
          getByIDs: getByIDsMock,
          delete: deleteMock,
        },
      },
    });

    await syntheticsPrivateLocation.deleteMonitors([testConfig], 'test-space');

    const deletedIds = deleteMock.mock.calls[0][2] as string[];
    expect(deletedIds).toEqual(['testId-policyId-test-space']);
    expect(deletedIds).not.toContain('testId-policyId');
  });

  it('deleteMonitors does not call delete when no matching policies exist', async () => {
    const deleteMock = jest.fn().mockResolvedValue(undefined);
    const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
      ...serverMock,
      fleet: {
        ...serverMock.fleet,
        packagePolicyService: {
          ...serverMock.fleet.packagePolicyService,
          getByIDs: jest.fn().mockResolvedValue([]),
          delete: deleteMock,
        },
      },
    });

    await syntheticsPrivateLocation.deleteMonitors([testConfig], 'test-space');

    expect(deleteMock).not.toHaveBeenCalled();
  });

  const checkedInAgents = (...ids: string[]) =>
    ids.map((id) => ({ id, last_checkin: new Date().toISOString() }));

  describe('generateNewPolicy condition sharding', () => {
    const conditionLocation = {
      id: 'condition-location',
      label: 'Condition location',
      agentPolicyId: 'single-agent-policy',
      isServiceManaged: false,
    } as unknown as PrivateLocationAttributes;

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it.each([
      ['a new monitor gets no pin', 'http', ['agent-a'], [], undefined, undefined],
      ['an existing pin is kept', 'http', ['agent-a'], [], 'agent-a', agentIdCondition('agent-a')],
      ['a browser on a complete agent gets no pin', 'browser', ['c'], ['c'], undefined, undefined],
      [
        'a browser without a complete agent stays parked',
        'browser',
        ['basic'],
        [],
        undefined,
        UNASSIGNED_CONDITION,
      ],
      [
        'a parked browser is unparked once its only agent can run it',
        'browser',
        ['c'],
        ['c'],
        'parked',
        null,
      ],
      [
        'a pinned monitor whose agent left stays pinned',
        'http',
        ['survivor'],
        [],
        'gone',
        agentIdCondition('survivor'),
      ],
    ])(
      'with a single enrolled agent, %s',
      async (_, type, agentIds, completeAgentIds, pinned, expected) => {
        const config = (
          type === 'browser' ? { ...dummyBrowserConfig, id: 'browser-id' } : testConfig
        ) as HeartbeatConfig;

        const policy = await new SyntheticsPrivateLocation(serverMock).generateNewPolicy(
          config,
          conditionLocation,
          testMonitorPolicy,
          'default',
          {},
          [],
          undefined,
          undefined,
          { agentIds, completeAgentIds, checkedInAgentIds: agentIds },
          pinned === 'parked'
            ? UNASSIGNED_CONDITION
            : pinned
              ? agentIdCondition(pinned)
              : undefined,
          'active'
        );

        expect(policy?.condition).toBe(expected);
      }
    );

    it('pins a browser monitor when the only checked-in agent cannot run it', async () => {
      const browserConfig = {
        ...dummyBrowserConfig,
        id: 'browser-id',
      } as unknown as HeartbeatConfig;

      const policy = await new SyntheticsPrivateLocation(serverMock).generateNewPolicy(
        browserConfig,
        conditionLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        {
          agentIds: ['basic', 'offline-complete'],
          completeAgentIds: ['offline-complete'],
          checkedInAgentIds: ['basic'],
        },
        undefined,
        'active'
      );

      expect(policy?.condition).toBe(agentIdCondition('offline-complete'));
    });

    it('does not pin when the second enrolled agent is an offline leftover', async () => {
      const listAgents = jest.fn().mockResolvedValue({
        agents: [
          ...checkedInAgents('agent-a'),
          { id: 'old-agent', last_checkin: new Date(Date.now() - 60 * 60_000).toISOString() },
        ],
        total: 2,
      });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
        pluginsStart: {
          licensing: enterpriseLicensing,
          taskManager: { get: jest.fn().mockResolvedValue({ state: {} }) },
        },
      } as unknown as SyntheticsServerSetup);
      const bulkCreate = jest
        .spyOn(PackagePolicyService.prototype, 'bulkCreate')
        .mockResolvedValue({ created: [], failed: [] });

      await syntheticsPrivateLocation.createPackagePolicies(
        [{ config: { ...testConfig, locations: [conditionLocation] }, globalParams: {} }],
        [conditionLocation],
        'default',
        []
      );

      expect(bulkCreate.mock.calls[0][0].newPolicies[0].condition).toBeUndefined();
    });

    it('reads the agent policy revision wherever the agent policy lives', async () => {
      const getByIds = jest.fn().mockResolvedValue([{ id: 'ap-1', revision: 7 }]);
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: { ...serverMock.fleet, agentPolicyService: { getByIds } },
      } as unknown as SyntheticsServerSetup);

      await expect(syntheticsPrivateLocation.getAgentPolicyRevision('ap-1')).resolves.toBe(7);
      expect(getByIds).toHaveBeenCalledWith(expect.anything(), [{ id: 'ap-1', spaceId: '*' }], {
        ignoreMissing: true,
        fields: ['revision'],
      });
    });

    it('does not count parking a browser monitor as a first pin', async () => {
      jest.spyOn(PackagePolicyService.prototype, 'listByAgentPolicy').mockResolvedValue([
        {
          id: 'browser-loc-1',
          spaceIds: ['default'],
          version: 'WzAsMV0=',
          revision: 1,
          name: 'browser-loc-1',
          policy_ids: ['ap-1'],
          inputs: [{ type: 'synthetics/browser', enabled: true }],
        },
      ]);
      const bulkUpdateInSpace = jest
        .spyOn(PackagePolicyService.prototype, 'bulkUpdateInSpace')
        .mockResolvedValue([]);

      const result = await new SyntheticsPrivateLocation(serverMock).rebalanceShards({
        location: { id: 'loc-1', agentPolicyId: 'ap-1' },
        healthyAgentIds: ['agent-a', 'agent-b'],
        browserAgentIds: [],
        signal: new AbortController().signal,
      });

      expect(
        bulkUpdateInSpace.mock.calls[0][0].policiesToUpdate[0].update.attributes.condition
      ).toBe(UNASSIGNED_CONDITION);
      expect(result.newlyPinned).toBe(0);
    });

    it('counts only landed first pins as newly pinned', async () => {
      const pkgPolicy = (id: string, condition?: string) => ({
        id,
        condition,
        spaceIds: ['default'],
        version: 'WzAsMV0=',
        revision: 1,
        name: id,
        policy_ids: ['ap-1'],
        inputs: [{ type: 'synthetics/http', enabled: true }],
      });
      jest
        .spyOn(PackagePolicyService.prototype, 'listByAgentPolicy')
        .mockResolvedValue([
          pkgPolicy('moved-loc-1', agentIdCondition('gone-agent')),
          pkgPolicy('first-loc-1'),
          pkgPolicy('rejected-loc-1'),
        ]);
      jest
        .spyOn(PackagePolicyService.prototype, 'bulkUpdateInSpace')
        .mockResolvedValue([{ update: { id: 'rejected-loc-1' } }] as never);

      const result = await new SyntheticsPrivateLocation(serverMock).rebalanceShards({
        location: { id: 'loc-1', agentPolicyId: 'ap-1' },
        healthyAgentIds: ['agent-a', 'agent-b'],
        browserAgentIds: [],
        signal: new AbortController().signal,
      });

      expect(result).toEqual(expect.objectContaining({ moved: 2, newlyPinned: 1 }));
    });

    it('keeps the single agent policy binding and assigns a new monitor to one enrolled agent', async () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const agentIds = ['agent-a', 'agent-b', 'agent-c'];

      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        testConfig,
        conditionLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        { agentIds, checkedInAgentIds: agentIds },
        undefined,
        'active'
      );

      expect(policy?.policy_id).toBe('single-agent-policy');
      expect(policy?.policy_ids).toEqual(['single-agent-policy']);
      expect(policy?.condition).toBe(assignAgentById(testConfig.id, agentIds)?.condition);
    });

    it('preserves an edit pin while its assigned agent is still enrolled', async () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const agentIds = ['agent-a', 'agent-b', 'agent-c'];
      const assigned = assignAgentById(testConfig.id, agentIds)?.agentId;
      const existingAgentId = agentIds.find((agentId) => agentId !== assigned)!;
      const existingCondition = agentIdCondition(existingAgentId);

      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        testConfig,
        conditionLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        { agentIds, checkedInAgentIds: agentIds },
        existingCondition,
        'active'
      );

      expect(policy?.condition).toBe(existingCondition);
    });

    it('reassigns an edit when its pinned agent has left the location policy', async () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const agentIds = ['agent-a', 'agent-b'];

      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        testConfig,
        conditionLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        { agentIds, checkedInAgentIds: agentIds },
        agentIdCondition('departed-agent'),
        'active'
      );

      expect(policy?.condition).toBe(assignAgentById(testConfig.id, agentIds)?.condition);
    });

    it.each([
      ['keeps', agentIdCondition('agent-b'), agentIdCondition('agent-b')],
      ['does not add', undefined, undefined],
    ])('%s a pin while the license cannot be read', async (_label, existingCondition, expected) => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);

      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        testConfig,
        conditionLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        undefined,
        existingCondition,
        'unknown'
      );

      expect(policy?.condition).toBe(expected);
    });

    it('keeps existing pins on edit without listing agents while the license cannot be read', async () => {
      const policyId = `testId-${conditionLocation.id}`;
      const existingCondition = agentIdCondition('agent-a');
      const listAgents = jest.fn();
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
        pluginsStart: {
          licensing: { getLicense: jest.fn().mockRejectedValue(new Error('es unavailable')) },
        },
      } as unknown as SyntheticsServerSetup);
      jest.spyOn(syntheticsPrivateLocation, 'getExistingPolicies').mockResolvedValue({
        policies: [{ id: policyId, condition: existingCondition }],
        allSpaces: new Set(['default']),
      });
      const bulkUpdate = jest
        .spyOn(PackagePolicyService.prototype, 'bulkUpdate')
        .mockResolvedValue([]);
      jest.spyOn(PackagePolicyService.prototype, 'bulkCreate').mockResolvedValue({
        created: [],
        failed: [],
      });
      jest.spyOn(PackagePolicyService.prototype, 'bulkDelete').mockResolvedValue(undefined);

      await syntheticsPrivateLocation.editMonitors(
        [{ config: { ...testConfig, locations: [conditionLocation] }, globalParams: {} }],
        [conditionLocation],
        'default',
        []
      );

      expect(bulkUpdate.mock.calls[0][0].policiesToUpdate[0].condition).toBe(existingCondition);
      expect(listAgents).not.toHaveBeenCalled();
    });

    it('assigns a browser monitor only to elastic-agent-complete agents', async () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const browserConfig = {
        ...dummyBrowserConfig,
        id: 'browser-id',
      } as unknown as HeartbeatConfig;
      const completeAgentIds = ['complete-a', 'complete-b'];

      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        browserConfig,
        conditionLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        {
          agentIds: ['basic', ...completeAgentIds],
          completeAgentIds,
          checkedInAgentIds: ['basic', ...completeAgentIds],
        },
        undefined,
        'active'
      );

      expect(policy?.condition).toBe(
        assignAgentById(browserConfig.id, completeAgentIds)?.condition
      );
    });

    it('moves a browser pin off a non-complete agent on edit', async () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const browserConfig = {
        ...dummyBrowserConfig,
        id: 'browser-id',
      } as unknown as HeartbeatConfig;
      const completeAgentIds = ['complete-a', 'complete-b'];

      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        browserConfig,
        conditionLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        {
          agentIds: ['basic', ...completeAgentIds],
          completeAgentIds,
          checkedInAgentIds: ['basic', ...completeAgentIds],
        },
        agentIdCondition('basic'),
        'active'
      );

      expect(policy?.condition).toBe(
        assignAgentById(browserConfig.id, completeAgentIds)?.condition
      );
    });

    it('pins a browser monitor to nobody when no complete agent is enrolled', async () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const browserConfig = {
        ...dummyBrowserConfig,
        id: 'browser-id',
      } as unknown as HeartbeatConfig;

      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        browserConfig,
        conditionLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        { agentIds: ['basic'], completeAgentIds: [], checkedInAgentIds: ['basic'] },
        undefined,
        'active'
      );

      expect(policy?.condition).toBe(UNASSIGNED_CONDITION);
    });

    it('still assigns lightweight monitors to non-complete agents', async () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const agentIds = ['basic', 'complete'];

      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        testConfig,
        conditionLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        { agentIds, completeAgentIds: ['complete'], checkedInAgentIds: agentIds },
        undefined,
        'active'
      );

      expect(policy?.condition).toBe(assignAgentById(testConfig.id, agentIds)?.condition);
    });

    it('omits condition when no agent is enrolled instead of stamping a sentinel pin', async () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);

      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        testConfig,
        conditionLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        { agentIds: [], completeAgentIds: [], checkedInAgentIds: [] },
        undefined,
        'active'
      );

      expect(policy?.condition).toBeUndefined();
    });

    it('omits condition when shard rebalance is disabled, even with enrolled agents', async () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);

      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        testConfig,
        conditionLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        { agentIds: ['agent-a', 'agent-b'], checkedInAgentIds: ['agent-a', 'agent-b'] },
        undefined,
        'inactive'
      );

      expect(policy?.condition).toBeUndefined();
    });

    it('clears an existing pin when shard rebalance is disabled', async () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const existingCondition = agentIdCondition('agent-a');

      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        testConfig,
        conditionLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        { agentIds: ['agent-a', 'agent-b'], checkedInAgentIds: ['agent-a', 'agent-b'] },
        existingCondition,
        'inactive'
      );

      expect(policy?.condition).toBeNull();
    });

    it('preserves the classic payload when no scalable-location condition exists', async () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);

      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        testConfig,
        mockPrivateLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        { agentIds: ['agent-a'], checkedInAgentIds: ['agent-a'] }
      );

      expect(policy?.condition).toBeUndefined();
    });

    it('clears a scalable-location condition when the location switches back to classic', async () => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);

      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        testConfig,
        mockPrivateLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        undefined,
        undefined,
        undefined,
        agentIdCondition('agent-a')
      );

      expect(policy?.condition).toBeNull();
    });

    it('clears existing agent conditions when editing monitors without an Enterprise license', async () => {
      const policyId = 'testId-policyId';
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
        pluginsStart: {
          licensing: {
            getLicense: jest
              .fn()
              .mockResolvedValue(licenseMock.createLicense({ license: { type: 'platinum' } })),
          },
        },
      } as unknown as SyntheticsServerSetup);
      jest.spyOn(syntheticsPrivateLocation, 'getExistingPolicies').mockResolvedValue({
        policies: [{ id: policyId, condition: agentIdCondition('agent-a') }],
        allSpaces: new Set(['default']),
      });
      const bulkUpdate = jest
        .spyOn(PackagePolicyService.prototype, 'bulkUpdate')
        .mockResolvedValue([]);
      jest.spyOn(PackagePolicyService.prototype, 'bulkCreate').mockResolvedValue({
        created: [],
        failed: [],
      });
      jest.spyOn(PackagePolicyService.prototype, 'bulkDelete').mockResolvedValue(undefined);

      await syntheticsPrivateLocation.editMonitors(
        [{ config: testConfig, globalParams: {} }],
        [mockPrivateLocation],
        'default',
        []
      );

      expect(bulkUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          policiesToUpdate: [
            expect.objectContaining({
              id: policyId,
              condition: null,
            }),
          ],
        })
      );
    });

    it('stamps agent conditions when editing monitors onto a newly sharded location', async () => {
      const policyId = `testId-${conditionLocation.id}`;
      const listAgents = jest
        .fn()
        .mockResolvedValue({ agents: checkedInAgents('agent-a', 'agent-b'), total: 2 });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
      } as unknown as SyntheticsServerSetup);
      const config = { ...testConfig, locations: [conditionLocation] };
      jest.spyOn(syntheticsPrivateLocation, 'getExistingPolicies').mockResolvedValue({
        policies: [{ id: policyId }],
        allSpaces: new Set(['default']),
      });
      const bulkUpdate = jest
        .spyOn(PackagePolicyService.prototype, 'bulkUpdate')
        .mockResolvedValue([]);
      jest.spyOn(PackagePolicyService.prototype, 'bulkCreate').mockResolvedValue({
        created: [],
        failed: [],
      });
      jest.spyOn(PackagePolicyService.prototype, 'bulkDelete').mockResolvedValue(undefined);

      await syntheticsPrivateLocation.editMonitors(
        [{ config, globalParams: {} }],
        [conditionLocation],
        'default',
        []
      );

      expect(bulkUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          policiesToUpdate: [
            expect.objectContaining({
              id: policyId,
              condition: assignAgentById(testConfig.id, ['agent-a', 'agent-b'])?.condition,
            }),
          ],
        })
      );
    });

    it('does not stamp a sentinel condition when enabling sharding with no enrolled agents', async () => {
      const policyId = `testId-${conditionLocation.id}`;
      const listAgents = jest.fn().mockResolvedValue({ agents: [], total: 0 });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
      } as unknown as SyntheticsServerSetup);
      const config = { ...testConfig, locations: [conditionLocation] };
      jest.spyOn(syntheticsPrivateLocation, 'getExistingPolicies').mockResolvedValue({
        policies: [{ id: policyId }],
        allSpaces: new Set(['default']),
      });
      const bulkUpdate = jest
        .spyOn(PackagePolicyService.prototype, 'bulkUpdate')
        .mockResolvedValue([]);
      jest.spyOn(PackagePolicyService.prototype, 'bulkCreate').mockResolvedValue({
        created: [],
        failed: [],
      });
      jest.spyOn(PackagePolicyService.prototype, 'bulkDelete').mockResolvedValue(undefined);

      await syntheticsPrivateLocation.editMonitors(
        [{ config, globalParams: {} }],
        [conditionLocation],
        'default',
        []
      );

      const updated = bulkUpdate.mock.calls[0][0].policiesToUpdate[0];
      expect(updated.id).toBe(policyId);
      expect(updated.condition).toBeUndefined();
    });

    it('does not add a condition when shard rebalance is disabled in settings', async () => {
      const policyId = `testId-${conditionLocation.id}`;
      const listAgents = jest.fn().mockResolvedValue({ agents: [{ id: 'agent-a' }], total: 1 });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
        pluginsStart: {
          licensing: enterpriseLicensing,
          taskManager: {
            get: jest.fn().mockResolvedValue({
              state: { rebalancePrivateLocationShardsEnabled: false },
            }),
          },
        },
      } as unknown as SyntheticsServerSetup);
      const config = { ...testConfig, locations: [conditionLocation] };
      jest.spyOn(syntheticsPrivateLocation, 'getExistingPolicies').mockResolvedValue({
        policies: [{ id: policyId }],
        allSpaces: new Set(['default']),
      });
      const bulkUpdate = jest
        .spyOn(PackagePolicyService.prototype, 'bulkUpdate')
        .mockResolvedValue([]);
      jest.spyOn(PackagePolicyService.prototype, 'bulkCreate').mockResolvedValue({
        created: [],
        failed: [],
      });
      jest.spyOn(PackagePolicyService.prototype, 'bulkDelete').mockResolvedValue(undefined);

      await syntheticsPrivateLocation.editMonitors(
        [{ config, globalParams: {} }],
        [conditionLocation],
        'default',
        []
      );

      const updated = bulkUpdate.mock.calls[0][0].policiesToUpdate[0];
      expect(updated.id).toBe(policyId);
      expect(updated.condition).toBeUndefined();
      expect(listAgents).not.toHaveBeenCalled();
    });

    it('clears an existing pin on edit when shard rebalance is disabled in settings', async () => {
      const policyId = `testId-${conditionLocation.id}`;
      const existingCondition = agentIdCondition('agent-a');
      const listAgents = jest.fn().mockResolvedValue({
        agents: [{ id: 'agent-a' }, { id: 'agent-b' }],
        total: 2,
      });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
        pluginsStart: {
          licensing: enterpriseLicensing,
          taskManager: {
            get: jest.fn().mockResolvedValue({
              state: { rebalancePrivateLocationShardsEnabled: false },
            }),
          },
        },
      } as unknown as SyntheticsServerSetup);
      const config = { ...testConfig, locations: [conditionLocation] };
      jest.spyOn(syntheticsPrivateLocation, 'getExistingPolicies').mockResolvedValue({
        policies: [{ id: policyId, condition: existingCondition }],
        allSpaces: new Set(['default']),
      });
      const bulkUpdate = jest
        .spyOn(PackagePolicyService.prototype, 'bulkUpdate')
        .mockResolvedValue([]);
      jest.spyOn(PackagePolicyService.prototype, 'bulkCreate').mockResolvedValue({
        created: [],
        failed: [],
      });
      jest.spyOn(PackagePolicyService.prototype, 'bulkDelete').mockResolvedValue(undefined);

      await syntheticsPrivateLocation.editMonitors(
        [{ config, globalParams: {} }],
        [conditionLocation],
        'default',
        []
      );

      const updated = bulkUpdate.mock.calls[0][0].policiesToUpdate[0];
      expect(updated.condition).toBeNull();
      expect(listAgents).not.toHaveBeenCalled();
    });

    it('does not add a condition on create when shard rebalance is disabled in settings', async () => {
      const listAgents = jest.fn().mockResolvedValue({ agents: [{ id: 'agent-a' }], total: 1 });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
        pluginsStart: {
          licensing: enterpriseLicensing,
          taskManager: {
            get: jest.fn().mockResolvedValue({
              state: { rebalancePrivateLocationShardsEnabled: false },
            }),
          },
        },
      } as unknown as SyntheticsServerSetup);
      const bulkCreate = jest
        .spyOn(PackagePolicyService.prototype, 'bulkCreate')
        .mockResolvedValue({
          created: [],
          failed: [],
        });

      await syntheticsPrivateLocation.createPackagePolicies(
        [{ config: { ...testConfig, locations: [conditionLocation] }, globalParams: {} }],
        [conditionLocation],
        'default',
        []
      );

      const created = bulkCreate.mock.calls[0][0].newPolicies[0];
      expect(created.condition).toBeUndefined();
      expect(listAgents).not.toHaveBeenCalled();
    });

    it('resolves a scalable location once per batch and paginates its enrolled agents', async () => {
      // A full first page (matching the implementation's internal perPage) must
      // trigger a second request regardless of `total`, since `total` isn't
      // always trustworthy - see the pagination fix this test guards.
      const firstPage = Array.from({ length: 1000 }, (_, i) => ({ id: `agent-${i}` }));
      const listAgents = jest
        .fn()
        .mockResolvedValueOnce({ agents: firstPage, total: 1001 })
        .mockResolvedValueOnce({ agents: [{ id: 'agent-1000' }], total: 1001 });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
        },
      } as unknown as SyntheticsServerSetup);
      const getEnrolledAgentsByLocation = (
        syntheticsPrivateLocation as unknown as {
          getEnrolledAgentsByLocation: (
            locations: Array<{ id: string; agentPolicyId: string }>
          ) => Promise<Map<string, { agentIds: string[] }>>;
        }
      ).getEnrolledAgentsByLocation.bind(syntheticsPrivateLocation);

      const result = await getEnrolledAgentsByLocation([
        { id: 'condition-location', agentPolicyId: 'single-agent-policy' },
        { id: 'condition-location', agentPolicyId: 'single-agent-policy' },
      ]);

      expect(listAgents).toHaveBeenCalledTimes(2);
      const agentIds = result.get('condition-location')?.agentIds ?? [];
      expect(agentIds).toHaveLength(1001);
      expect(agentIds).toEqual(expect.arrayContaining(['agent-0', 'agent-999', 'agent-1000']));
    });

    it('records complete agent ids separately from enrolled agents', async () => {
      const listAgents = jest.fn().mockResolvedValue({
        agents: [
          { id: 'basic', local_metadata: { elastic: { agent: { complete: false } } } },
          { id: 'complete', local_metadata: { elastic: { agent: { complete: true } } } },
          { id: 'missing-flag' },
        ],
        total: 3,
      });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
        },
      } as unknown as SyntheticsServerSetup);
      const getEnrolledAgentsByLocation = (
        syntheticsPrivateLocation as unknown as {
          getEnrolledAgentsByLocation: (
            locations: Array<{ id: string; agentPolicyId: string }>
          ) => Promise<Map<string, { agentIds: string[]; completeAgentIds: string[] }>>;
        }
      ).getEnrolledAgentsByLocation.bind(syntheticsPrivateLocation);

      const result = await getEnrolledAgentsByLocation([
        { id: 'condition-location', agentPolicyId: 'single-agent-policy' },
      ]);

      expect(result.get('condition-location')).toEqual({
        agentIds: ['basic', 'complete', 'missing-flag'],
        completeAgentIds: ['complete'],
        checkedInAgentIds: [],
      });
    });

    it('escapes quotes in the agent policy id before building the agents kuery', async () => {
      const listAgents = jest.fn().mockResolvedValue({ agents: [], total: 0 });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
        },
      } as unknown as SyntheticsServerSetup);
      const getEnrolledAgentsByLocation = (
        syntheticsPrivateLocation as unknown as {
          getEnrolledAgentsByLocation: (
            locations: Array<{ id: string; agentPolicyId: string }>
          ) => Promise<Map<string, { agentIds: string[] }>>;
        }
      ).getEnrolledAgentsByLocation.bind(syntheticsPrivateLocation);

      await getEnrolledAgentsByLocation([
        {
          id: 'condition-location',
          agentPolicyId: `agent-policy" or true or "`,
        },
      ]);

      expect(listAgents).toHaveBeenCalledWith(
        expect.objectContaining({
          kuery: `(policy_base_id:"agent-policy\\" or true or \\"" or (policy_id:"agent-policy\\" or true or \\"" and not policy_base_id:*))`,
        })
      );
    });
    it('does not resolve agents for private locations unused by monitor creation', async () => {
      const listAgents = jest.fn().mockResolvedValue({ agents: [], total: 0 });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
      } as unknown as SyntheticsServerSetup);
      jest.spyOn(PackagePolicyService.prototype, 'bulkCreate').mockResolvedValue({
        created: [],
        failed: [],
      });

      await syntheticsPrivateLocation.createPackagePolicies(
        [{ config: testConfig, globalParams: {} }],
        [mockPrivateLocation, conditionLocation],
        'default',
        []
      );

      expect(listAgents).toHaveBeenCalledTimes(1);
      expect(listAgents).toHaveBeenCalledWith(
        expect.objectContaining({
          kuery: '(policy_base_id:"policyId" or (policy_id:"policyId" and not policy_base_id:*))',
        })
      );
    });

    it('does not resolve agents for private locations unused by monitor edits', async () => {
      const listAgents = jest.fn().mockResolvedValue({ agents: [], total: 0 });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
      } as unknown as SyntheticsServerSetup);
      jest.spyOn(syntheticsPrivateLocation, 'getExistingPolicies').mockResolvedValue({
        policies: [],
        allSpaces: new Set(['default']),
      });
      jest.spyOn(PackagePolicyService.prototype, 'bulkCreate').mockResolvedValue({
        created: [],
        failed: [],
      });
      jest.spyOn(PackagePolicyService.prototype, 'bulkUpdate').mockResolvedValue([]);
      jest.spyOn(PackagePolicyService.prototype, 'bulkDelete').mockResolvedValue(undefined);

      await syntheticsPrivateLocation.editMonitors(
        [{ config: testConfig, globalParams: {} }],
        [mockPrivateLocation, conditionLocation],
        'default',
        []
      );

      expect(listAgents).toHaveBeenCalledTimes(1);
      expect(listAgents).toHaveBeenCalledWith(
        expect.objectContaining({
          kuery: '(policy_base_id:"policyId" or (policy_id:"policyId" and not policy_base_id:*))',
        })
      );
    });

    it('uses an enrolled agent condition when inspecting a scalable location', async () => {
      const listAgents = jest
        .fn()
        .mockResolvedValue({ agents: checkedInAgents('agent-a', 'agent-b'), total: 2 });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
      } as unknown as SyntheticsServerSetup);
      const inspect = jest
        .spyOn(PackagePolicyService.prototype, 'inspect')
        .mockResolvedValue(testMonitorPolicy);

      await syntheticsPrivateLocation.inspectPackagePolicy({
        privateConfig: {
          config: { ...testConfig, locations: [conditionLocation] },
          globalParams: {},
        },
        allPrivateLocations: [conditionLocation],
        maintenanceWindows: [],
        spaceId: 'default',
      });

      expect(inspect).toHaveBeenCalledWith(
        expect.objectContaining({
          packagePolicy: expect.objectContaining({
            condition: assignAgentById(testConfig.id, ['agent-a', 'agent-b'])?.condition,
          }),
        })
      );
    });

    it.each([
      ['enterprise', assignAgentById('testId', ['agent-a', 'agent-b'])?.condition],
      ['trial', assignAgentById('testId', ['agent-a', 'agent-b'])?.condition],
      ['platinum', undefined],
      ['basic', undefined],
    ] as const)('with a %s license, sets the create condition to %s', async (type, expected) => {
      const listAgents = jest
        .fn()
        .mockResolvedValue({ agents: checkedInAgents('agent-a', 'agent-b'), total: 2 });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
        pluginsStart: {
          taskManager: { get: jest.fn().mockResolvedValue({ state: {} }) },
          licensing: {
            getLicense: jest
              .fn()
              .mockResolvedValue(licenseMock.createLicense({ license: { type } })),
          },
        },
      } as unknown as SyntheticsServerSetup);
      const bulkCreate = jest
        .spyOn(PackagePolicyService.prototype, 'bulkCreate')
        .mockResolvedValue({ created: [], failed: [] });

      await syntheticsPrivateLocation.createPackagePolicies(
        [{ config: testConfig, globalParams: {} }],
        [mockPrivateLocation],
        'default',
        []
      );

      expect(bulkCreate.mock.calls[0][0].newPolicies[0].condition).toBe(expected);
    });

    it('omits condition when inspecting while shard rebalance is disabled', async () => {
      const listAgents = jest.fn().mockResolvedValue({ agents: [{ id: 'agent-a' }], total: 1 });
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: { asInternalUser: { listAgents } },
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
        pluginsStart: {
          licensing: enterpriseLicensing,
          taskManager: {
            get: jest.fn().mockResolvedValue({
              state: { rebalancePrivateLocationShardsEnabled: false },
            }),
          },
        },
      } as unknown as SyntheticsServerSetup);
      const inspect = jest
        .spyOn(PackagePolicyService.prototype, 'inspect')
        .mockResolvedValue(testMonitorPolicy);

      await syntheticsPrivateLocation.inspectPackagePolicy({
        privateConfig: {
          config: { ...testConfig, locations: [conditionLocation] },
          globalParams: {},
        },
        allPrivateLocations: [conditionLocation],
        maintenanceWindows: [],
        spaceId: 'default',
      });

      expect(inspect.mock.calls[0][0].packagePolicy.condition).toBeUndefined();
      expect(listAgents).not.toHaveBeenCalled();
    });

    it('clears agent pins on every private location, listing each agent policy once', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([
        { id: 'loc-1', agentPolicyId: 'ap-1' },
        { id: 'loc-2', agentPolicyId: 'ap-1' },
        { id: 'loc-3', agentPolicyId: 'ap-2' },
      ] as never);
      const listByAgentPolicy = jest
        .spyOn(PackagePolicyService.prototype, 'listByAgentPolicy')
        .mockResolvedValueOnce([
          {
            id: 'm1-loc-1',
            condition: agentIdCondition('agent-a'),
            spaceIds: ['default'],
            version: 'WzAsMV0=',
            revision: 1,
          },
          { id: 'm2-loc-1', spaceIds: ['default'], version: 'WzAsMV0=', revision: 1 },
        ] as never)
        .mockResolvedValueOnce([]);
      const bulkUpdateInSpace = jest
        .spyOn(PackagePolicyService.prototype, 'bulkUpdateInSpace')
        .mockResolvedValue([]);

      const result = await new SyntheticsPrivateLocation(serverMock).clearShardConditions();

      expect(listByAgentPolicy).toHaveBeenCalledTimes(2);
      expect(listByAgentPolicy).toHaveBeenCalledWith({ agentPolicyId: 'ap-1' });
      expect(listByAgentPolicy).toHaveBeenCalledWith({ agentPolicyId: 'ap-2' });
      expect(bulkUpdateInSpace).toHaveBeenCalledWith({
        spaceId: 'default',
        policiesToUpdate: [
          expect.objectContaining({
            update: expect.objectContaining({
              id: 'm1-loc-1',
              attributes: expect.objectContaining({ condition: null }),
            }),
          }),
        ],
      });
      expect(result.cleared).toBe(1);
      expect(result.failed).toBe(0);
    });
  });

  describe('single-agent locations', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    // In-memory package policies, so consecutive rebalance runs see their own writes.
    const fakeLocation = (conditions: Record<string, string | undefined>) => {
      const byId = new Map(
        Object.entries(conditions).map(([id, condition]) => [
          id,
          {
            id,
            condition,
            spaceIds: ['default'],
            version: 'WzAsMV0=',
            revision: 1,
            name: id,
            policy_ids: ['ap-1'],
            inputs: [{ type: 'synthetics/http', enabled: true }],
          },
        ])
      );
      jest
        .spyOn(PackagePolicyService.prototype, 'listByAgentPolicy')
        .mockImplementation(async () => [...byId.values()].map((policy) => ({ ...policy })));
      jest
        .spyOn(PackagePolicyService.prototype, 'bulkUpdateInSpace')
        .mockImplementation(async ({ policiesToUpdate }) => {
          for (const { update } of policiesToUpdate) {
            const policy = byId.get(update.id);
            if (policy) {
              byId.set(update.id, {
                ...policy,
                condition: update.attributes.condition ?? undefined,
              });
            }
          }
          return [];
        });
      return () =>
        Object.fromEntries(
          [...byId].map(([id, { condition }]) => [id, agentIdFromCondition(condition)])
        );
    };

    const rebalance = (healthyAgentIds: string[]) =>
      new SyntheticsPrivateLocation(serverMock).rebalanceShards({
        location: { id: 'loc-1', agentPolicyId: 'ap-1' },
        healthyAgentIds,
        browserAgentIds: [],
        // What the rebalance task passes: first pins only with 2+ healthy agents.
        allowFirstPins: healthyAgentIds.length > 1,
        signal: new AbortController().signal,
      });

    it('leaves a location with one agent unpinned', async () => {
      const pins = fakeLocation({ 'm1-loc-1': undefined, 'm2-loc-1': undefined });

      const result = await rebalance(['agent-a']);

      expect(pins()).toEqual({ 'm1-loc-1': undefined, 'm2-loc-1': undefined });
      expect(result.newlyPinned).toBe(0);
    });

    it('pins the location once a second agent is healthy', async () => {
      const pins = fakeLocation({ 'm1-loc-1': undefined, 'm2-loc-1': undefined });

      const result = await rebalance(['agent-a', 'agent-b']);

      expect(Object.values(pins())).not.toContain(undefined);
      expect(result.newlyPinned).toBe(2);
    });

    it('moves every pin to the survivor after failover to one agent, unpinning nothing', async () => {
      const pins = fakeLocation({
        'm1-loc-1': agentIdCondition('agent-a'),
        'm2-loc-1': agentIdCondition('agent-b'),
        // Created while only one agent was checked in, so left unpinned.
        'm3-loc-1': undefined,
      });

      await rebalance(['agent-a']);

      expect(pins()).toEqual({
        'm1-loc-1': 'agent-a',
        'm2-loc-1': 'agent-a',
        'm3-loc-1': 'agent-a',
      });
    });

    it('goes from unpinned to pinned at most once with a flapping second agent', async () => {
      const pins = fakeLocation({ 'm1-loc-1': undefined, 'm2-loc-1': undefined });

      const newlyPinned: number[] = [];
      for (const healthy of [['agent-a', 'agent-b'], ['agent-a'], ['agent-a', 'agent-b']]) {
        newlyPinned.push((await rebalance(healthy)).newlyPinned);
        expect(Object.values(pins())).not.toContain(undefined);
      }

      expect(newlyPinned).toEqual([2, 0, 0]);
    });

    it('keeps a never-pinned location unpinned when its only agent is recreated', async () => {
      // The old agent is offline, so the new one is the only healthy agent.
      const pins = fakeLocation({ 'm1-loc-1': undefined, 'm2-loc-1': undefined });

      await rebalance(['new-agent']);

      expect(pins()).toEqual({ 'm1-loc-1': undefined, 'm2-loc-1': undefined });
    });

    it('moves every pin to the recreated agent on a pinned location', async () => {
      const pins = fakeLocation({
        'm1-loc-1': agentIdCondition('old-agent'),
        'm2-loc-1': agentIdCondition('old-agent'),
      });

      await rebalance(['new-agent']);

      expect(pins()).toEqual({ 'm1-loc-1': 'new-agent', 'm2-loc-1': 'new-agent' });
    });
  });

  describe('editMonitors with an unusable Vault reference', () => {
    const locationA = {
      id: 'loc-a',
      label: 'Location A',
      agentPolicyId: 'agent-policy-a',
      isServiceManaged: false,
    } as unknown as PrivateLocationAttributes;
    const locationB = {
      id: 'loc-b',
      label: 'Location B',
      agentPolicyId: 'agent-policy-b',
      isServiceManaged: false,
    } as unknown as PrivateLocationAttributes;

    const templateWithSecretStores = {
      ...testMonitorPolicy,
      inputs: testMonitorPolicy.inputs.map((input) =>
        input.type === 'synthetics/http'
          ? {
              ...input,
              streams: input.streams.map((stream) => ({
                ...stream,
                vars: { ...stream.vars, secret_stores: { type: 'text', value: null } },
              })),
            }
          : input
      ),
    };

    const vaultConnection: HeartbeatVaultConfig = {
      type: 'vault',
      name: 'prod',
      address: 'https://vault.example.com',
      auth: { token: 'token' },
    };

    const okConfig = { ...testConfig, id: 'ok', locations: [locationA] } as HeartbeatConfig;
    const badConfig = {
      ...testConfig,
      id: 'bad',
      password: 'vault://missing@secret/path#field',
      locations: [locationA],
    } as unknown as HeartbeatConfig;

    const setup = ({
      template = templateWithSecretStores,
      delivery = { secretConnections: [], secretStorageEnabled: true },
      existingPolicies = [],
    }: {
      template?: typeof templateWithSecretStores;
      delivery?: { secretConnections: HeartbeatVaultConfig[]; secretStorageEnabled: boolean };
      existingPolicies?: Array<{ id: string }>;
    } = {}) => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(template),
          },
        },
        pluginsStart: {
          licensing: { getLicense: jest.fn().mockRejectedValue(new Error('es unavailable')) },
        },
      } as unknown as SyntheticsServerSetup);
      jest
        .spyOn(getSecretConnectionModule, 'getSecretConnectionDelivery')
        .mockResolvedValue(delivery);
      jest.spyOn(syntheticsPrivateLocation, 'getExistingPolicies').mockResolvedValue({
        policies: existingPolicies,
        allSpaces: new Set(['default']),
      } as never);
      const bulkCreate = jest
        .spyOn(PackagePolicyService.prototype, 'bulkCreate')
        .mockResolvedValue({ created: [], failed: [] });
      jest.spyOn(PackagePolicyService.prototype, 'bulkUpdate').mockResolvedValue([]);
      const bulkDelete = jest
        .spyOn(PackagePolicyService.prototype, 'bulkDelete')
        .mockResolvedValue(undefined);
      return { syntheticsPrivateLocation, bulkCreate, bulkDelete };
    };

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it.each([
      [
        'a connection that is not configured',
        {},
        /references Vault connection "missing", which is not configured/,
      ],
      [
        'Fleet secret storage being disabled',
        {
          delivery: { secretConnections: [vaultConnection], secretStorageEnabled: false },
        },
        VAULT_SECRET_STORAGE_DISABLED_MESSAGE,
      ],
      [
        'a package without secret_stores',
        {
          template: testMonitorPolicy as unknown as typeof templateWithSecretStores,
          delivery: { secretConnections: [vaultConnection], secretStorageEnabled: true },
        },
        VAULT_PACKAGE_UPGRADE_MESSAGE,
      ],
    ])(
      'reports %s per monitor and still syncs the rest of the batch',
      async (_label, options, expectedMessage) => {
        const { syntheticsPrivateLocation, bulkCreate } = setup(options);

        const { failedUpdates } = await syntheticsPrivateLocation.editMonitors(
          [
            { config: okConfig, globalParams: {} },
            { config: badConfig, globalParams: {} },
          ],
          [locationA],
          'default',
          []
        );

        expect(bulkCreate.mock.calls[0][0].newPolicies.map(({ id }) => id)).toEqual(['ok-loc-a']);
        expect(failedUpdates).toHaveLength(1);
        expect(failedUpdates[0].config?.id).toBe('bad');
        expect(failedUpdates[0].error).toBeInstanceOf(SecretConnectionError);
        expect(failedUpdates[0].error?.message).toMatch(expectedMessage);
      }
    );

    it("applies none of a failed monitor's policy changes, including removed locations", async () => {
      const staleLocationPolicyId = 'bad-loc-b';
      const { syntheticsPrivateLocation, bulkCreate, bulkDelete } = setup({
        existingPolicies: [{ id: staleLocationPolicyId }],
      });

      const { failedUpdates } = await syntheticsPrivateLocation.editMonitors(
        [{ config: badConfig, globalParams: {} }],
        [locationB, locationA],
        'default',
        []
      );

      expect(failedUpdates.map(({ config }) => config?.id)).toEqual(['bad']);
      expect(bulkCreate.mock.calls[0][0].newPolicies).toEqual([]);
      expect(bulkDelete.mock.calls[0][0].policyIdsToDelete).toEqual([]);
    });

    it('keeps legacy policies when creating their new-format replacement fails', async () => {
      const secondOkConfig = { ...okConfig, id: 'ok-2', name: 'ok-2' };
      const { syntheticsPrivateLocation, bulkCreate, bulkDelete } = setup({
        existingPolicies: [{ id: 'ok-loc-a-default' }, { id: 'ok-2-loc-a-default' }],
      });
      bulkCreate.mockResolvedValueOnce({
        created: [{ id: 'ok-2-loc-a' } as never],
        failed: [{ packagePolicy: { id: 'ok-loc-a' } as never, error: new Error('fleet error') }],
      });

      const { failedCreates } = await syntheticsPrivateLocation.editMonitors(
        [
          { config: okConfig, globalParams: {} },
          { config: secondOkConfig, globalParams: {} },
        ],
        [locationA],
        'default',
        []
      );

      expect(failedCreates).toHaveLength(1);
      expect(bulkDelete.mock.calls[0][0].policyIdsToDelete).toEqual(['ok-2-loc-a-default']);
    });

    it('reports a monitor once when it fails in several locations', async () => {
      const { syntheticsPrivateLocation } = setup();

      const { failedUpdates } = await syntheticsPrivateLocation.editMonitors(
        [{ config: { ...badConfig, locations: [locationA, locationB] }, globalParams: {} }],
        [locationA, locationB],
        'default',
        []
      );

      expect(failedUpdates).toHaveLength(1);
    });
  });

  describe('generateNewPolicy test-now policy name', () => {
    it.each([
      [MonitorTypeEnum.BROWSER, BROWSER_TEST_NOW_RUN],
      [MonitorTypeEnum.API, BROWSER_TEST_NOW_RUN],
      [MonitorTypeEnum.HTTP, LIGHTWEIGHT_TEST_NOW_RUN],
    ] as const)('names %s test-now policies %s', async (type, expectedName) => {
      const syntheticsPrivateLocation = new SyntheticsPrivateLocation(serverMock);
      const policy = await syntheticsPrivateLocation.generateNewPolicy(
        { ...testConfig, type },
        mockPrivateLocation,
        testMonitorPolicy,
        'default',
        {},
        [],
        'test-run-id'
      );

      expect(policy?.name).toBe(expectedName);
    });
  });

  describe('Test Now clean up', () => {
    const makePrivateLocation = () =>
      new SyntheticsPrivateLocation({
        ...serverMock,
        fleet: {
          ...serverMock.fleet,
          agentService: {
            asInternalUser: { listAgents: jest.fn().mockResolvedValue({ agents: [], total: 0 }) },
          },
          packagePolicyService: {
            ...serverMock.fleet.packagePolicyService,
            buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
          },
        },
      } as unknown as SyntheticsServerSetup);

    beforeEach(() => {
      (scheduleTestNowCleanUp as jest.Mock).mockClear();
    });

    it('hands the run-once policies it created to the Test Now clean up', async () => {
      const created = [{ id: 'tn-1', name: BROWSER_TEST_NOW_RUN }];
      jest
        .spyOn(PackagePolicyService.prototype, 'bulkCreate')
        .mockResolvedValue({ created, failed: [] } as any);

      await makePrivateLocation().createPackagePolicies(
        [{ config: testConfig, globalParams: {} }],
        [mockPrivateLocation],
        'default',
        [],
        'test-run-id',
        true
      );

      expect(scheduleTestNowCleanUp).toHaveBeenCalledWith(expect.anything(), created);
    });

    it('does not schedule a Test Now clean up for a regular monitor create', async () => {
      jest
        .spyOn(PackagePolicyService.prototype, 'bulkCreate')
        .mockResolvedValue({ created: [{ id: 'm1-loc1' }], failed: [] } as any);

      await makePrivateLocation().createPackagePolicies(
        [{ config: testConfig, globalParams: {} }],
        [mockPrivateLocation],
        'default',
        []
      );

      expect(scheduleTestNowCleanUp).not.toHaveBeenCalled();
    });

    describe('browser test run without a complete agent', () => {
      const getBrowserConfig = () =>
        ({
          ...dummyBrowserConfig,
          id: 'browser-id',
          locations: [mockPrivateLocation],
        }) as unknown as HeartbeatConfig;
      const makeLocation = (agents: unknown[], { shardingOff = false } = {}) =>
        new SyntheticsPrivateLocation({
          ...serverMock,
          ...(shardingOff && {
            pluginsStart: {
              licensing: enterpriseLicensing,
              taskManager: {
                get: jest.fn().mockResolvedValue({
                  state: { rebalancePrivateLocationShardsEnabled: false },
                }),
              },
            },
          }),
          fleet: {
            ...serverMock.fleet,
            agentService: {
              asInternalUser: {
                listAgents: jest.fn().mockResolvedValue({ agents, total: agents.length }),
              },
            },
            packagePolicyService: {
              ...serverMock.fleet.packagePolicyService,
              buildPackagePolicyFromPackage: jest.fn().mockResolvedValue(testMonitorPolicy),
            },
          },
        } as unknown as SyntheticsServerSetup);

      it('reports a location error instead of creating an unassigned policy', async () => {
        const bulkCreate = jest.spyOn(PackagePolicyService.prototype, 'bulkCreate');
        bulkCreate.mockClear();

        const result = await makeLocation([{ id: 'basic' }]).createPackagePolicies(
          [{ config: getBrowserConfig(), globalParams: {} }],
          [mockPrivateLocation],
          'default',
          [],
          'test-run-id'
        );

        expect(bulkCreate).not.toHaveBeenCalled();
        expect(result).toEqual({
          created: [],
          failed: [],
          errors: [
            {
              locationId: mockPrivateLocation.id,
              error: {
                reason: expect.stringContaining(mockPrivateLocation.label),
                status: 400,
              },
            },
          ],
        });
      });

      it('reports the location error when sharding is off', async () => {
        const bulkCreate = jest.spyOn(PackagePolicyService.prototype, 'bulkCreate');
        bulkCreate.mockClear();

        const result = await makeLocation([{ id: 'basic' }], {
          shardingOff: true,
        }).createPackagePolicies(
          [{ config: getBrowserConfig(), globalParams: {} }],
          [mockPrivateLocation],
          'default',
          [],
          'test-run-id'
        );

        expect(bulkCreate).not.toHaveBeenCalled();
        expect(result.errors).toEqual([
          expect.objectContaining({ locationId: mockPrivateLocation.id }),
        ]);
      });

      it('runs the test when sharding is off and a complete agent is enrolled', async () => {
        const created = [{ id: 'tn-1', name: BROWSER_TEST_NOW_RUN }];
        jest
          .spyOn(PackagePolicyService.prototype, 'bulkCreate')
          .mockResolvedValue({ created, failed: [] } as any);

        const result = await makeLocation(
          [{ id: 'complete', local_metadata: { elastic: { agent: { complete: true } } } }],
          { shardingOff: true }
        ).createPackagePolicies(
          [{ config: getBrowserConfig(), globalParams: {} }],
          [mockPrivateLocation],
          'default',
          [],
          'test-run-id'
        );

        expect(result.errors).toBeUndefined();
        expect(result.created).toBe(created);
      });

      it('creates the test policy when a complete agent is enrolled', async () => {
        const created = [{ id: 'tn-1', name: BROWSER_TEST_NOW_RUN }];
        jest
          .spyOn(PackagePolicyService.prototype, 'bulkCreate')
          .mockResolvedValue({ created, failed: [] } as any);

        const result = await makeLocation([
          { id: 'complete', local_metadata: { elastic: { agent: { complete: true } } } },
        ]).createPackagePolicies(
          [{ config: getBrowserConfig(), globalParams: {} }],
          [mockPrivateLocation],
          'default',
          [],
          'test-run-id'
        );

        expect(result.errors).toBeUndefined();
        expect(result.created).toBe(created);
      });

      it('keeps a regular browser monitor create unassigned instead of failing', async () => {
        jest
          .spyOn(PackagePolicyService.prototype, 'bulkCreate')
          .mockResolvedValue({ created: [{ id: 'm1-loc1' }], failed: [] } as any);

        const result = await makeLocation([{ id: 'basic' }]).createPackagePolicies(
          [{ config: getBrowserConfig(), globalParams: {} }],
          [mockPrivateLocation],
          'default',
          []
        );

        expect(result.errors).toBeUndefined();
      });
    });
  });

  it('formats monitors stream properly', () => {
    const expectedInlineSource = Buffer.from(
      handleMultilineStringFormatter(dummyBrowserConfig['source.inline.script'] as string)
    ).toString('base64');
    const test = formatSyntheticsPolicy(
      testMonitorPolicy,
      MonitorTypeEnum.BROWSER,
      dummyBrowserConfig,
      {},
      []
    );

    expect(test.formattedPolicy.inputs[0].streams[1]).toStrictEqual({
      data_stream: {
        dataset: 'browser',
        type: 'synthetics',
      },
      enabled: true,
      vars: {
        __ui: {
          type: 'yaml',
          value: null,
        },
        config_id: {
          type: 'text',
          value: '75cdd125-5b62-4459-870c-46f59bf37e89',
        },
        enabled: {
          type: 'bool',
          value: true,
        },
        'filter_journeys.match': {
          type: 'text',
          value: null,
        },
        'filter_journeys.tags': {
          type: 'yaml',
          value: null,
        },
        ignore_https_errors: {
          type: 'bool',
          value: false,
        },
        certificate_error_spki_allowlist: {
          type: 'yaml',
          value: null,
        },
        location_name: {
          type: 'text',
          value: 'Fleet managed',
        },
        name: {
          type: 'text',
          value: '"Browser monitor"',
        },
        params: {
          type: 'yaml',
          value: '',
        },
        run_once: {
          type: 'bool',
          value: false,
        },
        schedule: {
          type: 'text',
          value: '"@every 10m"',
        },
        screenshots: {
          type: 'text',
          value: null,
        },
        'service.name': {
          type: 'text',
          value: '"test service"',
        },
        'source.inline.script': {
          type: 'yaml',
          value: expectedInlineSource,
        },
        'source.inline.encoding': {
          type: 'text',
          value: 'base64',
        },
        synthetics_args: {
          type: 'text',
          value: null,
        },
        tags: {
          type: 'yaml',
          value: null,
        },
        'throttling.config': {
          type: 'text',
          value: JSON.stringify({ download: 5, upload: 3, latency: 20 }),
        },
        timeout: {
          type: 'text',
          value: null,
        },
        type: {
          type: 'text',
          value: 'browser',
        },
      },
    });
  });

  it('formats browser timeout for private locations', () => {
    const test = formatSyntheticsPolicy(
      testMonitorPolicy,
      MonitorTypeEnum.BROWSER,
      {
        ...dummyBrowserConfig,
        timeout: '60',
      },
      {},
      []
    );

    expect(test.formattedPolicy.inputs[0].streams[1].vars?.timeout).toStrictEqual({
      type: 'text',
      value: '30s',
    });
  });
});

const dummyBrowserConfig: Partial<MonitorFields> & {
  id: string;
  fields: Record<string, string | boolean>;
  fields_under_root: boolean;
} = {
  type: MonitorTypeEnum.BROWSER,
  enabled: true,
  schedule: { unit: ScheduleUnit.MINUTES, number: '10' },
  'service.name': 'test service',
  tags: [],
  timeout: null,
  name: 'Browser monitor',
  locations: [{ isServiceManaged: false, id: '1', label: 'Fleet managed' }],
  namespace: 'default',
  origin: SourceType.UI,
  journey_id: '',
  project_id: '',
  playwright_options: '',
  __ui: {
    script_source: { is_generated_script: false, file_name: '' },
    is_tls_enabled: true,
  },
  params: '',
  'url.port': 443,
  'source.inline.script':
    "step('Go to https://www.elastic.co/', async () => {\n  await page.goto('https://www.elastic.co/');\n});",
  'source.project.content': '',
  urls: 'https://www.elastic.co/',
  screenshots: 'on',
  synthetics_args: [],
  'filter_journeys.match': '',
  'filter_journeys.tags': [],
  ignore_https_errors: false,
  certificate_error_spki_allowlist: [],
  throttling: { value: { download: '5', upload: '3', latency: '20' }, label: 'test', id: 'test' },
  id: '75cdd125-5b62-4459-870c-46f59bf37e89',
  config_id: '75cdd125-5b62-4459-870c-46f59bf37e89',
  fields: { config_id: '75cdd125-5b62-4459-870c-46f59bf37e89', run_once: true },
  fields_under_root: true,
  max_redirects: '0',
};
