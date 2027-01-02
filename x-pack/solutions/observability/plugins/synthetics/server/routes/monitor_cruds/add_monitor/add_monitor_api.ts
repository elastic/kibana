/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidV4 } from 'uuid';
import type { SavedObject } from '@kbn/core-saved-objects-common/src/server_types';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { isValidNamespace } from '@kbn/fleet-plugin/common';
import { getPackagePolicySavedObjectType } from '@kbn/fleet-plugin/server/services/package_policy';
import { i18n } from '@kbn/i18n';
import type { MaintenanceWindow } from '@kbn/maintenance-windows-plugin/common';
import {
  legacySyntheticsMonitorTypeSingle,
  syntheticsMonitorAttributes,
  syntheticsMonitorSavedObjectType,
} from '../../../../common/types/saved_objects';
import { DeleteMonitorAPI } from '../services/delete_monitor_api';
import { InvalidNamespaceError } from './invalid_namespace_error';
import { parseMonitorLocations } from './utils';
import { MonitorValidationError } from '../monitor_validation';
import { getSavedObjectKqlFilter } from '../../common';
import type { PrivateLocationAttributes } from '../../../runtime_types/private_locations';
import { ConfigKey } from '../../../../common/constants/monitor_management';
import type {
  EncryptedSyntheticsMonitorAttributes,
  MonitorFields,
  ServiceLocations,
  SyntheticsMonitor,
} from '../../../../common/runtime_types';
import { MonitorTypeEnum } from '../../../../common/runtime_types';
import {
  getMaxAttempts,
  getMonitorLocations,
  getMonitorSchedule,
} from '../../../synthetics_service/project_monitor/normalizers/common_fields';
import {
  DEFAULT_FIELDS,
  DEFAULT_NAMESPACE_STRING,
} from '../../../../common/constants/monitor_defaults';
import { mergeHttpAuthDefaults } from '../../../../common/utils/merge_http_auth_defaults';
import { triggerTestNow } from '../../synthetics_service/test_now_monitor';
import { DefaultRuleService } from '../../default_alerts/default_alert_service';
import type { RouteContext } from '../../types';
import { formatTelemetryEvent, sendTelemetryEvents } from '../../telemetry/monitor_upgrade_sender';
import { formatKibanaNamespace } from '../../../../common/formatters';
import { getPrivateLocationsForNamespaces } from '../../../synthetics_service/get_private_locations';
import { resolveMaintenanceWindowsOrThrow } from '../../../synthetics_service/maintenance_windows/resolve_maintenance_windows';
import { PackagePolicyService } from '../../../synthetics_service/private_location/package_policy_service';

/**
 * Fleet bulkCreate reports saved-object 409s as plain `{ statusCode, error }`
 * objects, not `Error` instances. Package-policy ids are deterministic
 * (`${monitorId}-${locationId}`), so a conflict means that policy already
 * exists — typically a concurrent cleanup sync or a Fleet retry after the SO
 * write landed. Failing the create (and reverting) turns that into a 500.
 */
export const isPackagePolicyConflictFailure = (error: unknown): boolean => {
  if (error instanceof Error) {
    return SavedObjectsErrorHelpers.isConflictError(error);
  }
  if (error && typeof error === 'object') {
    const soError = error as { statusCode?: number; error?: string };
    return soError.statusCode === 409 || soError.error === 'Conflict';
  }
  return false;
};

export type CreateMonitorPayLoad = MonitorFields & {
  url?: string;
  host?: string;
  locations?: string[] | ServiceLocations;
  private_locations?: string[] | PrivateLocationAttributes[];
  schedule?: number | MonitorFields['schedule'];
};

export class AddEditMonitorAPI {
  routeContext: RouteContext;
  allPrivateLocations?: PrivateLocationAttributes[];
  constructor(routeContext: RouteContext) {
    this.routeContext = routeContext;
  }

