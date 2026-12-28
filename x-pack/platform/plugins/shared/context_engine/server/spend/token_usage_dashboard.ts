/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { TOKEN_USAGE_DASHBOARD_ID } from '../../common/spend';

export const TOKEN_USAGE_DASHBOARD_TYPE = 'dashboard';

/**
 * Whether the user behind `savedObjectsClient` can read the Kibana-wide token usage dashboard in
 * its space. A missing dashboard, a forbidden read and a failed lookup all count as not readable.
 */
export const isTokenUsageDashboardReadable = async (
  savedObjectsClient: Pick<SavedObjectsClientContract, 'get'>
): Promise<boolean> => {
  try {
    await savedObjectsClient.get(TOKEN_USAGE_DASHBOARD_TYPE, TOKEN_USAGE_DASHBOARD_ID);
    return true;
  } catch {
    return false;
  }
};
