/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable } from 'stream';
import type { CoreStart, Logger } from '@kbn/core/server';
import { SavedObjectsClient, SavedObjectsErrorHelpers } from '@kbn/core/server';
import { getSystemEventsDashboardId } from '../../../../common/domain/system_events';
import {
  SYSTEM_EVENTS_DASHBOARD_VERSION,
  buildSystemEventsDashboard,
} from './system_events_dashboard';

const DASHBOARD_TYPE = 'dashboard';

export interface SystemEventsDashboardClient {
  /**
   * Installs the dashboard unless the installed one is current: at this version and reading
   * `latestEntitiesIndex`. Returns false when the dashboard type is not registered, or when a
   * dashboard that Entity Store does not manage holds the id.
   */
  install(latestEntitiesIndex: string): Promise<boolean>;
  /** Deletes the dashboard, unless a dashboard that Entity Store does not manage holds the id. */
  uninstall(): Promise<void>;
}

/**
 * Manages the per-space system events dashboard as the internal user, so any user who can
 * install Entity Store gets it, without needing dashboard write access.
 */
export const createSystemEventsDashboardClient = ({
  savedObjects,
  namespace,
  logger,
}: {
  savedObjects: CoreStart['savedObjects'];
  namespace: string;
  logger: Logger;
}): SystemEventsDashboardClient => {
  const soNamespace = namespace === 'default' ? undefined : namespace;
  const dashboardId = getSystemEventsDashboardId(namespace);
  const isDashboardTypeRegistered = () =>
    savedObjects.getTypeRegistry().getType(DASHBOARD_TYPE) !== undefined;
  const getClient = () => new SavedObjectsClient(savedObjects.createInternalRepository());

  const getInstalled = async (): Promise<
    { managed: boolean; version: number; panelsJSON: string } | undefined
  > => {
    try {
      const { managed, attributes } = await getClient().get<{
        version?: number;
        panelsJSON?: string;
      }>(DASHBOARD_TYPE, dashboardId, { namespace: soNamespace });
      return {
        managed: managed === true,
        version: attributes.version ?? 0,
        panelsJSON: attributes.panelsJSON ?? '',
      };
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  };

  return {
    install: async (latestEntitiesIndex) => {
      if (!isDashboardTypeRegistered()) {
        logger.debug('Dashboard saved object type is not registered; skipping dashboard install');
        return false;
      }
      const installed = await getInstalled();
      if (installed && !installed.managed) {
        logger.warn(`Dashboard ${dashboardId} is not managed by Entity Store; leaving it as is`);
        return false;
      }
      if (
        installed &&
        installed.version >= SYSTEM_EVENTS_DASHBOARD_VERSION &&
        installed.panelsJSON.includes(latestEntitiesIndex)
      ) {
        return true;
      }

      const client = getClient();
      const result = await savedObjects.createImporter(client).import({
        readStream: Readable.from([buildSystemEventsDashboard(namespace, latestEntitiesIndex)]),
        overwrite: true,
        createNewCopies: false,
        managed: true,
        namespace: soNamespace,
        refresh: false,
      });
      result.warnings.forEach((warning) =>
        logger.warn(`System events dashboard import warning: ${JSON.stringify(warning)}`)
      );
      if (!result.success) {
        const [firstError] = result.errors ?? [];
        throw new Error(
          `Couldn't import the system events dashboard: ${JSON.stringify(firstError?.error)}`
        );
      }
      logger.debug(`Installed system events dashboard ${dashboardId}`);
      return true;
    },

    uninstall: async () => {
      if (!isDashboardTypeRegistered()) {
        return;
      }
      const installed = await getInstalled();
      if (!installed?.managed) {
        return;
      }
      try {
        await getClient().delete(DASHBOARD_TYPE, dashboardId, {
          namespace: soNamespace,
          force: true,
        });
      } catch (error) {
        if (!SavedObjectsErrorHelpers.isNotFoundError(error)) {
          throw error;
        }
      }
    },
  };
};