  async syncNewMonitor({
    id,
    normalizedMonitor,
    savedObjectType,
  }: {
    id?: string;
    normalizedMonitor: SyntheticsMonitor;
    savedObjectType?: string;
  }) {
    const { server, syntheticsMonitorClient, spaceId } = this.routeContext;
    const newMonitorId = id ?? uuidV4();

    let monitorSavedObject: SavedObject<EncryptedSyntheticsMonitorAttributes> | null = null;
    const monitorWithNamespace = this.hydrateMonitorFields({
      normalizedMonitor,
      newMonitorId,
    });
    const monitorPrivateLocations = monitorWithNamespace[ConfigKey.LOCATIONS].filter(
      (loc) => !loc.isServiceManaged
    );
    const packagePolicyIds = monitorPrivateLocations.map((loc) => `${newMonitorId}-${loc.id}`);
    let soCreated = false;

    try {
      const packagePolicySoType = await getPackagePolicySavedObjectType();
      const references = monitorPrivateLocations.map((loc) => ({
        id: `${newMonitorId}-${loc.id}`,
        name: `${newMonitorId}-${loc.id}`,
        type: packagePolicySoType,
      }));

      const newMonitorPromise = this.routeContext.monitorConfigRepository.create({
        normalizedMonitor: monitorWithNamespace,
        id: newMonitorId,
        spaceId,
        savedObjectType,
        references: references.length > 0 ? references : undefined,
      });

      const syncErrorsPromise = syntheticsMonitorClient.addMonitors(
        [{ monitor: monitorWithNamespace as MonitorFields, id: newMonitorId }],
        this.allPrivateLocations ?? [],
        spaceId
      );

      const [soResult, syncResult] = await Promise.allSettled([
        newMonitorPromise,
        syncErrorsPromise,
      ]);
      soCreated = soResult.status === 'fulfilled';

      if (soResult.status === 'rejected') {
        throw soResult.reason;
      }
      if (syncResult.status === 'rejected') {
        throw syncResult.reason;
      }

      const [packagePolicyResult, syncErrors] = syncResult.value;

      if ((packagePolicyResult?.failed?.length ?? 0) > 0) {
        // Fleet reports saved object level failures (e.g. a policy id conflict) as plain
        // objects, so they have to be formatted explicitly to stay readable.
        const failed = packagePolicyResult.failed.filter(
          ({ error }) => !isPackagePolicyConflictFailure(error)
        );
        if (failed.length > 0) {
          const messages = failed.map(({ error }) =>
            error instanceof Error ? error.message : JSON.stringify(error)
          );
          throw new Error(messages.join(', '));
        }
      }

      monitorSavedObject = soResult.value;

      sendTelemetryEvents(
        server.logger,
        server.telemetry,
        formatTelemetryEvent({
          errors: syncErrors,
          monitor: monitorSavedObject,
          isInlineScript: Boolean((normalizedMonitor as MonitorFields)[ConfigKey.SOURCE_INLINE]),
          stackVersion: server.stackVersion,
        })
      );

      return {
        errors: syncErrors,
        newMonitor: {
          ...monitorSavedObject,
          attributes: { ...monitorWithNamespace, ...monitorSavedObject.attributes },
        },
      };
    } catch (e) {
      e.message = `${e.message}, monitor name: ${monitorWithNamespace[ConfigKey.NAME]}`;
      await this.revertMonitorIfCreated({
        newMonitorId,
        packagePolicyIds,
        soCreated,
      });

      throw e;
    }
  }

  validateMonitorType(monitorFields: MonitorFields, previousMonitor?: MonitorFields) {
    const { [ConfigKey.MONITOR_TYPE]: monitorType } = monitorFields;
    if (previousMonitor) {
      const { [ConfigKey.MONITOR_TYPE]: prevMonitorType } = previousMonitor;

      if (monitorType !== prevMonitorType) {
        // monitor type cannot be changed
        throw new MonitorValidationError({
          valid: false,
          reason: i18n.translate('xpack.synthetics.createMonitor.validation.monitorTypeChanged', {
            defaultMessage:
              'Monitor type cannot be changed from {prevMonitorType} to {monitorType}.',
            values: {
              prevMonitorType,
              monitorType,
            },
          }),
          details: '',
          payload: monitorFields,
        });
      }
    }
  }

