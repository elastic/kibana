/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { mockEncryptedSO } from '../synthetics_service/utils/mocks';
import { DeployPrivateLocationMonitors } from './deploy_private_location_monitors';
import type { SyntheticsServerSetup } from '../types';
import { MonitorConfigRepository } from '../services/monitor_config_repository';

jest.mock('../services/monitor_config_repository');

const mockSoClient = savedObjectsRepositoryMock.create();
const mockEncryptedSo = mockEncryptedSO();
const mockLogger = loggerMock.create();

const mockSyntheticsMonitorClient: any = {
  getSyntheticsParams: jest.fn().mockResolvedValue({}),
  getMaintenanceWindows: jest.fn().mockResolvedValue([]),
};

const mockServerSetup = {
  fleet: {
    runWithCache: (fn: any) => fn(),
  },
  pluginsStart: {
    encryptedSavedObjects: mockEncryptedSo,
  },
  basePath: {
    publicBaseUrl: 'https://localhost:5601',
  },
  logger: mockLogger,
} as unknown as SyntheticsServerSetup;

describe('DeployPrivateLocationMonitors.getAllMonitorConfigs', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should call MonitorConfigRepository.findDecryptedMonitors with filter when privateLocationId provided', async () => {
    const monitorsMock = [
      {
        id: 'm1',
        namespaces: ['space1'],
        attributes: { locations: [], schedule: {} },
      },
    ];
    // Mock MonitorConfigRepository implementation
    (MonitorConfigRepository as unknown as jest.Mock).mockImplementation(() => {
      return {
        findDecryptedMonitors: jest.fn().mockResolvedValue(monitorsMock),
      };
    });

    const deployer = new DeployPrivateLocationMonitors(
      mockServerSetup,
      mockSyntheticsMonitorClient
    );
    const privateLocationId = 'pl-123';
    const res = await deployer.getAllMonitorConfigs({
      soClient: mockSoClient as any,
      encryptedSavedObjects: mockEncryptedSo,
      spaceId: 'space1',
      privateLocationId,
    });

    // Ensure MonitorConfigRepository was constructed and its finder was called with filter containing the privateLocationId
    expect(MonitorConfigRepository).toHaveBeenCalledWith(mockSoClient, mockEncryptedSo.getClient());
    const repoInstance = (MonitorConfigRepository as unknown as jest.Mock).mock.results[0].value;
    expect(repoInstance.findDecryptedMonitors).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceId: 'space1',
        filter: expect.stringContaining(`locations.id:"${privateLocationId}"`),
      })
    );

    // verify returned structure contains expected keys
    expect(res).toHaveProperty('configsBySpaces');
    expect(res).toHaveProperty('maintenanceWindows');
  });
});

