/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  KibanaRequest,
  SavedObjectsClientContract,
  StartServicesAccessor,
} from '@kbn/core/server';
import type {
  DashboardMigrationDashboard,
  UpdateMigrationDashboard,
} from '../../../../../../common/siem_migrations/model/dashboard_migration.gen';
import { getErrorMessage } from '../../../../../utils/error_helpers';
import { initPromisePool } from '../../../../../utils/promise_pool';
import type { SecuritySolutionApiRequestHandlerContext } from '../../../../..';
import type { StartPlugins } from '../../../../../plugin';
import { getVendorTag } from '../../../common/api/util/tags';
import { findOrCreateTagReferences } from './tag_utils';

const MAX_DASHBOARDS_TO_CREATE_IN_PARALLEL = 10;

type DashboardCreateState = Parameters<StartPlugins['dashboard']['client']['create']>[1];

interface StoredDashboardState {
  title?: string;
  description?: string;
  panels?: DashboardCreateState['panels'];
  tags?: string[];
}

interface InstallTranslatedProps {
  /**
   * The migration id
   */
  migrationId: string;

  /**
   * If specified, then installable translated dashboards in the list will be installed,
   * otherwise all installable translated dashboards will be installed.
   */
  ids?: string[];

  /**
   * The security solution context
   */
  securitySolutionContext: SecuritySolutionApiRequestHandlerContext;

  /**
   * The saved objects client
   */
  savedObjectsClient: SavedObjectsClientContract;

  /**
   * The request the dashboard is created on behalf of
   */
  request: KibanaRequest;

  /**
   * Start services, used to reach the Dashboard plugin client
   */
  getStartServices: StartServicesAccessor<StartPlugins>;
}

export const installTranslated = async ({
  migrationId,
  ids,
  savedObjectsClient,
  securitySolutionContext,
  request,
  getStartServices,
}: InstallTranslatedProps): Promise<number> => {
  const dashboardMigrationsClient = securitySolutionContext.siemMigrations.getDashboardsClient();

  let installedCount = 0;
  const installationErrors: Error[] = [];

  // Get installable dashboard migrations
  const dashboardBatches = dashboardMigrationsClient.data.items.searchBatches(migrationId, {
    filters: { ids, installable: true },
  });

  let dashboardsToInstall = await dashboardBatches.next();
  while (dashboardsToInstall.length) {
    const { dashboardsToUpdate, errors } = await installDashboards(
      dashboardsToInstall,
      savedObjectsClient,
      request,
      getStartServices
    );
    installedCount += dashboardsToUpdate.length;
    installationErrors.push(...errors);
    await dashboardMigrationsClient.data.items.update(dashboardsToUpdate);
    dashboardsToInstall = await dashboardBatches.next();
  }

  // Throw an error if needed
  if (installationErrors.length) {
    throw new Error(installationErrors.map((err) => err.message).join(', '));
  }

  return installedCount;
};

const isStoredDashboardState = (value: unknown): value is StoredDashboardState =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Dashboards translated before the Lens-as-code format stored a saved-object payload
 * (`{ attributes: { panelsJSON, ... } }`). They have no `panels` array, so installing them
 * would silently create an empty dashboard.
 */
const isLegacyStoredDashboard = (value: StoredDashboardState): boolean =>
  !Array.isArray(value.panels) || 'attributes' in value;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Dashboard schema registers Lens panels as `vis`. */
const withVisPanelType = (panels: unknown[]): DashboardCreateState['panels'] =>
  panels.map((widget) => {
    if (!isRecord(widget)) {
      return widget;
    }
    if (Array.isArray(widget.panels)) {
      return { ...widget, panels: withVisPanelType(widget.panels) };
    }
    if (widget.type === 'lens') {
      return { ...widget, type: 'vis' };
    }
    return widget;
  }) as DashboardCreateState['panels'];

const installDashboards = async (
  dashboardsToInstall: DashboardMigrationDashboard[],
  savedObjectsClient: SavedObjectsClientContract,
  request: KibanaRequest,
  getStartServices: StartServicesAccessor<StartPlugins>
): Promise<{
  dashboardsToUpdate: Array<UpdateMigrationDashboard>;
  errors: Error[];
}> => {
  const errors: Error[] = [];
  const dashboardsToUpdate: Array<UpdateMigrationDashboard> = [];
  const [, { dashboard }] = await getStartServices();

  const createDashboardsOutcome = await initPromisePool({
    concurrency: MAX_DASHBOARDS_TO_CREATE_IN_PARALLEL,
    items: dashboardsToInstall,
    executor: async (dashboardToInstall) => {
      try {
        // Check if dashboard data exists
        if (!dashboardToInstall.elastic_dashboard?.data) {
          throw new Error('Invalid Dashboard: No data to install');
        }

        const parsedDashboard: unknown = JSON.parse(dashboardToInstall.elastic_dashboard.data);
        if (!isStoredDashboardState(parsedDashboard)) {
          throw new Error('Invalid Dashboard: data is not a dashboard state');
        }
        if (isLegacyStoredDashboard(parsedDashboard)) {
          throw new Error(
            'Invalid Dashboard: translated with an older format. Re-run the translation before installing'
          );
        }

        const tagNames = [getVendorTag(dashboardToInstall.original_dashboard.vendor)];
        const tagReferences = await findOrCreateTagReferences(savedObjectsClient, tagNames);
        const tagIds = tagReferences.map((tag) => tag.id);
        const title =
          parsedDashboard.title ||
          dashboardToInstall.original_dashboard.title ||
          'Untitled Dashboard';

        const createBody: DashboardCreateState = {
          title,
          description:
            parsedDashboard.description ?? dashboardToInstall.original_dashboard.description,
          panels: withVisPanelType(parsedDashboard.panels ?? []),
          tags: [...new Set([...(parsedDashboard.tags ?? []), ...tagIds])],
        };

        const created = await dashboard.client.create(request, createBody);

        dashboardsToUpdate.push({
          id: dashboardToInstall.id,
          elastic_dashboard: {
            id: created.id,
          },
        });
      } catch (error) {
        errors.push(
          new Error(
            `Error installing dashboard ${dashboardToInstall.id}: ${getErrorMessage(error)}`
          )
        );
      }
    },
  });

  errors.push(
    ...createDashboardsOutcome.errors.map(
      (err) => new Error(`Error installing dashboard: ${getErrorMessage(err)}`)
    )
  );

  return { dashboardsToUpdate, errors };
};
