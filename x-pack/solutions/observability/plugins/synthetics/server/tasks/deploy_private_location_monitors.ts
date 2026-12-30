/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObject, SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import type { EncryptedSavedObjectsPluginStart } from '@kbn/encrypted-saved-objects-plugin/server';
import { ALL_SPACES_ID } from '@kbn/spaces-plugin/common/constants';
import type { MaintenanceWindow } from '@kbn/maintenance-windows-plugin/server/application/types';
import {
  legacyMonitorAttributes,
  syntheticsMonitorAttributes,
  syntheticsMonitorSOTypes,
} from '../../common/types/saved_objects';
import { normalizeSecrets } from '../synthetics_service/utils';
import type { PrivateLocationAttributes } from '../runtime_types/private_locations';
import type {
  HeartbeatConfig,
  MonitorFields,
  SyntheticsMonitorWithSecretsAttributes,
} from '../../common/runtime_types';
import { ConfigKey } from '../../common/runtime_types';
import {
  DEFAULT_CRON_TIMEZONE,
  hasUtcCronChanged,
  tryCronToUtcCron,
} from '../../common/lib/cron_schedule';
import { MonitorConfigRepository } from '../services/monitor_config_repository';
import type { SyntheticsMonitorClient } from '../synthetics_service/synthetics_monitor/synthetics_monitor_client';
import type { FailedPolicyUpdate } from '../synthetics_service/private_location/synthetics_private_location';
import type { SyntheticsServerSetup } from '../types';
import {
  formatHeartbeatRequest,
  mixParamsWithGlobalParams,
} from '../synthetics_service/formatters/public_formatters/format_configs';
import {
  getParamsForSpace,
  monitorUsesGlobalParams,
} from '../synthetics_service/formatters/param_utils';

/** A formatted monitor config with the params its fields resolve against. */
interface SyncConfig {
  config: HeartbeatConfig;
  /** The space's global params merged with the monitor's own params, monitor wins. */
  globalParams: Record<string, string>;
}

/** What is needed to strip a deleted maintenance window from a monitor saved object. */
interface MonitorMwReference {
  id: string;
  type: string;
  namespace?: string;
  maintenanceWindows: string[];
}

interface PendingMwRemoval {
  mwId: string;
  monitors: MonitorMwReference[];
}

/** Per-space count of package policies `editMonitors` could not create. */
export interface FailedCreatesBySpace {
  spaceId: string;
  count: number;
}

export const formatFailedCreates = (failedCreatesBySpace: FailedCreatesBySpace[]) =>
  `[DeployPrivateLocationMonitors] Failed to create policies during sync for spaces: [${failedCreatesBySpace
    .map(({ spaceId, count }) => `${spaceId} (${count})`)
    .join(', ')}]`;

// Unlike failed creates, nothing else logs failed updates on the background sync paths.
const formatFailedUpdates = (spaceId: string, failedUpdates: FailedPolicyUpdate[]) =>
  `[DeployPrivateLocationMonitors] Failed to update ${
    failedUpdates.length
  } policies during sync for space ${spaceId}: ${JSON.stringify(
    failedUpdates.map(({ packagePolicy, config, error }) => ({
      policyId: packagePolicy?.id,
      monitorId: config?.id,
      error: error?.message ?? error,
    }))
  )}`;

/** Saved object ids of the monitors that failed policies belong to, or of all of them when unknown. */
const getFailedMonitorIds = (
  syncConfigs: SyncConfig[],
  failures: Array<{ packagePolicy?: { id?: string | number }; config?: HeartbeatConfig }>
): string[] =>
  failures
    .flatMap(({ packagePolicy, config }) => {
      if (config) {
        return [config];
      }
      const configs = syncConfigs.map((syncConfig) => syncConfig.config);
      // Policy ids are `${config.id}-${locationId}`.
      const owners = configs.filter(({ id }) => `${packagePolicy?.id}`.startsWith(`${id}-`));
      return owners.length > 0 ? owners : configs;
    })
    .map((config) => config[ConfigKey.CONFIG_ID] ?? config.id);

// Monitors decrypted at once when a UTC offset change moves their cron expression.
const CRON_DECRYPT_BATCH_SIZE = 50;

