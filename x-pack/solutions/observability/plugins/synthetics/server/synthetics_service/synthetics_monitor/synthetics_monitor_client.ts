/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { SavedObject } from '@kbn/core/server';
import type { MaintenanceWindow } from '@kbn/maintenance-windows-plugin/common';
import { ALL_SPACES_ID } from '@kbn/spaces-plugin/common/constants';
import type { SyntheticsServerSetup } from '../../types';
import { normalizeSecrets, redactInspectedSecrets } from '../utils';
import type { PrivateConfig } from '../private_location/synthetics_private_location';
import { getSyntheticsParams } from '../get_synthetics_params';
import { getMaintenanceWindows } from '../maintenance_windows/get_maintenance_windows';
import { SyntheticsPrivateLocation } from '../private_location/synthetics_private_location';
import type { ServiceManagedLocations } from '../service_managed_locations';
import type {
  EncryptedSyntheticsMonitorAttributes,
  HeartbeatConfig,
  MonitorFields,
  MonitorServiceLocation,
  SyntheticsMonitorWithId,
  SyntheticsMonitorWithSecretsAttributes,
} from '../../../common/runtime_types';
import {
  ConfigKey,
  ScheduleUnit,
  type SyntheticsPrivateLocations,
} from '../../../common/runtime_types';
import type { ConfigData } from '../formatters/public_formatters/format_configs';
import {
  formatHeartbeatRequest,
  mixParamsWithGlobalParams,
} from '../formatters/public_formatters/format_configs';
import { getParamsForSpaces } from '../formatters/param_utils';
import type { PrivateLocationAttributes } from '../../runtime_types/private_locations';
export const LIGHTWEIGHT_TEST_NOW_RUN = 'LIGHTWEIGHT_SYNTHETICS_TEST_NOW_RUN';
export const BROWSER_TEST_NOW_RUN = 'BROWSER_SYNTHETICS_TEST_NOW_RUN';
const LONG_TIME_MONTH = '43800';

const getEffectiveMonitorSpaces = (
  monitorSpaces: readonly string[] | undefined,
  fallbackSpaceId: string
): string[] => {
  const uniqueSpaces = [...new Set((monitorSpaces ?? []).filter(Boolean))];
  if (uniqueSpaces.length === 0) {
    return [fallbackSpaceId];
  }
  if (uniqueSpaces.includes(ALL_SPACES_ID)) {
    return [ALL_SPACES_ID];
  }
  return uniqueSpaces;
};

const getParamsFetchOptions = (
  monitorSpaceLists: ReadonlyArray<readonly string[]>,
  spaceId: string
): { spaceId: string } | { spaceIds: string[] } => {
  const allSpaces = [...new Set(monitorSpaceLists.flat().filter(Boolean))];
  if (allSpaces.length === 0 || (allSpaces.length === 1 && allSpaces[0] === spaceId)) {
    return { spaceId };
  }
  if (allSpaces.includes(ALL_SPACES_ID)) {
    return { spaceId: ALL_SPACES_ID };
  }
  return { spaceIds: allSpaces };
};

const getMaintenanceWindowsFetchTarget = (
  monitorSpaceLists: ReadonlyArray<readonly string[]>,
  spaceId: string
): string | string[] => {
  const allSpaces = [...new Set(monitorSpaceLists.flat().filter(Boolean))];
  if (allSpaces.length === 0 || (allSpaces.length === 1 && allSpaces[0] === spaceId)) {
    return spaceId;
  }
  if (allSpaces.includes(ALL_SPACES_ID)) {
    return ALL_SPACES_ID;
  }
  return allSpaces;
};

export class SyntheticsMonitorClient {
  public server: SyntheticsServerSetup;
  public serviceManagedLocations: ServiceManagedLocations;
  public privateLocationAPI: SyntheticsPrivateLocation;

  constructor(serviceManagedLocations: ServiceManagedLocations, server: SyntheticsServerSetup) {
    this.server = server;
    this.serviceManagedLocations = serviceManagedLocations;
    this.privateLocationAPI = new SyntheticsPrivateLocation(server);
  }

  getSyntheticsParams(options?: Parameters<typeof getSyntheticsParams>[1]) {
    return getSyntheticsParams(this.server, options);
  }

  getMaintenanceWindows(spaceId: string | string[]) {
    return getMaintenanceWindows(this.server, spaceId);
  }