describe('DeployPrivateLocationMonitors failed-create handling', () => {
  const privateLocations = [{ id: 'pl-1', label: 'Private Location 1' }] as any;

  const monitorSo = (id: string) => ({
    id,
    type: 'synthetics-monitor',
    namespaces: ['space1'],
    attributes: { maintenance_windows: ['mw-gone', 'mw-keep'] },
  });

  const buildDeployer = ({
    pages,
    editMonitors,
    scheduleRevisionBumps = jest.fn().mockResolvedValue(undefined),
  }: {
    pages: string[][];
    editMonitors: jest.Mock;
    scheduleRevisionBumps?: jest.Mock;
  }) => {
    const close = jest.fn().mockResolvedValue(undefined);
    // one finder per maintenance window; monitor ids are unique per finder because
    // the production code skips monitors already handled for an earlier window
    let finderCount = 0;
    const encryptedClient = {
      createPointInTimeFinderDecryptedAsInternalUser: jest.fn().mockImplementation(() => {
        const finderId = finderCount++;
        return Promise.resolve({
          find: () =>
            (async function* () {
              for (const page of pages) {
                yield { saved_objects: page.map((id) => monitorSo(`${id}-${finderId}`)) };
              }
            })(),
          close,
        });
      }),
    };

    const serverSetup = {
      ...mockServerSetup,
      pluginsStart: { encryptedSavedObjects: { getClient: () => encryptedClient } },
    } as unknown as SyntheticsServerSetup;

    const deployer = new DeployPrivateLocationMonitors(serverSetup, {
      ...mockSyntheticsMonitorClient,
      privateLocationAPI: { editMonitors, scheduleRevisionBumps },
    } as any);

    // keep the test focused on the failed-create control flow, not on monitor formatting
    jest.spyOn(deployer, 'mixParamsWithMonitors').mockImplementation((monitors: any) => ({
      configsBySpaces: { space1: monitors.map((config: any) => ({ config, globalParams: {} })) },
      monitorSpaceIds: new Set(['space1']),
    }));
    jest
      .spyOn(deployer, 'parseLocations')
      .mockReturnValue({ privateLocations, publicLocations: [] } as any);

    return { deployer, close, editMonitors, scheduleRevisionBumps };
  };

  const withFailedCreates = { failedUpdates: [], failedCreates: [{ packagePolicy: { id: 'p1' } }] };
  const withoutFailures = { failedUpdates: [], failedCreates: [] };

  beforeEach(() => {
    jest.clearAllMocks();
    mockSoClient.bulkUpdate.mockResolvedValue({ saved_objects: [] } as any);
  });

  describe('syncAllPackagePolicies', () => {
    it('reports failed creates to the caller instead of throwing', async () => {
      const editMonitors = jest.fn().mockResolvedValue(withFailedCreates);
      const { deployer } = buildDeployer({ pages: [], editMonitors });

      jest.spyOn(deployer, 'getAllMonitorConfigs').mockResolvedValue({
        configsBySpaces: { space1: [{ config: { id: 'm1' }, globalParams: {} }] },
        monitorSpaceIds: new Set(['space1']),
        maintenanceWindows: [],
      } as any);

      await expect(
        deployer.syncAllPackagePolicies({
          allPrivateLocations: privateLocations,
          soClient: mockSoClient as any,
          encryptedSavedObjects: mockEncryptedSo,
        })
      ).resolves.toEqual({ failedCreatesBySpace: [{ spaceId: 'space1', count: 1 }] });
    });

    it('reports no failures when every create succeeds', async () => {
      const editMonitors = jest.fn().mockResolvedValue(withoutFailures);
      const { deployer } = buildDeployer({ pages: [], editMonitors });

      jest.spyOn(deployer, 'getAllMonitorConfigs').mockResolvedValue({
        configsBySpaces: { space1: [{ config: { id: 'm1' }, globalParams: {} }] },
        monitorSpaceIds: new Set(['space1']),
        maintenanceWindows: [],
      } as any);

      await expect(
        deployer.syncAllPackagePolicies({
          allPrivateLocations: privateLocations,
          soClient: mockSoClient as any,
          encryptedSavedObjects: mockEncryptedSo,
        })
      ).resolves.toEqual({ failedCreatesBySpace: [] });
    });
  });

  describe('syncPackagePoliciesForMws', () => {
    const syncForMws = (deployer: DeployPrivateLocationMonitors, mwIds: string[]) =>
      deployer.syncPackagePoliciesForMws({
        allPrivateLocations: privateLocations,
        updatedMWs: mwIds.map((id) => ({ id })) as any,
        soClient: mockSoClient as any,
        maintenanceWindows: [],
      });

    it('keeps syncing later pages when an earlier page has failed creates', async () => {
      const editMonitors = jest
        .fn()
        .mockResolvedValueOnce(withFailedCreates)
        .mockResolvedValueOnce(withoutFailures);
      const { deployer } = buildDeployer({
        pages: [['m1'], ['m2']],
        editMonitors,
      });

      await syncForMws(deployer, ['mw-1']);

      expect(editMonitors).toHaveBeenCalledTimes(2);
    });

    it('closes the point-in-time finder when a page has failed creates', async () => {
      const editMonitors = jest.fn().mockResolvedValue(withFailedCreates);
      const { deployer, close } = buildDeployer({ pages: [['m1']], editMonitors });

      await syncForMws(deployer, ['mw-1']);

      expect(close).toHaveBeenCalled();
    });

    it('keeps processing later maintenance windows when one has failed creates', async () => {
      const editMonitors = jest
        .fn()
        .mockResolvedValueOnce(withFailedCreates)
        .mockResolvedValueOnce(withoutFailures);
      const { deployer } = buildDeployer({ pages: [['m1']], editMonitors });

      await syncForMws(deployer, ['mw-1', 'mw-2']);

      expect(editMonitors).toHaveBeenCalledTimes(2);
    });

    it('still strips a missing maintenance window from monitors when creates fail', async () => {
      const editMonitors = jest.fn().mockResolvedValue(withFailedCreates);
      const { deployer } = buildDeployer({ pages: [['m1']], editMonitors });

      await deployer.syncPackagePoliciesForMws({
        allPrivateLocations: privateLocations,
        missingMWIds: ['mw-gone'],
        soClient: mockSoClient as any,
        maintenanceWindows: [],
      });

      expect(mockSoClient.bulkUpdate).toHaveBeenCalled();
    });

    it('bumps agent policies once for the whole sync, not once per page', async () => {
      const editMonitors = jest.fn().mockResolvedValue(withoutFailures);
      const { deployer, scheduleRevisionBumps } = buildDeployer({
        pages: [['m1'], ['m2'], ['m3']],
        editMonitors,
      });

      await syncForMws(deployer, ['mw-1', 'mw-2']);

      expect(editMonitors).toHaveBeenCalledTimes(6);
      // every page writes into the one shared collection...
      const sharedBumps = editMonitors.mock.calls[0][4];
      expect(sharedBumps).toBeInstanceOf(Set);
      editMonitors.mock.calls.forEach((call) => expect(call[4]).toBe(sharedBumps));
      // ...which is bumped once, after the last page
      expect(scheduleRevisionBumps).toHaveBeenCalledTimes(1);
      expect(scheduleRevisionBumps).toHaveBeenCalledWith(sharedBumps);
      expect(scheduleRevisionBumps.mock.invocationCallOrder[0]).toBeGreaterThan(
        editMonitors.mock.invocationCallOrder[5]
      );
    });

    it('still bumps agent policies already written when a later page throws', async () => {
      const editMonitors = jest
        .fn()
        .mockResolvedValueOnce(withoutFailures)
        .mockRejectedValueOnce(new Error('boom'));
      const { deployer, scheduleRevisionBumps } = buildDeployer({
        pages: [['m1'], ['m2']],
        editMonitors,
      });

      await expect(syncForMws(deployer, ['mw-1'])).rejects.toThrow('boom');

      expect(scheduleRevisionBumps).toHaveBeenCalledTimes(1);
    });

    it('surfaces a failed bump so the task reports the sync as failed', async () => {
      const editMonitors = jest.fn().mockResolvedValue(withoutFailures);
      const { deployer } = buildDeployer({
        pages: [['m1']],
        editMonitors,
        scheduleRevisionBumps: jest.fn().mockRejectedValue(new Error('fleet down')),
      });

      await expect(syncForMws(deployer, ['mw-1'])).rejects.toThrow('fleet down');
    });

    describe('deleted maintenance windows', () => {
      const syncMissing = (deployer: DeployPrivateLocationMonitors) =>
        deployer.syncPackagePoliciesForMws({
          allPrivateLocations: privateLocations,
          missingMWIds: ['mw-gone'],
          soClient: mockSoClient as any,
          maintenanceWindows: [],
        });

      it('keeps the reference on monitors until the bump has succeeded', async () => {
        const editMonitors = jest.fn().mockResolvedValue(withoutFailures);
        const { deployer, scheduleRevisionBumps } = buildDeployer({
          pages: [['m1'], ['m2']],
          editMonitors,
        });

        await syncMissing(deployer);

        expect(mockSoClient.bulkUpdate).toHaveBeenCalledTimes(2);
        mockSoClient.bulkUpdate.mock.invocationCallOrder.forEach((order) =>
          expect(order).toBeGreaterThan(scheduleRevisionBumps.mock.invocationCallOrder[0])
        );
      });

      it('does not strip the reference when the bump fails, so the next run retries it', async () => {
        const editMonitors = jest.fn().mockResolvedValue(withoutFailures);
        const { deployer } = buildDeployer({
          pages: [['m1']],
          editMonitors,
          scheduleRevisionBumps: jest.fn().mockRejectedValue(new Error('fleet down')),
        });

        await expect(syncMissing(deployer)).rejects.toThrow('fleet down');

        expect(mockSoClient.bulkUpdate).not.toHaveBeenCalled();
      });

      it('removes only the deleted window from each monitor', async () => {
        const editMonitors = jest.fn().mockResolvedValue(withoutFailures);
        const { deployer } = buildDeployer({ pages: [['m1']], editMonitors });

        await syncMissing(deployer);

        expect(mockSoClient.bulkUpdate).toHaveBeenCalledWith([
          {
            id: 'm1-0',
            type: 'synthetics-monitor',
            namespace: 'space1',
            attributes: { maintenance_windows: ['mw-keep'] },
          },
        ]);
      });
    });

    it('logs the failed creates so they are still visible', async () => {
      const editMonitors = jest.fn().mockResolvedValue(withFailedCreates);
      const { deployer } = buildDeployer({ pages: [['m1']], editMonitors });

      await syncForMws(deployer, ['mw-1']);

      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to create policies during sync')
      );
    });

    it('logs failed updates with the policy, monitor and error, without failing the sync', async () => {
      const editMonitors = jest.fn().mockResolvedValue({
        failedUpdates: [
          {
            packagePolicy: { id: 'p1' },
            config: { id: 'm1-0' },
            error: new Error('policy update rejected'),
          },
        ],
        failedCreates: [],
      });
      const { deployer } = buildDeployer({ pages: [['m1'], ['m2']], editMonitors });

      await syncForMws(deployer, ['mw-1']);

      expect(editMonitors).toHaveBeenCalledTimes(2);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining(
          '"policyId":"p1","monitorId":"m1-0","error":"policy update rejected"'
        )
      );
    });
  });

  describe('syncAllPackagePolicies failed updates', () => {
    it('logs them without reporting them as failed creates', async () => {
      const editMonitors = jest.fn().mockResolvedValue({
        failedUpdates: [
          { packagePolicy: { id: 'p1' }, error: new Error('policy update rejected') },
        ],
        failedCreates: [],
      });
      const { deployer } = buildDeployer({ pages: [], editMonitors });

      jest.spyOn(deployer, 'getAllMonitorConfigs').mockResolvedValue({
        configsBySpaces: { space1: [{ config: { id: 'm1' }, globalParams: {} }] },
        monitorSpaceIds: new Set(['space1']),
        maintenanceWindows: [],
      } as any);

      await expect(
        deployer.syncAllPackagePolicies({
          allPrivateLocations: privateLocations,
          soClient: mockSoClient as any,
          encryptedSavedObjects: mockEncryptedSo,
        })
      ).resolves.toEqual({ failedCreatesBySpace: [] });
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to update 1 policies during sync for space space1')
      );
    });
  });
});