export class DeployPrivateLocationMonitors {
  constructor(
    public serverSetup: SyntheticsServerSetup,
    public syntheticsMonitorClient: SyntheticsMonitorClient
  ) {}

  async syncPackagePoliciesForMws({
    allPrivateLocations,
    updatedMWs,
    missingMWIds,
    soClient,
    maintenanceWindows,
  }: {
    maintenanceWindows: MaintenanceWindow[];
    updatedMWs?: MaintenanceWindow[];
    missingMWIds?: string[];
    soClient: SavedObjectsClientContract;
    allPrivateLocations: PrivateLocationAttributes[];
  }) {
    if (allPrivateLocations.length === 0) {
      this.debugLog('No private locations found, skipping sync of private location monitors');
      return;
    }
    const paramsBySpace = await this.syntheticsMonitorClient.getSyntheticsParams({
      spaceId: ALL_SPACES_ID,
    });

    // config can have multiple mws, so we need to track which configs have been updated to avoid duplicate processing
    const listOfUpdatedConfigs: Array<string> = [];

    return this.serverSetup.fleet.runWithCache(async () => {
      const { privateLocationAPI } = this.syntheticsMonitorClient;
      // Pages are written one after another and each write waits for its agent
      // policy bump, so the revision batcher never sees two pages at once and
      // would redeploy every agent policy once per page. Collect the bumps and
      // issue them once for the whole sync instead.
      const deferredBumps = new Set<string>();
      // A deleted maintenance window stays referenced on its monitors until it is
      // deployed: that reference is how the next run finds the window to retry.
      const pendingMwRemovals: PendingMwRemoval[] = [];
      const commonProps = {
        listOfUpdatedConfigs,
        allPrivateLocations,
        maintenanceWindows,
        soClient,
        paramsBySpace,
        deferredBumps,
        pendingMwRemovals,
      };

      try {
        for (const mw of updatedMWs || []) {
          await this.updateMonitorsForMw({
            ...commonProps,
            mwId: mw.id,
          });
        }

        for (const mwId of missingMWIds || []) {
          await this.updateMonitorsForMw({
            ...commonProps,
            mwId,
            isMissingMw: true,
          });
        }
      } finally {
        // in a finally: pages already written used `bumpRevision: false`, so an
        // early exit would leave them undeployed until a later write bumps
        await privateLocationAPI.scheduleRevisionBumps(deferredBumps);
      }

      // only reached once every bump succeeded
      for (const { mwId, monitors } of pendingMwRemovals) {
        await this.removeMwsFromMonitorConfigs({ mwId, monitors, soClient });
      }
    });
  }

