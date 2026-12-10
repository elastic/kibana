/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEndpointArtifactsApiService, PUBLIC_API_HEADERS } from '@kbn/scout-security';
import { EXCEPTION_LIST_ITEM_URL } from '@kbn/securitysolution-list-constants';

const GLOBAL_ITEM_FILTER = 'exception-list-agnostic.attributes.tags:"policy:all"';
const PAGE_SIZE = 100;
/** Guard against a delete that never shows up in `_find`. */
const MAX_PAGES = 20;

/**
 * Deletes the global (`policy:all`) items on each list.
 *
 * The item-scoped policy-tab suite needs each list to hold no global item:
 * the policy tab lists a global item as assigned to every policy, so one
 * leftover breaks its "unassigned" and `toHaveCount(1)` assertions. The
 * shared-list suite tolerated leftovers only because it wiped the list before
 * every test. Running this once in global setup, before any worker starts,
 * removes only global items and races nothing.
 */
export const deleteGlobalArtifactItems = async (
  clients: Parameters<typeof getEndpointArtifactsApiService>[0],
  listIds: readonly string[]
): Promise<void> => {
  const { kbnClient, log } = clients;
  const endpointArtifacts = getEndpointArtifactsApiService(clients);

  for (const listId of listIds) {
    let page = 0;
    for (; page < MAX_PAGES; page++) {
      // Deleting shrinks the result set, so the first page is always the next one.
      const { data } = await kbnClient.request<{
        data: Array<{ item_id: string; name: string }>;
      }>({
        method: 'GET',
        path: `${EXCEPTION_LIST_ITEM_URL}/_find`,
        query: {
          list_id: listId,
          namespace_type: 'agnostic',
          filter: GLOBAL_ITEM_FILTER,
          per_page: PAGE_SIZE,
        },
        headers: PUBLIC_API_HEADERS,
        retries: 0,
      });
      if (data.data.length === 0) {
        break;
      }
      log.info(
        `[setup] deleting ${data.data.length} global item(s) from ${listId}: ${data.data
          .map(({ name }) => `"${name}"`)
          .join(', ')}`
      );
      for (const { item_id: itemId } of data.data) {
        await endpointArtifacts.deleteItem(itemId);
      }
    }
    if (page === MAX_PAGES) {
      throw new Error(
        `[setup] global items on ${listId} were still listed after ${MAX_PAGES} pages`
      );
    }
  }
};