describe('DeployPrivateLocationMonitors.mixParamsWithMonitors', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('injects params shared across all spaces into monitors whose space has no space-specific params', () => {
    // Regression test for https://github.com/elastic/sdh-synthetics/issues/295.
    // getSyntheticsParams buckets a "Share across spaces" param only under the '*'
    // (ALL_SPACES_ID) key, and does not materialize a bucket for a space that has no
    // space-specific params. This monitor lives in `space1`, which has no dedicated
    // bucket, so a direct paramsBySpace['space1'] lookup used to drop the shared param.
    const deployer = new DeployPrivateLocationMonitors(
      mockServerSetup,
      mockSyntheticsMonitorClient
    );

    const browserMonitor = {
      id: 'm1',
      type: 'synthetics-monitor',
      namespaces: ['space1'],
      attributes: {
        type: 'browser',
        name: 'SRE-CF-External-Login',
        locations: [{ id: 'pl-1', isServiceManaged: false }],
      },
    } as any;

    const paramsBySpace = { '*': { GLOBAL_KEY: 'global_value' } };

    const { configsBySpaces, monitorSpaceIds } = deployer.mixParamsWithMonitors(
      [browserMonitor],
      paramsBySpace
    );

    expect(monitorSpaceIds.has('space1')).toBe(true);
    expect(configsBySpaces.space1).toHaveLength(1);
    expect(JSON.parse(configsBySpaces.space1[0].config.params as string)).toEqual({
      GLOBAL_KEY: 'global_value',
    });
    expect(configsBySpaces.space1[0].globalParams).toEqual({ GLOBAL_KEY: 'global_value' });
  });
});