  /**
   * Deploys again the cron monitors whose UTC cron expression changed between two instants, and
   * the ones in `retryMonitorIds`. Resolves to the ids of the monitors that were not deployed.
   */
  async syncCronMonitorsAfterOffsetChange({
    allPrivateLocations,
    soClient,
    fromMs,
    toMs,
    retryMonitorIds = [],
  }: {
    allPrivateLocations: PrivateLocationAttributes[];
    soClient: SavedObjectsClientContract;
    fromMs: number;
    toMs: number;
    retryMonitorIds?: string[];
  }): Promise<{ failedMonitorIds: string[] }> {
    const moved = await this.findMovedCronMonitors({ soClient, fromMs, toMs, retryMonitorIds });
    if (moved.length === 0) {
      return { failedMonitorIds: [] };
    }
    this.debugLog(`Deploying ${moved.length} cron monitors again after a UTC offset change`);

    const encryptedClient = this.serverSetup.pluginsStart.encryptedSavedObjects.getClient();
    const [paramsBySpace, maintenanceWindows] = await Promise.all([
      this.syntheticsMonitorClient.getSyntheticsParams({ spaceId: ALL_SPACES_ID }),
      this.syntheticsMonitorClient.getMaintenanceWindows(ALL_SPACES_ID),
    ]);
    const failedMonitorIds = new Set<string>();
    const deploy = async (
      monitors: Array<SavedObject<SyntheticsMonitorWithSecretsAttributes>>,
      deferredBumps: Set<string>
    ): Promise<void> => {
      try {
        const result = await this.deployEditMonitors({
          ...this.mixParamsWithMonitors(monitors, paramsBySpace),
          allPrivateLocations,
          maintenanceWindows: maintenanceWindows ?? [],
          deferredBumps,
        });
        result.failedMonitorIds.forEach((id) => failedMonitorIds.add(id));
      } catch (error) {
        if (monitors.length > 1) {
          // One bad monitor makes the whole batch throw before anything is written.
          for (const monitor of monitors) {
            await deploy([monitor], deferredBumps);
          }
          return;
        }
        monitors.forEach(({ id }) => failedMonitorIds.add(id));
        this.serverSetup.logger.error(
          `[DeployPrivateLocationMonitors] Failed to deploy cron monitor ${monitors[0]?.id}: ${error.message}`
        );
      }
    };

    return this.serverSetup.fleet.runWithCache(async () => {
      const { privateLocationAPI } = this.syntheticsMonitorClient;
      // Deferred like the maintenance window sync, so agent policies are bumped once.
      const deferredBumps = new Set<string>();
      try {
        for (let i = 0; i < moved.length; i += CRON_DECRYPT_BATCH_SIZE) {
          const decrypted = await Promise.all(
            moved.slice(i, i + CRON_DECRYPT_BATCH_SIZE).map(({ type, id, namespace }) =>
              encryptedClient
                .getDecryptedAsInternalUser<SyntheticsMonitorWithSecretsAttributes>(type, id, {
                  namespace,
                })
                .catch((error) => {
                  failedMonitorIds.add(id);
                  this.serverSetup.logger.error(
                    `[DeployPrivateLocationMonitors] Failed to read cron monitor ${id}: ${error.message}`
                  );
                })
            )
          );
          const monitors = decrypted.filter(
            (monitor): monitor is SavedObject<SyntheticsMonitorWithSecretsAttributes> =>
              Boolean(monitor)
          );

          await deploy(monitors, deferredBumps);
        }
      } finally {
        await privateLocationAPI.scheduleRevisionBumps(deferredBumps);
      }
      return { failedMonitorIds: [...failedMonitorIds] };
    });
  }

  /**
   * Cron monitors whose UTC cron expression changed between two instants, or that are in
   * `retryMonitorIds`. Reads only `schedule`, which is not encrypted, so nothing is decrypted.
   */
  async findMovedCronMonitors({
    soClient,
    fromMs,
    toMs,
    retryMonitorIds,
  }: {
    soClient: SavedObjectsClientContract;
    fromMs: number;
    toMs: number;
    retryMonitorIds: string[];
  }): Promise<Array<{ type: string; id: string; namespace?: string }>> {
    const moved: Array<{ type: string; id: string; namespace?: string }> = [];
    const retryIds = new Set(retryMonitorIds);
    const finder = soClient.createPointInTimeFinder<Pick<MonitorFields, ConfigKey.SCHEDULE>>({
      type: syntheticsMonitorSOTypes,
      perPage: 1000,
      namespaces: [ALL_SPACES_ID],
      fields: [ConfigKey.SCHEDULE],
    });
    try {
      for await (const result of finder.find()) {
        for (const { type, id, namespaces, attributes } of result.saved_objects) {
          // `schedule.cron` is not mapped, so the cron monitors are picked out here.
          const { cron, timezone } = attributes[ConfigKey.SCHEDULE] ?? {};
          if (
            typeof cron === 'string' &&
            (retryIds.has(id) ||
              hasUtcCronChanged(
                { cron, timezone: timezone ?? DEFAULT_CRON_TIMEZONE },
                fromMs,
                toMs
              ))
          ) {
            // A monitor shared to all spaces lists '*', which cannot be read from. Any space can read it.
            moved.push({
              type,
              id,
              namespace: namespaces?.find((namespace) => namespace !== ALL_SPACES_ID),
            });
          }
        }
      }
    } finally {
      finder.close().catch(() => {});
    }
    return moved;
  }