  async normalizeMonitor(
    requestPayload: CreateMonitorPayLoad,
    monitorPayload: CreateMonitorPayLoad,
    prevLocations?: MonitorFields['locations'],
    maintenanceWindows: MaintenanceWindow[] = [],
    resolvedPrivateLocations?: PrivateLocationAttributes[]
  ) {
    const { syntheticsMonitorClient, request } = this.routeContext;
    const internal = Boolean((request.query as { internal?: boolean })?.internal);
    const {
      locations,
      private_locations: privateLocations,
      schedule,
      retest_on_failure: retestOnFailure,
      url: rawUrl,
      host: rawHost,
      ...rest
    } = requestPayload;
    const monitor = rest as MonitorFields;

    const monitorType = monitor[ConfigKey.MONITOR_TYPE];
    if (monitorType === MonitorTypeEnum.HTTP && !monitor.name) {
      monitor.name = monitor.urls;
    }

    const defaultFields = DEFAULT_FIELDS[monitorType];

    const maintenanceWindowRefs = monitor[ConfigKey.MAINTENANCE_WINDOWS];
    let resolvedMaintenanceWindows = maintenanceWindowRefs;
    if (maintenanceWindowRefs && maintenanceWindowRefs.length > 0) {
      resolvedMaintenanceWindows = resolveMaintenanceWindowsOrThrow(
        maintenanceWindowRefs,
        maintenanceWindows
      );
    }

    let locationsVal: MonitorFields['locations'] = [];

    if (!locations && !privateLocations && prevLocations) {
      locationsVal = prevLocations;

      const prevPrivateLocations = prevLocations.filter((loc) => !loc.isServiceManaged);
      if (prevPrivateLocations.length > 0) {
        this.allPrivateLocations =
          resolvedPrivateLocations ?? (await this.getPrivateLocationsForMonitorSpaces(monitor));
      }
    } else {
      const monitorLocations = parseMonitorLocations(monitorPayload, prevLocations, internal);

      if (monitorLocations.privateLocations.length > 0) {
        this.allPrivateLocations =
          resolvedPrivateLocations ?? (await this.getPrivateLocationsForMonitorSpaces(monitor));
      } else {
        this.allPrivateLocations = [];
      }

      locationsVal = getMonitorLocations({
        monitorLocations,
        allPublicLocations: syntheticsMonitorClient.serviceManagedLocations.locations,
        allPrivateLocations: this.allPrivateLocations,
      });
    }

    const normalized = {
      ...DEFAULT_FIELDS[monitorType],
      ...monitor,
      [ConfigKey.SCHEDULE]: getMonitorSchedule(schedule ?? defaultFields[ConfigKey.SCHEDULE]),
      [ConfigKey.MAX_ATTEMPTS]: getMaxAttempts(retestOnFailure, monitor[ConfigKey.MAX_ATTEMPTS]),
      [ConfigKey.LOCATIONS]: locationsVal,
      [ConfigKey.MAINTENANCE_WINDOWS]:
        resolvedMaintenanceWindows ?? defaultFields?.[ConfigKey.MAINTENANCE_WINDOWS] ?? [],
    } as MonitorFields;

    return monitorType === MonitorTypeEnum.HTTP ? mergeHttpAuthDefaults(normalized) : normalized;
  }

  private async getPrivateLocationsForMonitorSpaces(monitor: MonitorFields) {
    const monitorSpaces = monitor[ConfigKey.KIBANA_SPACES] ?? [];
    const namespacesForLookup = [...new Set([this.routeContext.spaceId, ...monitorSpaces])].filter(
      Boolean
    );
    const internalClient =
      this.routeContext.server.coreStart.savedObjects.createInternalRepository();
    return getPrivateLocationsForNamespaces(internalClient, namespacesForLookup);
  }

  async validateUniqueMonitorName(name: string, id?: string) {
    const { monitorConfigRepository } = this.routeContext;
    const kqlFilter = getSavedObjectKqlFilter({ field: 'name.keyword', values: name });
    const { total } = await monitorConfigRepository.find({
      perPage: 0,
      filter: id
        ? `${kqlFilter} and not (${syntheticsMonitorAttributes}.config_id: ${id})`
        : kqlFilter,
    });

    if (total > 0) {
      return i18n.translate('xpack.synthetics.createMonitor.validation.uniqueName', {
        defaultMessage: 'Monitor name must be unique, "{name}" already exists.',
        values: { name },
      });
    }
  }

  initDefaultAlerts(name: string) {
    const { server, savedObjectsClient, context } = this.routeContext;

    try {
      // we do this async, so we don't block the user, error handling will be done on the UI via separate api
      const defaultAlertService = new DefaultRuleService(context, server, savedObjectsClient);
      defaultAlertService
        .setupDefaultRules()
        .then(() => {
          server.logger.debug(`Successfully created default alert for monitor: ${name}`);
        })
        .catch((error) => {
          server.logger.error(`Error creating default alert: ${error} for monitor: ${name}`, {
            error,
          });
        });
    } catch (error) {
      server.logger.error(`Error creating default alert: ${error} for monitor: ${name}`, { error });
    }
  }

