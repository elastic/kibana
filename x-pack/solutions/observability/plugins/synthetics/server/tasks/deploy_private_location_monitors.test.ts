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

describe('DeployPrivateLocationMonitors.syncCronMonitorsAfterOffsetChange', () => {
  // US clocks moved forward on 2026-03-08.
  const fromMs = Date.parse('2026-03-07T12:00:00.000Z');
  const toMs = Date.parse('2026-03-08T12:00:00.000Z');
  const allPrivateLocations = [{ id: 'pl-1' }] as any;

  const monitorSo = (
    id: string,
    schedule: Record<string, string>,
    namespaces: string[] = ['space1']
  ) => ({
    id,
    type: 'synthetics-monitor',
    namespaces,
    attributes: { schedule },
  });

  const buildDeployer = ({
    pages,
    editResult = { failedUpdates: [], failedCreates: [] },
    failDecryptFor = [],
    throwFor,
    retryMonitorIds,
  }: {
    pages: Array<Array<ReturnType<typeof monitorSo>>>;
    editResult?: { failedUpdates: unknown[]; failedCreates: unknown[] };
    failDecryptFor?: string[];
    throwFor?: string;
    retryMonitorIds?: string[];
  }) => {
    const close = jest.fn().mockResolvedValue(undefined);
    const soClient = {
      createPointInTimeFinder: jest.fn().mockReturnValue({
        find: () =>
          (async function* () {
            for (const page of pages) {
              yield { saved_objects: page };
            }
          })(),
        close,
      }),
    };
    const encryptedClient = {
      getDecryptedAsInternalUser: jest.fn((type: string, id: string) =>
        failDecryptFor.includes(id)
          ? Promise.reject(new Error('Unable to decrypt'))
          : Promise.resolve({ ...monitorSo(id, {}), type })
      ),
    };
    const editMonitors = jest.fn(async (configs: Array<{ config: { id: string } }>) => {
      if (configs.some(({ config }) => config.id === throwFor)) {
        throw new Error('Unable to build policy');
      }
      return editResult;
    });
    const scheduleRevisionBumps = jest.fn().mockResolvedValue(undefined);
    const deployer = new DeployPrivateLocationMonitors(
      {
        ...mockServerSetup,
        pluginsStart: { encryptedSavedObjects: { getClient: () => encryptedClient } },
      } as unknown as SyntheticsServerSetup,
      {
        ...mockSyntheticsMonitorClient,
        privateLocationAPI: { editMonitors, scheduleRevisionBumps },
      } as any
    );
    jest.spyOn(deployer, 'mixParamsWithMonitors').mockImplementation((monitors: any) => ({
      configsBySpaces: {
        space1: monitors.map(({ id }: { id: string }) => ({ config: { id }, globalParams: {} })),
      },
      monitorSpaceIds: new Set(['space1']),
    }));
    jest
      .spyOn(deployer, 'parseLocations')
      .mockReturnValue({ privateLocations: [{ id: 'pl-1' }], publicLocations: [] } as any);

    const sync = () =>
      deployer.syncCronMonitorsAfterOffsetChange({
        allPrivateLocations,
        soClient: soClient as any,
        fromMs,
        toMs,
        retryMonitorIds,
      });
    return { sync, soClient, encryptedClient, close, editMonitors, scheduleRevisionBumps };
  };

  const deployedIds = (editMonitors: jest.Mock) =>
    editMonitors.mock.calls.flatMap(([configs]) =>
      configs.map(({ config }: { config: { id: string } }) => config.id)
    );

  it('reads a monitor shared to all spaces from a space it is in, never from "*"', async () => {
    const newYork = { cron: '0 9 * * 1-5', timezone: 'America/New_York' };
    const { sync, encryptedClient } = buildDeployer({
      pages: [
        [
          monitorSo('shared-and-default', newYork, ['*', 'default']),
          monitorSo('shared-only', newYork, ['*']),
        ],
      ],
    });

    expect(await sync()).toEqual({ failedMonitorIds: [] });
    expect(encryptedClient.getDecryptedAsInternalUser.mock.calls).toEqual([
      ['synthetics-monitor', 'shared-and-default', { namespace: 'default' }],
      ['synthetics-monitor', 'shared-only', { namespace: undefined }],
    ]);
  });

  it('reads only schedules, and decrypts and deploys only the cron monitors that moved', async () => {
    const { sync, soClient, encryptedClient, editMonitors, scheduleRevisionBumps, close } =
      buildDeployer({
        pages: [
          [
            monitorSo('new-york', { cron: '0 9 * * 1-5', timezone: 'America/New_York' }),
            monitorSo('utc', { cron: '0 9 * * 1-5', timezone: 'UTC' }),
            monitorSo('no-time-zone', { cron: '0 9 * * 1-5' }),
            monitorSo('kolkata', { cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' }),
            monitorSo('interval', { number: '3', unit: 'm' }),
          ],
          [monitorSo('chicago', { cron: '30 7 * * *', timezone: 'America/Chicago' })],
        ],
      });

    expect(await sync()).toEqual({ failedMonitorIds: [] });

    expect(soClient.createPointInTimeFinder).toHaveBeenCalledWith(
      expect.objectContaining({ fields: ['schedule'] })
    );
    expect(encryptedClient.getDecryptedAsInternalUser.mock.calls.map(([, id]) => id)).toEqual([
      'new-york',
      'chicago',
    ]);
    expect(deployedIds(editMonitors)).toEqual(['new-york', 'chicago']);
    expect(scheduleRevisionBumps).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalled();
  });

  it('decrypts nothing when no cron monitor moved', async () => {
    const { sync, encryptedClient, editMonitors } = buildDeployer({
      pages: [[monitorSo('kolkata', { cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' })]],
    });

    expect(await sync()).toEqual({ failedMonitorIds: [] });

    expect(encryptedClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
    expect(editMonitors).not.toHaveBeenCalled();
  });

  it('reports a monitor it could not read, and still deploys the others', async () => {
    const { sync, editMonitors } = buildDeployer({
      pages: [
        [
          monitorSo('new-york', { cron: '0 9 * * 1-5', timezone: 'America/New_York' }),
          monitorSo('chicago', { cron: '30 7 * * *', timezone: 'America/Chicago' }),
        ],
      ],
      failDecryptFor: ['new-york'],
    });

    expect(await sync()).toEqual({ failedMonitorIds: ['new-york'] });
    expect(deployedIds(editMonitors)).toEqual(['chicago']);
  });

  it('deploys monitors that failed before, even when their UTC cron did not change', async () => {
    const kolkata = { cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' };
    const { sync, editMonitors } = buildDeployer({
      pages: [
        [
          monitorSo('failed', kolkata),
          monitorSo('kolkata', kolkata),
          monitorSo('now-interval', { number: '3', unit: 'm' }),
        ],
      ],
      retryMonitorIds: ['failed', 'now-interval', 'deleted'],
    });

    expect(await sync()).toEqual({ failedMonitorIds: [] });
    expect(deployedIds(editMonitors)).toEqual(['failed']);
  });

  it('still deploys the rest of a batch when one monitor makes it throw', async () => {
    const newYork = { cron: '0 9 * * 1-5', timezone: 'America/New_York' };
    const { sync, editMonitors, scheduleRevisionBumps } = buildDeployer({
      pages: [[monitorSo('bad', newYork), monitorSo('good', newYork)]],
      throwFor: 'bad',
    });

    expect(await sync()).toEqual({ failedMonitorIds: ['bad'] });
    expect(
      editMonitors.mock.calls.map(([configs]) => configs.map(({ config }) => config.id))
    ).toEqual([['bad', 'good'], ['bad'], ['good']]);
    expect(scheduleRevisionBumps).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'the monitor of a failed create',
      { failedUpdates: [], failedCreates: [{ packagePolicy: { id: 'new-york-pl-1' } }] },
      ['new-york'],
    ],
    [
      'the monitor of a failed update',
      { failedUpdates: [{ packagePolicy: { id: 'new-york-pl-1' } }], failedCreates: [] },
      ['new-york'],
    ],
    [
      'every monitor when the policy matches none',
      { failedUpdates: [{ packagePolicy: { id: 'p1' } }], failedCreates: [] },
      ['new-york', 'chicago'],
    ],
  ])('reports %s', async (_, editResult, failedMonitorIds) => {
    const { sync } = buildDeployer({
      pages: [
        [
          monitorSo('new-york', { cron: '0 9 * * 1-5', timezone: 'America/New_York' }),
          monitorSo('chicago', { cron: '30 7 * * *', timezone: 'America/Chicago' }),
        ],
      ],
      editResult,
    });

    expect(await sync()).toEqual({ failedMonitorIds });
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