  async updateMonitorsForMw({
    listOfUpdatedConfigs,
    allPrivateLocations,
    mwId,
    maintenanceWindows,
    soClient,
    paramsBySpace,
    deferredBumps,
    pendingMwRemovals,
    isMissingMw = false,
  }: {
    mwId: string;
    maintenanceWindows: MaintenanceWindow[];
    missingMWIds?: string[];
    soClient: SavedObjectsClientContract;
    allPrivateLocations: PrivateLocationAttributes[];
    paramsBySpace: Record<string, Record<string, string>>;
    listOfUpdatedConfigs: Array<string>;
    deferredBumps?: Set<string>;
    /** When given, a missing MW's removal is queued here instead of run per page. */
    pendingMwRemovals?: PendingMwRemoval[];
    isMissingMw?: boolean;
  }) {
    const {
      pluginsStart: { encryptedSavedObjects },
    } = this.serverSetup;
    const encryptedClient = encryptedSavedObjects.getClient();

    const finder =
      await encryptedClient.createPointInTimeFinderDecryptedAsInternalUser<SyntheticsMonitorWithSecretsAttributes>(
        {
          type: syntheticsMonitorSOTypes,
          perPage: 500,
          namespaces: ['*'],
          // TODO: Exclude public monitors
          filter: `${syntheticsMonitorAttributes}.${ConfigKey.MAINTENANCE_WINDOWS}: "${mwId}" or ${legacyMonitorAttributes}.${ConfigKey.MAINTENANCE_WINDOWS}: "${mwId}"`,
        }
      );

    try {
      for await (const result of finder.find()) {
        const monitors = result.saved_objects.filter((monitor) => {
          // Avoid processing the same config multiple times, updating it once will update all mws on it
          if (listOfUpdatedConfigs.includes(monitor.id)) {
            this.debugLog(
              `Skipping monitor id: ${monitor.id} as it has already been processed for another maintenance window`
            );
            return false;
          }
          listOfUpdatedConfigs.push(monitor.id);
          return true;
        });
        this.debugLog(`Processing mw id: ${mwId}, monitors count: ${monitors?.length ?? 0}`);

        const { configsBySpaces, monitorSpaceIds } = this.mixParamsWithMonitors(
          monitors,
          paramsBySpace
        );

        await this.deployEditMonitors({
          allPrivateLocations,
          configsBySpaces,
          monitorSpaceIds,
          maintenanceWindows,
          deferredBumps,
        });

        if (isMissingMw) {
          const references = monitors.map(
            ({ id, type, namespaces, attributes }): MonitorMwReference => ({
              id,
              type,
              namespace: namespaces?.[0],
              maintenanceWindows: attributes[ConfigKey.MAINTENANCE_WINDOWS] || [],
            })
          );
          if (pendingMwRemovals) {
            pendingMwRemovals.push({ mwId, monitors: references });
          } else {
            await this.removeMwsFromMonitorConfigs({ mwId, monitors: references, soClient });
          }
        }
      }
    } finally {
      // close in a finally: the SO point-in-time generator has no cleanup of its
      // own, so an early exit would leak the PIT until its keep-alive expires
      finder.close().catch(() => {});
    }

    this.debugLog(`Syncing package policies for updated maintenance window id: ${mwId}`);
  }

  async syncAllPackagePolicies({
    allPrivateLocations,
    encryptedSavedObjects,
    soClient,
    spaceIdToSync,
    modifiedParamKeys,
    privateLocationId,
  }: {
    privateLocationId?: string;
    spaceIdToSync?: string;
    soClient: SavedObjectsClientContract;
    allPrivateLocations: PrivateLocationAttributes[];
    encryptedSavedObjects: EncryptedSavedObjectsPluginStart;
    modifiedParamKeys?: string[];
  }): Promise<{ failedCreatesBySpace: FailedCreatesBySpace[] }> {
    if (allPrivateLocations.length === 0) {
      this.debugLog('No private locations found, skipping sync of private location monitors');
      return { failedCreatesBySpace: [] };
    }

    const { configsBySpaces, monitorSpaceIds, maintenanceWindows } =
      await this.getAllMonitorConfigs({
        encryptedSavedObjects,
        soClient,
        privateLocationId,
        spaceId: spaceIdToSync,
        modifiedParamKeys,
      });

    if (monitorSpaceIds.size === 0) {
      this.debugLog(
        modifiedParamKeys
          ? 'No monitors found that use the modified parameters, skipping sync of private location monitors'
          : 'No monitors found, skipping sync of private location monitors'
      );
      return { failedCreatesBySpace: [] };
    }

    return this.serverSetup.fleet.runWithCache(async () => {
      this.debugLog(
        `Starting sync of private location monitors for spaces: ${Array.from(monitorSpaceIds).join(
          ', '
        )}`
      );
      const { failedCreatesBySpace } = await this.deployEditMonitors({
        allPrivateLocations: allPrivateLocations.filter(
          (loc) => loc.id === privateLocationId || !privateLocationId
        ),
        configsBySpaces,
        monitorSpaceIds,
        maintenanceWindows,
      });
      this.debugLog('Completed sync of private location monitors');
      return { failedCreatesBySpace };
    });
  }