  setupGettingStarted = (configId: string) => {
    const { server, request } = this.routeContext;

    try {
      const { gettingStarted } = request.query;

      if (gettingStarted) {
        // ignore await, since we don't want to block the response
        triggerTestNow(configId, this.routeContext)
          .then(() => {
            server.logger.debug(`Successfully triggered test for monitor: ${configId}`);
          })
          .catch((error) => {
            server.logger.error(
              `Error triggering test for monitor: ${configId}, Error: ${error.message}`,
              {
                error,
              }
            );
          });
      }
    } catch (error) {
      server.logger.error(`Error triggering test for getting started monitor: ${configId}`, {
        error,
      });
    }
  };

  hydrateMonitorFields({
    newMonitorId,
    normalizedMonitor,
    namespaceProvided,
  }: {
    newMonitorId: string;
    normalizedMonitor: SyntheticsMonitor;
    /**
     * Whether the caller sent a `namespace` for this monitor. Defaults to looking at the request
     * body, which only works when the body is the monitor itself (not for bulk requests).
     */
    namespaceProvided?: boolean;
  }) {
    const { request } = this.routeContext;

    const { preserve_namespace: preserveNamespace, gettingStarted } = request.query as {
      preserve_namespace?: boolean;
      gettingStarted?: boolean;
    };
    // When the caller explicitly provides a namespace we honor it verbatim (even `default`).
    // Only when it is omitted do we fall back to the Kibana space namespace. See issue #221335.
    // The Getting Started flow always sends the `default` namespace from its static defaults rather
    // than one the user chose, so it keeps deriving the namespace from the space.
    const isNamespaceProvided =
      !gettingStarted &&
      (namespaceProvided ??
        (request.body as CreateMonitorPayLoad | undefined)?.[ConfigKey.NAMESPACE] !== undefined);
    return {
      ...normalizedMonitor,
      [ConfigKey.MONITOR_QUERY_ID]:
        normalizedMonitor[ConfigKey.CUSTOM_HEARTBEAT_ID] || newMonitorId,
      [ConfigKey.CONFIG_ID]: newMonitorId,
      // `preserve_namespace` keeps the value as sent, but it is still validated like any other.
      [ConfigKey.NAMESPACE]: this.getMonitorNamespace(
        normalizedMonitor[ConfigKey.NAMESPACE],
        preserveNamespace || isNamespaceProvided
      ),
    };
  }

  getMonitorNamespace(configuredNamespace: string, isNamespaceProvided = false) {
    const { spaceId } = this.routeContext;
    const kibanaNamespace = formatKibanaNamespace(spaceId);
    const namespace =
      !isNamespaceProvided && configuredNamespace === DEFAULT_NAMESPACE_STRING
        ? kibanaNamespace
        : configuredNamespace;
    const { error } = isValidNamespace(namespace);
    if (error) {
      throw new InvalidNamespaceError(
        `Cannot save monitor. Monitor namespace is invalid: ${error}`
      );
    }
    return namespace;
  }

  async revertMonitorIfCreated({
    newMonitorId,
    packagePolicyIds = [],
    soCreated = true,
  }: {
    newMonitorId: string;
    packagePolicyIds?: string[];
    soCreated?: boolean;
  }) {
    const { server, spaceId, monitorConfigRepository } = this.routeContext;
    try {
      const encryptedMonitor = soCreated ? await monitorConfigRepository.get(newMonitorId) : null;
      if (encryptedMonitor) {
        const deleteMonitorAPI = new DeleteMonitorAPI(this.routeContext);
        await deleteMonitorAPI.execute({ monitorIds: [newMonitorId] });
        await monitorConfigRepository.bulkDelete([
          { id: newMonitorId, type: syntheticsMonitorSavedObjectType },
          { id: newMonitorId, type: legacySyntheticsMonitorTypeSingle },
        ]);
      }
    } catch (error) {
      server.logger.error(
        `Unable to revert monitor saved object with id ${newMonitorId}, Error: ${error.message}`,
        {
          error,
        }
      );
    }

    // Saved-monitor policies are owned by DeleteMonitorAPI; orphan cleanup is only for unsaved creates.
    if (soCreated || packagePolicyIds.length === 0) {
      return;
    }

    const ownedByExistingMonitor = Boolean(
      await monitorConfigRepository.get(newMonitorId).catch(() => null)
    );
    if (ownedByExistingMonitor) {
      return;
    }

    try {
      await new PackagePolicyService(server).bulkDelete({
        policyIdsToDelete: packagePolicyIds,
        spaceId,
      });
    } catch (error) {
      server.logger.error(
        `Unable to revert package policies [${packagePolicyIds.join(
          ', '
        )}] for monitor with id ${newMonitorId}, Error: ${error.message}`,
        { error }
      );
    }
  }
}