  async addMonitors(
    monitors: Array<{ monitor: MonitorFields; id: string }>,
    allPrivateLocations: SyntheticsPrivateLocations,
    spaceId: string,
    maintenanceWindows?: MaintenanceWindow[]
  ) {
    const privateConfigs: PrivateConfig[] = [];
    const publicConfigs: ConfigData[] = [];

    const monitorSpaceLists = monitors.map(({ monitor }) =>
      getEffectiveMonitorSpaces(monitor.spaces, spaceId)
    );
    const [paramsBySpace, resolvedMaintenanceWindows] = await Promise.all([
      this.getSyntheticsParams(getParamsFetchOptions(monitorSpaceLists, spaceId)),
      maintenanceWindows
        ? Promise.resolve(maintenanceWindows)
        : this.getMaintenanceWindows(getMaintenanceWindowsFetchTarget(monitorSpaceLists, spaceId)),
    ]);

    for (let i = 0; i < monitors.length; i++) {
      const monitorObj = monitors[i];
      const { formattedConfig, params, config } = await this.formatConfigWithParams(
        monitorObj,
        spaceId,
        paramsBySpace,
        monitorSpaceLists[i]
      );

      const { privateLocations, publicLocations } = this.parseLocations(formattedConfig);
      if (privateLocations.length > 0) {
        privateConfigs.push({
          config: formattedConfig,
          globalParams: params,
          spaces: monitorSpaceLists[i],
        });
      }

      if (publicLocations.length > 0) {
        publicConfigs.push(config);
      }
    }

    const newPolicies = this.privateLocationAPI.createPackagePolicies(
      privateConfigs,
      allPrivateLocations,
      spaceId,
      resolvedMaintenanceWindows
    );

    const syncErrors = this.serviceManagedLocations.addMonitors(
      publicConfigs,
      resolvedMaintenanceWindows
    );

    return await Promise.all([newPolicies, syncErrors]);
  }

  async editMonitors(
    monitors: Array<{
      monitor: MonitorFields;
      id: string;
      decryptedPreviousMonitor: SavedObject<SyntheticsMonitorWithSecretsAttributes>;
    }>,
    allPrivateLocations: SyntheticsPrivateLocations,
    spaceId: string
  ) {
    const privateConfigs: PrivateConfig[] = [];

    const publicConfigs: ConfigData[] = [];
    const deletedPublicConfigs: ConfigData[] = [];

    const monitorSpaceLists = monitors.map(({ monitor, decryptedPreviousMonitor }) =>
      getEffectiveMonitorSpaces(
        monitor.spaces?.length ? monitor.spaces : decryptedPreviousMonitor.namespaces,
        spaceId
      )
    );
    const paramsBySpace = await this.getSyntheticsParams(
      getParamsFetchOptions(monitorSpaceLists, spaceId)
    );
    const maintenanceWindows = await this.getMaintenanceWindows(
      getMaintenanceWindowsFetchTarget(monitorSpaceLists, spaceId)
    );

    for (let i = 0; i < monitors.length; i++) {
      const editedMonitor = monitors[i];
      const resolvedGlobalParams = getParamsForSpaces(paramsBySpace, monitorSpaceLists[i]);
      const { str: paramsString, params } = mixParamsWithGlobalParams(
        resolvedGlobalParams,
        editedMonitor.monitor
      );

      const configData: ConfigData = {
        spaceId,
        params: resolvedGlobalParams,
        monitor: editedMonitor.monitor,
        configId: editedMonitor.id,
        kibanaUrl: this.server.basePath.publicBaseUrl ?? undefined,
      };

      const editedConfig = formatHeartbeatRequest(configData, paramsString);
      const { publicLocations, privateLocations } = this.parseLocations(editedConfig);
      if (publicLocations.length > 0) {
        publicConfigs.push(configData);
      }

      const deletedPublicConfig = this.hasDeletedPublicLocations(
        publicLocations,
        editedMonitor.decryptedPreviousMonitor
      );

      if (deletedPublicConfig) {
        deletedPublicConfigs.push({
          ...deletedPublicConfig,
          params: resolvedGlobalParams,
          spaceId,
        });
      }

      if (
        privateLocations.length > 0 ||
        this.hasPrivateLocations(editedMonitor.decryptedPreviousMonitor)
      ) {
        privateConfigs.push({
          config: editedConfig,
          globalParams: params,
          spaces: monitorSpaceLists[i],
        });
      }
    }

    if (deletedPublicConfigs.length > 0) {
      await this.serviceManagedLocations.deleteMonitors(deletedPublicConfigs);
    }

    const privateEditPromise = this.privateLocationAPI.editMonitors(
      privateConfigs,
      allPrivateLocations,
      spaceId,
      maintenanceWindows
    );

    const publicConfigsPromise = this.serviceManagedLocations.editMonitors(
      publicConfigs,
      true,
      maintenanceWindows
    );

    const [publicSyncErrors, privateEditResponse] = await Promise.all([
      publicConfigsPromise,
      privateEditPromise,
    ]);

    const { failedUpdates: failedPolicyUpdates } = privateEditResponse;

    return { failedPolicyUpdates, publicSyncErrors };
  }
  /**
   * Creates the package policies of the given monitors for a single private location,
   * without touching their other locations.
   */
  async addPrivateLocationPackagePolicies({
    monitors,
    locationId,
    allPrivateLocations,
    spaceId,
  }: {
    monitors: Array<{ monitor: MonitorFields; id: string; namespaces?: string[] }>;
    locationId: string;
    allPrivateLocations: SyntheticsPrivateLocations;
    spaceId: string;
  }) {
    const monitorSpaceLists = monitors.map(({ monitor, namespaces }) =>
      getEffectiveMonitorSpaces(namespaces?.length ? namespaces : monitor.spaces, spaceId)
    );
    const paramsBySpace = await this.getSyntheticsParams(
      getParamsFetchOptions(monitorSpaceLists, spaceId)
    );
    const maintenanceWindows = await this.getMaintenanceWindows(
      getMaintenanceWindowsFetchTarget(monitorSpaceLists, spaceId)
    );

    const privateConfigs: PrivateConfig[] = [];
    for (let i = 0; i < monitors.length; i++) {
      const monitorObj = monitors[i];
      const { formattedConfig, params } = await this.formatConfigWithParams(
        monitorObj,
        spaceId,
        paramsBySpace,
        monitorSpaceLists[i]
      );
      privateConfigs.push({
        config: {
          ...formattedConfig,
          locations: formattedConfig.locations.filter(
            (loc) => !loc.isServiceManaged && loc.id === locationId
          ),
        },
        globalParams: params,
        spaces: monitorSpaceLists[i],
      });
    }

    return this.privateLocationAPI.createPackagePolicies(
      privateConfigs,
      allPrivateLocations,
      spaceId,
      maintenanceWindows
    );
  }

