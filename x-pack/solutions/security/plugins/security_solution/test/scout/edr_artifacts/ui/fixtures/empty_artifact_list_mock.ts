/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage } from '@kbn/scout-security';
import { EXCEPTION_LIST_ITEM_URL } from '@kbn/securitysolution-list-constants';

const FIND_ITEMS_PATH = `${EXCEPTION_LIST_ITEM_URL}/_find`;

/**
 * Makes the browser see `listId` as empty, without touching the list.
 *
 * Agnostic artifact lists are shared by every worker (and, on a Cloud run,
 * every config in the step), so a suite cannot empty one to reach the empty
 * states. Both the list page (`hasData()` and the list total) and the policy
 * tab (`allAssigned.total` / `allArtifacts.total`) decide "empty" only from
 * the `_find` totals, so answering this list's `_find` GETs with no items
 * renders the real empty states with the real role. Every other request,
 * including the `_create` call the page makes on load and any POST/PUT,
 * still reaches the server.
 *
 * Register it before navigating. Call the returned function to stop mocking,
 * for example right before submitting a create so the page refetches the
 * real list and switches from the empty state to the list.
 */
export const mockEmptyArtifactList = async (
  page: ScoutPage,
  listId: string
): Promise<() => Promise<void>> => {
  const matches = (url: URL): boolean =>
    url.pathname.endsWith(FIND_ITEMS_PATH) && url.searchParams.getAll('list_id').includes(listId);

  const handler: Parameters<ScoutPage['route']>[1] = async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    const url = new URL(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [],
        page: Number(url.searchParams.get('page') ?? 1),
        per_page: Number(url.searchParams.get('per_page') ?? 10),
        total: 0,
      }),
    });
  };

  await page.route(matches, handler);
  return () => page.unroute(matches, handler);
};
