/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage } from '@kbn/scout';

const emptyListFields = {
  snapshots: { snapshots: [], repositories: [], total: 0 },
  repositories: { repositories: [] },
  policies: { policies: [] },
} as const;

/**
 * Empties the lists the Snapshot & Restore tabs load, so the empty-state UI renders regardless of
 * the repositories, snapshots, policies, or restores already in the cluster.
 */
export const mockEmptySnapshotRestoreLists = async (page: ScoutPage): Promise<void> => {
  for (const [resource, fields] of Object.entries(emptyListFields)) {
    // Fetches the real response so fields the UI also reads (e.g. `managedRepository`) are kept.
    await page.route(new RegExp(`/api/snapshot_restore/${resource}(\\?|$)`), async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), ...fields } });
    });
  }

  await page.route(/\/api\/snapshot_restore\/restores(\?|$)/, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.continue()
  );
};