  async deleteMonitors(monitors: SyntheticsMonitorWithId[], spaceId: string) {
    const privateDeletePromise = this.privateLocationAPI.deleteMonitors(monitors, spaceId);

    const publicDeletePromise = this.serviceManagedLocations.deleteMonitors(
      monitors.map((monitor) => ({ spaceId, monitor, configId: monitor.config_id, params: {} }))
    );
    const [pubicResponse] = await Promise.all([publicDeletePromise, privateDeletePromise]);

    return pubicResponse;
  }

  async testNowConfigs(
    monitor: { monitor: MonitorFields; id: string; testRunId: string; namespaces?: string[] },
    allPrivateLocations: PrivateLocationAttributes[],
    spaceId: string,
    runOnce?: true
  ) {
    let privateConfig: PrivateConfig | undefined;
    let publicConfig: ConfigData | undefined;

    // Only use saved-object `namespaces` supplied by trusted saved-monitor callers
    // (`test_now_monitor`). Untrusted draft runs (`run_once_monitor`) omit it and
    // stay scoped to the active request `spaceId` to avoid cross-space secret reads.
    const monitorSpaces = monitor.namespaces?.length
      ? getEffectiveMonitorSpaces(monitor.namespaces, spaceId)
      : [spaceId];
    const paramsBySpace = await this.getSyntheticsParams(
      getParamsFetchOptions([monitorSpaces], spaceId)
    );

    const { formattedConfig, params, config } = await this.formatConfigWithParams(
      monitor,
      spaceId,
      paramsBySpace,
      monitorSpaces
    );

    const { privateLocations, publicLocations } = this.parseLocations(formattedConfig);
    if (privateLocations.length > 0) {
      privateConfig = {
        config: {
          ...formattedConfig,
          [ConfigKey.SCHEDULE]: {
            number: LONG_TIME_MONTH,
            unit: ScheduleUnit.MINUTES,
          },
          [ConfigKey.ENABLED]: true,
        },
        globalParams: params,
        spaces: monitorSpaces,
      };
    }

    if (publicLocations.length > 0) {
      publicConfig = config;
      // making it enabled, even if it's disabled in the UI
      publicConfig.monitor.enabled = true;
      publicConfig.testRunId = monitor.testRunId;
      if (runOnce) {
        publicConfig.runOnce = true;
      }
    }

    const newPolicies = this.privateLocationAPI.createPackagePolicies(
      privateConfig ? [privateConfig] : [],
      allPrivateLocations,
      spaceId,
      [],
      monitor.testRunId,
      runOnce
    );

    const syncErrors = this.serviceManagedLocations.runMonitorOnce(publicConfig);

    const [policies, publicErrors] = await Promise.all([newPolicies, syncErrors]);
    const errors = [...(publicErrors ?? []), ...(policies.errors ?? [])];

    return [policies, errors.length > 0 ? errors : undefined] as const;
  }

