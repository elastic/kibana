/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DocLinksServiceSetup, IClusterClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { RouteDeprecationInfo } from '@kbn/core-http-server';
import { ApiPrivileges } from '@kbn/core-security-server';
import { isResponseError } from '@kbn/es-errors';

export const MANAGE_TASK_MANAGER_API_PRIVILEGE = `api:${ApiPrivileges.manage('taskManager')}`;

/**
 * Deprecation info for the public monitoring routes, which will return 403 to unprivileged callers in 10.0.
 */
export const getMonitoringRouteDeprecation = (
  docLinks: DocLinksServiceSetup
): RouteDeprecationInfo => ({
  documentationUrl: docLinks.links.taskManager.healthMonitoring,
  severity: 'warning',
  message:
    'Starting in 10.0, this API will return 403 to callers without the manage_taskManager Kibana privilege or the monitor cluster privilege. Callers with either privilege are not affected.',
  reason: { type: 'deprecate' },
});

const MONITOR_CLUSTER_PRIVILEGE = 'monitor';

export interface MonitoringPrivileges {
  /** Whether the caller may see per-task-type monitoring data and reset metric counters. */
  isPrivileged: boolean;
  hasManageTaskManager: boolean;
}

export interface CheckMonitoringPrivilegesOpts {
  request: KibanaRequest;
  getClusterClient: () => Promise<IClusterClient>;
  kibanaIndexName: string;
  getIsSecurityDisabled: () => boolean;
  logger: Logger;
}

const SECURITY_DISABLED_PRIVILEGES: MonitoringPrivileges = {
  isPrivileged: true,
  hasManageTaskManager: false,
};

const NO_PRIVILEGES: MonitoringPrivileges = {
  isPrivileged: false,
  hasManageTaskManager: false,
};

// Elasticsearch doesn't register the security REST handlers when security is disabled.
const isSecurityDisabledError = (error: unknown): boolean => {
  if (!isResponseError(error) || error.statusCode !== 400) {
    return false;
  }
  const { body } = error.meta;
  const reason =
    typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
  return typeof reason === 'string' && reason.startsWith('no handler found for uri [/_security/');
};

/**
 * Checks whether the caller has the Kibana `manage_taskManager` API privilege or the ES cluster `monitor` privilege.
 */
export const checkMonitoringPrivileges = async ({
  request,
  getClusterClient,
  kibanaIndexName,
  getIsSecurityDisabled,
  logger,
}: CheckMonitoringPrivilegesOpts): Promise<MonitoringPrivileges> => {
  if (getIsSecurityDisabled()) {
    return SECURITY_DISABLED_PRIVILEGES;
  }

  const application = `kibana-${kibanaIndexName}`;
  try {
    const clusterClient = await getClusterClient();
    const { cluster, application: applicationPrivileges } = await clusterClient
      .asScoped(request)
      .asCurrentUser.security.hasPrivileges({
        cluster: [MONITOR_CLUSTER_PRIVILEGE],
        application: [
          {
            application,
            resources: ['*'],
            privileges: [MANAGE_TASK_MANAGER_API_PRIVILEGE],
          },
        ],
      });

    const hasManageTaskManager =
      applicationPrivileges?.[application]?.['*']?.[MANAGE_TASK_MANAGER_API_PRIVILEGE] === true;
    const hasClusterMonitor = cluster?.[MONITOR_CLUSTER_PRIVILEGE] === true;

    return { isPrivileged: hasManageTaskManager || hasClusterMonitor, hasManageTaskManager };
  } catch (error) {
    if (isSecurityDisabledError(error) || getIsSecurityDisabled()) {
      return SECURITY_DISABLED_PRIVILEGES;
    }
    logger.warn(
      `Unable to check Task Manager monitoring privileges, returning redacted data: ${error.message}`
    );
    return NO_PRIVILEGES;
  }
};
