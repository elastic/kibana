/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage } from '@kbn/scout-security';
import { EXCEPTION_LIST_ITEM_URL } from '@kbn/securitysolution-list-constants';

const FIND_ITEMS_PATH = `${EXCEPTION_LIST_ITEM_URL}/_find`;
const NOT_GLOBAL_FILTER = 'not exception-list-agnostic.attributes.tags:"policy:all"';

/**
 * Hides the global (`policy:all`) items on `listId` from the browser, without
 * touching them.
 *
 * The policy tab lists a global item as assigned to every policy, so a global
 * item already on a shared deployment would break the item-scoped policy-tab
 * suite's "unassigned" and `toHaveCount(1)` assertions. `policy:all` is a
 * normal product tag, not a Scout marker, so those items may belong to someone
 * else and must not be deleted. The suite creates per-policy items only, so
 * excluding global items in the KQL `filter` of this list's `_find` GETs keeps
 * its own items, and the server-side totals and paging the page derives its
 * states from.
 *
 * Register it before navigating. A route registered later, such as
 * `mockEmptyArtifactList`, runs first.
 */
export const hideGlobalArtifactItems = async (page: ScoutPage, listId: string): Promise<void> => {
  await page.route(
    (url) =>
      url.pathname.endsWith(FIND_ITEMS_PATH) && url.searchParams.getAll('list_id').includes(listId),
    async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      const url = new URL(route.request().url());
      const filter = url.searchParams.get('filter');
      url.searchParams.set(
        'filter',
        filter ? `(${filter}) AND ${NOT_GLOBAL_FILTER}` : NOT_GLOBAL_FILTER
      );
      await route.fallback({ url: url.toString() });
    }
  );
};
