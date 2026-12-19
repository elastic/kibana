/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SmlTypeDefinition } from '@kbn/agent-builder-sml-plugin/server';
import {
  getSmlOriginId,
  kibanaPermissions,
  searchSavedObjectsByTitle,
} from '@kbn/agent-builder-sml-plugin/server';
import {
  DASHBOARD_ATTACHMENT_TYPE,
  dashboardStateToAttachmentData,
} from '@kbn/agent-builder-dashboards-common';
import type { DashboardPluginStart } from '@kbn/dashboard-plugin/server';
import { DASHBOARD_KI_TYPE } from '@kbn/agent-builder-elastic-ai-index-ki-types';

interface CreateDashboardSmlTypeOptions {
  getDashboardClient: () => Promise<DashboardPluginStart['client']>;
}

/**
 * Lookup-only SML type: serves the `#` picker and `sml://` links without indexing dashboards.
 * The empty `list` makes the crawler sweep entries indexed by earlier versions.
 */
export const createDashboardSmlType = ({
  getDashboardClient,
}: CreateDashboardSmlTypeOptions): SmlTypeDefinition => ({
  id: DASHBOARD_KI_TYPE,
  attachmentType: DASHBOARD_ATTACHMENT_TYPE,
  fetchFrequency: () => '30m',

  async *list() {},

  getSmlEntry: async () => undefined,

  getPermissions: () => kibanaPermissions({ kiType: DASHBOARD_KI_TYPE }),

  searchByTitle: ({ title, size }, { savedObjectsClient }) =>
    searchSavedObjectsByTitle({ type: 'dashboard', title, size, savedObjectsClient }),

  toAttachment: async (item, context) => {
    const originId = getSmlOriginId(item);
    try {
      const dashboardClient = await getDashboardClient();
      const dashboard = await dashboardClient.read(context.savedObjectsClient, originId);

      return {
        type: DASHBOARD_ATTACHMENT_TYPE,
        data: dashboardStateToAttachmentData(dashboard.data),
        origin: dashboard.id,
      };
    } catch (error) {
      throw new Error(
        `SML dashboard: failed to get data for '${originId}': ${(error as Error).message}`
      );
    }
  },
});