  async deployEditMonitors({
    allPrivateLocations,
    configsBySpaces,
    monitorSpaceIds,
    maintenanceWindows,
    deferredBumps,
  }: {
    allPrivateLocations: PrivateLocationAttributes[];
    configsBySpaces: Record<string, SyncConfig[]>;
    monitorSpaceIds: Set<string>;
    maintenanceWindows: MaintenanceWindow[];
    deferredBumps?: Set<string>;
  }) {
    const { privateLocationAPI } = this.syntheticsMonitorClient;
    const failedCreatesBySpace: FailedCreatesBySpace[] = [];
    const failedMonitorIds: string[] = [];

    for (const spaceId of monitorSpaceIds) {
      const privateConfigs: Array<SyncConfig> = [];
      const monitors = configsBySpaces[spaceId];
      this.debugLog(`Processing spaceId: ${spaceId}, monitors count: ${monitors?.length ?? 0}`);
      if (!monitors) {
        continue;
      }
      for (const syncConfig of monitors) {
        const { privateLocations } = this.parseLocations(syncConfig.config);

        if (privateLocations.length > 0) {
          privateConfigs.push(syncConfig);
        }
      }
      if (privateConfigs.length > 0) {
        this.debugLog(
          `Syncing private configs for spaceId: ${spaceId}, privateConfigs count: ${privateConfigs.length}, ` +
            `monitors: [${privateConfigs.map(({ config }) => config.id).join(', ')}]`
        );

        const result = await privateLocationAPI.editMonitors(
          privateConfigs,
          allPrivateLocations,
          spaceId,
          maintenanceWindows,
          deferredBumps
        );

        if (result?.failedCreates && result.failedCreates.length > 0) {
          failedCreatesBySpace.push({ spaceId, count: result.failedCreates.length });
          failedMonitorIds.push(...getFailedMonitorIds(privateConfigs, result.failedCreates));
        }

        if (result?.failedUpdates && result.failedUpdates.length > 0) {
          this.serverSetup.logger.error(formatFailedUpdates(spaceId, result.failedUpdates));
          failedMonitorIds.push(...getFailedMonitorIds(privateConfigs, result.failedUpdates));
        }
      } else {
        this.debugLog(`No privateConfigs to sync for spaceId: ${spaceId}`);
      }
    }

    // Report rather than throw: this method is shared by the maintenance-window
    // and global-params sync paths, where aborting would silently skip the
    // monitors that come after the failure. Callers that need to retry the
    // recreate (the post-cleanup per-location sync) act on the returned list.
    if (failedCreatesBySpace.length > 0) {
      this.serverSetup.logger.error(formatFailedCreates(failedCreatesBySpace));
    }

    return { failedCreatesBySpace, failedMonitorIds };
  }

  async getAllMonitorConfigs({
    soClient,
    encryptedSavedObjects,
    spaceId = ALL_SPACES_ID,
    modifiedParamKeys,
    privateLocationId,
  }: {
    soClient: SavedObjectsClientContract;
    encryptedSavedObjects: EncryptedSavedObjectsPluginStart;
    spaceId?: string;
    modifiedParamKeys?: string[];
    privateLocationId?: string;
  }) {
    const paramsBySpacePromise = this.syntheticsMonitorClient.getSyntheticsParams({ spaceId });
    const maintenanceWindowsPromise = this.syntheticsMonitorClient.getMaintenanceWindows(spaceId);
    const monitorConfigRepository = new MonitorConfigRepository(
      soClient,
      encryptedSavedObjects.getClient()
    );

    const monitorsPromise = monitorConfigRepository.findDecryptedMonitors({
      spaceId,
      ...(privateLocationId && {
        filter: `${syntheticsMonitorAttributes}.locations.id:"${privateLocationId}"`,
      }),
    });

    const [paramsBySpace, monitors, maintenanceWindows] = await Promise.all([
      paramsBySpacePromise,
      monitorsPromise,
      maintenanceWindowsPromise,
    ]);

    return {
      ...this.mixParamsWithMonitors(monitors, paramsBySpace, { modifiedParamKeys }),
      maintenanceWindows,
    };
  }