  hasPrivateLocations(previousMonitor: SavedObject<EncryptedSyntheticsMonitorAttributes>) {
    const { locations } = previousMonitor.attributes;

    return locations.some((loc) => !loc.isServiceManaged);
  }

  hasDeletedPublicLocations(
    updatedLocations: MonitorServiceLocation[],
    decryptedPreviousMonitor: SavedObject<SyntheticsMonitorWithSecretsAttributes>
  ) {
    const { locations } = decryptedPreviousMonitor.attributes;

    const prevPublicLocations = locations.filter((loc) => loc.isServiceManaged);

    const missingPublicLocations = prevPublicLocations.filter((prevLoc) => {
      return !updatedLocations.some((updatedLoc) => updatedLoc.id === prevLoc.id);
    });
    if (missingPublicLocations.length > 0) {
      const { attributes: normalizedPreviousMonitor } = normalizeSecrets(decryptedPreviousMonitor);
      normalizedPreviousMonitor.locations = missingPublicLocations;

      return {
        monitor: normalizedPreviousMonitor,
        configId: decryptedPreviousMonitor.id,
      };
    }
  }

  parseLocations(config: HeartbeatConfig) {
    const { locations } = config;

    const privateLocations = locations.filter((loc) => !loc.isServiceManaged);
    const publicLocations = locations.filter((loc) => loc.isServiceManaged);

    return { privateLocations, publicLocations };
  }

  async formatConfigWithParams(
    monitorObj: { monitor: MonitorFields; id: string },
    spaceId: string,
    paramsBySpace: Record<string, Record<string, string>>,
    monitorSpaces?: readonly string[]
  ) {
    const { monitor, id } = monitorObj;
    const resolvedGlobalParams = getParamsForSpaces(
      paramsBySpace,
      monitorSpaces?.length ? monitorSpaces : [spaceId]
    );
    const config = {
      spaceId,
      monitor,
      configId: id,
      params: resolvedGlobalParams,
      kibanaUrl: this.server.basePath.publicBaseUrl ?? undefined,
    };

    const { str: paramsString, params } = mixParamsWithGlobalParams(resolvedGlobalParams, monitor);

    const formattedConfig = formatHeartbeatRequest(config, paramsString);
    return { formattedConfig, params, config };
  }

  async inspectMonitor(
    monitorObj: { monitor: MonitorFields; id: string },
    allPrivateLocations: PrivateLocationAttributes[],
    spaceId: string,
    hideParams: boolean,
    canSave: boolean
  ) {
    const privateConfigs: PrivateConfig[] = [];
    const paramsBySpace = await this.getSyntheticsParams({
      spaceId,
      canSave,
      hideParams,
    });
    const maintenanceWindows = await this.getMaintenanceWindows(spaceId);

    const { formattedConfig, params, config } = await this.formatConfigWithParams(
      monitorObj,
      spaceId,
      paramsBySpace
    );

    if (hideParams) {
      formattedConfig.params = hideParamsHelper(formattedConfig.params);
      config.monitor.params = hideParamsHelper(config.monitor.params);
    }

    const { privateLocations, publicLocations } = this.parseLocations(formattedConfig);
    if (privateLocations.length > 0) {
      privateConfigs.push({ config: formattedConfig, globalParams: params });
    }

    const publicPromise = this.serviceManagedLocations.inspectMonitor(
      publicLocations.length > 0 ? config : null,
      maintenanceWindows
    );
    const privatePromise = this.privateLocationAPI.inspectPackagePolicy({
      privateConfig: privateConfigs?.[0],
      allPrivateLocations,
      maintenanceWindows,
      spaceId,
    });

    const [publicConfigs, privateConfig] = await Promise.all([publicPromise, privatePromise]);
    return {
      publicConfigs: redactInspectedSecrets(publicConfigs),
      privateConfig: redactInspectedSecrets(privateConfig),
    };
  }
}

const hideParamsHelper = (params?: string) => {
  if (!params) return params;

  const parsedParams = JSON.parse(params);
  // replace all values with '***'
  const newParams = Object.create(null);
  Object.keys(parsedParams).forEach((key) => {
    newParams[key] = '"********"';
  });

  return JSON.stringify(newParams);
};