describe('DeployPrivateLocationMonitors.syncAllPackagePolicies monitor params', () => {
  const privateLocation = { id: 'pl-1', label: 'Private Location 1', agentPolicyId: 'ap-1' };

  const httpMonitor = (id: string, url: string, monitorParams: Record<string, string>) => ({
    id,
    type: 'synthetics-monitor-multi-space',
    namespaces: ['space1'],
    attributes: {
      type: 'http',
      name: `HTTP ${id}`,
      urls: url,
      schedule: { number: '3', unit: 'm' },
      locations: [{ id: privateLocation.id, isServiceManaged: false }],
      // project monitors pushed with `--params` keep them in the monitor's secrets
      secrets: JSON.stringify({ params: JSON.stringify(monitorParams) }),
    },
  });

  const syncWithMonitors = async (
    monitors: unknown[],
    paramsBySpace: Record<string, Record<string, string>>
  ) => {
    (MonitorConfigRepository as unknown as jest.Mock).mockImplementation(() => ({
      findDecryptedMonitors: jest.fn().mockResolvedValue(monitors),
    }));
    const editMonitors = jest.fn().mockResolvedValue({ failedUpdates: [], failedCreates: [] });
    const deployer = new DeployPrivateLocationMonitors(mockServerSetup, {
      getSyntheticsParams: jest.fn().mockResolvedValue(paramsBySpace),
      getMaintenanceWindows: jest.fn().mockResolvedValue([]),
      privateLocationAPI: { editMonitors },
    } as any);

    await deployer.syncAllPackagePolicies({
      allPrivateLocations: [privateLocation] as any,
      soClient: mockSoClient as any,
      encryptedSavedObjects: mockEncryptedSo,
    });

    expect(editMonitors).toHaveBeenCalledTimes(1);
    return editMonitors.mock.calls[0][0] as Array<{
      config: { id: string; urls: string };
      globalParams: Record<string, string>;
    }>;
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('resolves lightweight monitor fields against params defined only on the monitor', async () => {
    const [{ config, globalParams }] = await syncWithMonitors(
      [httpMonitor('m1', 'https://${host}/health', { host: 'example.com' })],
      { space1: { GLOBAL_KEY: 'global_value' } }
    );

    expect(config.urls).toBe('https://${host}/health');
    expect(globalParams).toEqual({ GLOBAL_KEY: 'global_value', host: 'example.com' });
  });

  it('lets a monitor param override a global param with the same key', async () => {
    const [{ globalParams }] = await syncWithMonitors(
      [httpMonitor('m1', 'https://${host}/health', { host: 'monitor.example.com' })],
      { space1: { host: 'global.example.com' } }
    );

    expect(globalParams).toEqual({ host: 'monitor.example.com' });
  });

  it('keeps each monitor its own params', async () => {
    const configs = await syncWithMonitors(
      [
        httpMonitor('m1', 'https://${host}/health', { host: 'one.example.com' }),
        httpMonitor('m2', 'https://${host}/health', { host: 'two.example.com' }),
      ],
      { space1: {} }
    );

    expect(configs.map(({ globalParams }) => globalParams)).toEqual([
      { host: 'one.example.com' },
      { host: 'two.example.com' },
    ]);
  });
});

describe('DeployPrivateLocationMonitors multi-space params', () => {
  it('fetches all-spaces params and maintenance windows in getAllMonitorConfigs even when syncing a single space', async () => {
    const findDecryptedMonitors = jest.fn().mockResolvedValue([
      {
        id: 'm-multi',
        type: 'synthetics-monitor-multi-space',
        namespaces: ['default', 'space1'],
        attributes: {
          type: 'browser',
          name: 'Multi-space monitor',
          locations: [{ id: 'pl-1', isServiceManaged: false }],
          schedule: { number: '5', unit: 'm' },
        },
      },
    ]);
    (MonitorConfigRepository as unknown as jest.Mock).mockImplementation(() => ({
      findDecryptedMonitors,
    }));

    const localClient: any = {
      getSyntheticsParams: jest.fn().mockResolvedValue({
        default: { DEF_PARAM: 'def' },
        space1: { SPACE1_PARAM: 's1' },
      }),
      getMaintenanceWindows: jest.fn().mockResolvedValue([{ id: 'mw-space1' }]),
    };

    const deployer = new DeployPrivateLocationMonitors(mockServerSetup, localClient);

    const res = await deployer.getAllMonitorConfigs({
      soClient: mockSoClient as any,
      encryptedSavedObjects: mockEncryptedSo,
      spaceId: 'default',
    });

    expect(findDecryptedMonitors).toHaveBeenCalledWith(
      expect.objectContaining({ spaceIds: ['default'] })
    );
    expect(localClient.getSyntheticsParams).toHaveBeenCalledWith({ spaceId: '*' });
    expect(localClient.getMaintenanceWindows).toHaveBeenCalledWith('*');
    expect(JSON.parse(res.configsBySpaces.default[0].config.params as string)).toEqual({
      DEF_PARAM: 'def',
      SPACE1_PARAM: 's1',
    });
    expect(res.configsBySpaces.default[0].globalParams).toEqual({
      DEF_PARAM: 'def',
      SPACE1_PARAM: 's1',
    });
  });

  it('preserves space-scoped params on multi-space monitors sharing default + distinct spaces (#1215)', async () => {
    const monitorA = {
      id: 'monitor-a',
      type: 'synthetics-monitor-multi-space',
      namespaces: ['default', 'space1'],
      attributes: {
        type: 'browser',
        name: 'Monitor A',
        locations: [{ id: 'pl-1', isServiceManaged: false }],
        schedule: { number: '5', unit: 'm' },
      },
    } as any;
    const monitorB = {
      id: 'monitor-b',
      type: 'synthetics-monitor-multi-space',
      namespaces: ['default', 'space2'],
      attributes: {
        type: 'browser',
        name: 'Monitor B',
        locations: [{ id: 'pl-1', isServiceManaged: false }],
        schedule: { number: '5', unit: 'm' },
      },
    } as any;
    const httpMonitorA = {
      id: 'http-a',
      type: 'synthetics-monitor-multi-space',
      namespaces: ['default', 'space1'],
      attributes: {
        type: 'http',
        name: 'HTTP A',
        urls: 'https://example.com/${default_param}/${space1_secret}',
        locations: [{ id: 'pl-1', isServiceManaged: false }],
        schedule: { number: '5', unit: 'm' },
      },
    } as any;

    const paramsBySpace = {
      default: { default_param: 'def-val' },
      space1: { space1_secret: 's1-secret' },
      space2: { space2_secret: 's2-secret' },
      '*': { shared_param: 'global-val' },
    };

    const editMonitors = jest.fn().mockResolvedValue({ failedUpdates: [], failedCreates: [] });
    (MonitorConfigRepository as unknown as jest.Mock).mockImplementation(() => ({
      findDecryptedMonitors: jest.fn().mockResolvedValue([monitorA, monitorB, httpMonitorA]),
    }));

    const deployer = new DeployPrivateLocationMonitors(mockServerSetup, {
      getSyntheticsParams: jest.fn().mockResolvedValue(paramsBySpace),
      getMaintenanceWindows: jest.fn().mockResolvedValue([]),
      privateLocationAPI: { editMonitors },
    } as any);

    await deployer.syncAllPackagePolicies({
      allPrivateLocations: [{ id: 'pl-1', label: 'Shared PL' }] as any,
      soClient: mockSoClient as any,
      encryptedSavedObjects: mockEncryptedSo,
      spaceIdToSync: 'default',
      modifiedParamKeys: ['default_param'],
    });

    expect(editMonitors).toHaveBeenCalledTimes(1);
    const [sentConfigs, , deploySpaceId] = editMonitors.mock.calls[0];
    expect(deploySpaceId).toBe('default');

    const byConfigId = Object.fromEntries(
      sentConfigs.map((entry: any) => [entry.config.fields.config_id, entry])
    );

    expect(JSON.parse(byConfigId['monitor-a'].config.params)).toEqual({
      default_param: 'def-val',
      space1_secret: 's1-secret',
      shared_param: 'global-val',
    });
    expect(byConfigId['monitor-a'].globalParams).toEqual({
      default_param: 'def-val',
      space1_secret: 's1-secret',
      shared_param: 'global-val',
    });

    expect(JSON.parse(byConfigId['monitor-b'].config.params)).toEqual({
      default_param: 'def-val',
      space2_secret: 's2-secret',
      shared_param: 'global-val',
    });
    expect(byConfigId['monitor-b'].globalParams).toEqual({
      default_param: 'def-val',
      space2_secret: 's2-secret',
      shared_param: 'global-val',
    });

    // Lightweight HTTP monitor must also receive its own spaces' merged globalParams
    expect(byConfigId['http-a'].globalParams).toEqual({
      default_param: 'def-val',
      space1_secret: 's1-secret',
      shared_param: 'global-val',
    });
  });

  it('produces identical params regardless of monitor.namespaces order', () => {
    const deployer = new DeployPrivateLocationMonitors(
      mockServerSetup,
      mockSyntheticsMonitorClient
    );
    const paramsBySpace = {
      default: { SHARED: 'from-default', DEF: '1' },
      space1: { SHARED: 'from-space1', S1: '2' },
    };

    const monitorDefFirst = {
      id: 'm1',
      type: 'synthetics-monitor-multi-space',
      namespaces: ['default', 'space1'],
      attributes: {
        type: 'browser',
        name: 'Monitor',
        locations: [{ id: 'pl-1', isServiceManaged: false }],
      },
    } as any;
    const monitorSpaceFirst = {
      ...monitorDefFirst,
      id: 'm2',
      namespaces: ['space1', 'default'],
    };

    const res1 = deployer.mixParamsWithMonitors([monitorDefFirst], paramsBySpace);
    const res2 = deployer.mixParamsWithMonitors([monitorSpaceFirst], paramsBySpace);

    expect(JSON.parse(res1.configsBySpaces.default[0].config.params as string)).toEqual(
      JSON.parse(res2.configsBySpaces.space1[0].config.params as string)
    );
    expect(res1.configsBySpaces.default[0].globalParams).toEqual(
      res2.configsBySpaces.space1[0].globalParams
    );
  });

  it('isolates all-spaces (*) monitors to global params only and preserves wildcard logical scope', async () => {
    const allSpacesMonitor = {
      id: 'm-star',
      type: 'synthetics-monitor-multi-space',
      namespaces: ['*'],
      attributes: {
        type: 'browser',
        name: 'All spaces monitor',
        locations: [{ id: 'pl-1', isServiceManaged: false }],
        schedule: { number: '5', unit: 'm' },
      },
    } as any;

    const paramsBySpace = {
      default: { DEF_SECRET: 'def' },
      space1: { PRIVATE_SECRET: 'nope' },
      '*': { GLOBAL_KEY: 'shared' },
    };

    const editMonitors = jest.fn().mockResolvedValue({ failedUpdates: [], failedCreates: [] });
    (MonitorConfigRepository as unknown as jest.Mock).mockImplementation(() => ({
      findDecryptedMonitors: jest.fn().mockResolvedValue([allSpacesMonitor]),
    }));

    const deployer = new DeployPrivateLocationMonitors(mockServerSetup, {
      getSyntheticsParams: jest.fn().mockResolvedValue(paramsBySpace),
      getMaintenanceWindows: jest.fn().mockResolvedValue([]),
      privateLocationAPI: { editMonitors },
    } as any);

    await deployer.syncAllPackagePolicies({
      allPrivateLocations: [{ id: 'pl-1', label: 'Shared PL' }] as any,
      soClient: mockSoClient as any,
      encryptedSavedObjects: mockEncryptedSo,
      spaceIdToSync: '*',
    });

    expect(editMonitors).toHaveBeenCalledTimes(1);
    const [sentConfigs, , deploySpaceId] = editMonitors.mock.calls[0];
    // Preserve `*` as logical scope so Vault lookup does not bind to `default`;
    // PackagePolicyService handles mapping `*` -> `default` for Fleet writes.
    expect(deploySpaceId).toBe('*');
    expect(sentConfigs[0].spaces).toEqual(['*']);
    expect(JSON.parse(sentConfigs[0].config.params)).toEqual({ GLOBAL_KEY: 'shared' });
    expect(sentConfigs[0].globalParams).toEqual({ GLOBAL_KEY: 'shared' });
  });

  it('does not collide namespaces when legacy monitors in different spaces share the same ID', async () => {
    const legacySpace1 = {
      id: 'duplicate-legacy-id',
      type: 'synthetics-monitor',
      namespaces: ['space1'],
      attributes: {
        type: 'http',
        name: 'Legacy S1',
        urls: 'https://example.com/${shared_key}',
        locations: [{ id: 'pl-1', isServiceManaged: false }],
        schedule: { number: '5', unit: 'm' },
      },
    } as any;
    const legacySpace2 = {
      id: 'duplicate-legacy-id',
      type: 'synthetics-monitor',
      namespaces: ['space2'],
      attributes: {
        type: 'http',
        name: 'Legacy S2',
        urls: 'https://example.com/${shared_key}',
        locations: [{ id: 'pl-1', isServiceManaged: false }],
        schedule: { number: '5', unit: 'm' },
      },
    } as any;

    const paramsBySpace = {
      space1: { shared_key: 'val-1' },
      space2: { shared_key: 'val-2' },
    };

    const editMonitors = jest.fn().mockResolvedValue({ failedUpdates: [], failedCreates: [] });
    (MonitorConfigRepository as unknown as jest.Mock).mockImplementation(() => ({
      findDecryptedMonitors: jest.fn().mockResolvedValue([legacySpace1, legacySpace2]),
    }));

    const deployer = new DeployPrivateLocationMonitors(mockServerSetup, {
      getSyntheticsParams: jest.fn().mockResolvedValue(paramsBySpace),
      getMaintenanceWindows: jest.fn().mockResolvedValue([]),
      privateLocationAPI: { editMonitors },
    } as any);

    await deployer.syncAllPackagePolicies({
      allPrivateLocations: [{ id: 'pl-1', label: 'Shared PL' }] as any,
      soClient: mockSoClient as any,
      encryptedSavedObjects: mockEncryptedSo,
      spaceIdsToSync: ['space1', 'space2'],
    });

    expect(editMonitors).toHaveBeenCalledTimes(2);
    const bySpace = Object.fromEntries(
      editMonitors.mock.calls.map(([configs, , sp]: any[]) => [sp, configs[0]])
    );
    expect(bySpace.space1.globalParams).toEqual({ shared_key: 'val-1' });
    expect(bySpace.space2.globalParams).toEqual({ shared_key: 'val-2' });
  });

  it('continues syncing remaining spaces when one space throws, then rethrows the failure', async () => {
    const monitorS1 = {
      id: 'm1',
      type: 'synthetics-monitor-multi-space',
      namespaces: ['space1'],
      attributes: {
        type: 'browser',
        name: 'M1',
        locations: [{ id: 'pl-1', isServiceManaged: false }],
        schedule: { number: '5', unit: 'm' },
      },
    } as any;
    const monitorS2 = {
      id: 'm2',
      type: 'synthetics-monitor-multi-space',
      namespaces: ['space2'],
      attributes: {
        type: 'browser',
        name: 'M2',
        locations: [{ id: 'pl-1', isServiceManaged: false }],
        schedule: { number: '5', unit: 'm' },
      },
    } as any;

    const editMonitors = jest
      .fn()
      .mockRejectedValueOnce(new Error('space1 fleet outage'))
      .mockResolvedValueOnce({ failedUpdates: [], failedCreates: [] });
    (MonitorConfigRepository as unknown as jest.Mock).mockImplementation(() => ({
      findDecryptedMonitors: jest.fn().mockResolvedValue([monitorS1, monitorS2]),
    }));

    const deployer = new DeployPrivateLocationMonitors(mockServerSetup, {
      getSyntheticsParams: jest.fn().mockResolvedValue({}),
      getMaintenanceWindows: jest.fn().mockResolvedValue([]),
      privateLocationAPI: { editMonitors },
    } as any);

    await expect(
      deployer.syncAllPackagePolicies({
        allPrivateLocations: [{ id: 'pl-1', label: 'Shared PL' }] as any,
        soClient: mockSoClient as any,
        encryptedSavedObjects: mockEncryptedSo,
        spaceIdsToSync: ['space1', 'space2'],
      })
    ).rejects.toThrow('space1 fleet outage');

    expect(editMonitors).toHaveBeenCalledTimes(2);
    expect(editMonitors.mock.calls[1][2]).toBe('space2');
  });
});