  parseLocations(config: HeartbeatConfig) {
    const { locations } = config;

    const privateLocations = locations.filter((loc) => !loc.isServiceManaged);
    const publicLocations = locations.filter((loc) => loc.isServiceManaged);

    return { privateLocations, publicLocations };
  }

  mixParamsWithMonitors(
    monitors: Array<SavedObject<SyntheticsMonitorWithSecretsAttributes>>,
    paramsBySpace: Record<string, Record<string, string>>,
    options: { modifiedParamKeys?: string[] } = {}
  ) {
    const { modifiedParamKeys } = options;
    const configsBySpaces: Record<string, SyncConfig[]> = {};
    const monitorSpaceIds = new Set<string>();
    let skippedMonitorsCount = 0;

    for (const monitor of monitors) {
      const spaceId = monitor.namespaces?.[0];
      if (!spaceId) {
        continue;
      }

      const normalizedMonitor = normalizeSecrets(monitor).attributes as MonitorFields;
      const { cron, timezone } = normalizedMonitor[ConfigKey.SCHEDULE] ?? {};
      if (
        typeof cron === 'string' &&
        tryCronToUtcCron({ cron, timezone: timezone ?? DEFAULT_CRON_TIMEZONE }) === undefined
      ) {
        this.serverSetup.logger.warn(
          `[DeployPrivateLocationMonitors] The cron schedule of monitor ${monitor.id} no longer converts to UTC, deploying it at its derived interval`
        );
      }

      if (modifiedParamKeys && !monitorUsesGlobalParams(normalizedMonitor, modifiedParamKeys)) {
        skippedMonitorsCount++;
        continue;
      }

      monitorSpaceIds.add(spaceId);
      // Lightweight monitors only get their params through `globalParams`, so keep the
      // merged map: dropping it leaves `${key}` unresolved for monitor-level params.
      const { str: paramsString, params } = mixParamsWithGlobalParams(
        getParamsForSpace(paramsBySpace, spaceId),
        normalizedMonitor
      );

      if (!configsBySpaces[spaceId]) {
        configsBySpaces[spaceId] = [];
      }

      configsBySpaces[spaceId].push({
        config: formatHeartbeatRequest(
          {
            spaceId,
            monitor: normalizedMonitor,
            configId: monitor.id,
            kibanaUrl: this.serverSetup.basePath.publicBaseUrl ?? undefined,
          },
          paramsString
        ),
        globalParams: params,
      });
    }

    if (modifiedParamKeys && skippedMonitorsCount > 0) {
      this.debugLog(
        `Filtered out ${skippedMonitorsCount} monitors that do not use the modified parameters: ${modifiedParamKeys.join(
          ', '
        )}`
      );
    }

    return { configsBySpaces, monitorSpaceIds };
  }

  debugLog = (message: string) => {
    this.serverSetup.logger.debug(`[DeployPrivateLocationMonitors] ${message}`);
  };

  removeMwsFromMonitorConfigs = async ({
    mwId,
    monitors,
    soClient,
  }: {
    mwId: string;
    monitors: MonitorMwReference[];
    soClient: SavedObjectsClientContract;
  }) => {
    this.debugLog(
      `Removing maintenance window id: ${mwId} from monitors count: ${monitors?.length ?? 0}`
    );
    const toUpdateMonitors = monitors.map(({ id, type, namespace, maintenanceWindows }) => ({
      id,
      type,
      attributes: {
        [ConfigKey.MAINTENANCE_WINDOWS]: maintenanceWindows.filter((mw) => mw !== mwId),
      },
      namespace,
    }));

    const result = await soClient.bulkUpdate(toUpdateMonitors);
    this.debugLog(
      `Removed maintenance window id: ${mwId} from monitors, updated monitors count: ${result.saved_objects.length}`
    );
  };
}
