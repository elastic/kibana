/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, SavedObject, SavedObjectsClientContract } from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-shared';
import type { ApiKeyToInvalidate } from '../../saved_objects/schemas/api_key_to_invalidate';
import { getFindFilter } from './get_find_filter';
import { getApiKeyIdsToInvalidate } from './get_api_key_ids_to_invalidate';
import { PAGE_SIZE } from './constants';
import { invalidateApiKeysAndDeletePendingApiKeySavedObject } from './invalidate_api_keys_and_delete_so';
import type { ApiKeyInvalidationFn, UiamApiKeyInvalidationFn } from '../invalidate_api_keys_task';

export interface SavedObjectTypesToQuery {
  type: string;
  apiKeyAttributePath: string;
}

interface RunInvalidateOpts {
  encryptedSavedObjectsClient?: EncryptedSavedObjectsClient;
  invalidateApiKeyFn?: ApiKeyInvalidationFn;
  invalidateUiamApiKeyFn?: UiamApiKeyInvalidationFn;
  logger: Logger;
  missingApiKeyRetries?: Record<string, number>;
  removalDelay: string;
  savedObjectsClient: SavedObjectsClientContract;
  savedObjectType: string;
  savedObjectTypesToQuery: SavedObjectTypesToQuery[];
}

export interface RunInvalidateResult {
  totalInvalidated: number;
  missingApiKeyRetries: Record<string, number>;
}

// A run that outlasts the timeout of its task, 5 minutes for each of the tasks that run this,
// does not get its state saved, which loses the retry counts of the missing API keys. No page is
// started and no UIAM API key is invalidated after this long, which leaves a minute for what is
// in progress to finish.
const RUN_TIME_BUDGET_MS = 4 * 60 * 1000;

// Reading a very long queue can use up the time of the run on its own. The run gets this long
// for invalidating after the queue is read, so that such a queue still gets shorter.
const MIN_INVALIDATION_TIME_MS = 30 * 1000;

// What fails a page is a request to Elasticsearch, which is likely to fail the pages after it as
// well. A long queue is not gone through one failing request at a time.
const MAX_CONSECUTIVE_PAGE_FAILURES = 3;

// Reads the ids of the pending invalidations before any API key is invalidated. Nothing but
// reading happens between two requests on the point in time, so it cannot expire while an
// invalidation is slow, which would end the run before the remaining pages are read.
// They are read newest first: the ones that a slow or interrupted run does not get to are then
// the oldest, which are the most likely to have failed on earlier runs.
const getPagesOfPendingInvalidationIds = async ({
  logger,
  removalDelay,
  savedObjectsClient,
  savedObjectType,
}: Pick<
  RunInvalidateOpts,
  'logger' | 'removalDelay' | 'savedObjectsClient' | 'savedObjectType'
>): Promise<string[][]> => {
  const finder = savedObjectsClient.createPointInTimeFinder<ApiKeyToInvalidate>({
    type: savedObjectType,
    filter: getFindFilter({ removalDelay, savedObjectType }),
    // Only the ids are used, so the encrypted attributes are left out of the pages.
    fields: ['createdAt'],
    // createdAt is identical for every key queued by one bulk create. _shard_doc breaks that
    // tie, so search_after cannot skip the rest of a timestamp after one page of it.
    sort: [
      { field: 'createdAt', order: 'desc' },
      { field: '_shard_doc', order: 'asc' },
    ],
    perPage: PAGE_SIZE,
  });

  const pagesOfIds: string[][] = [];
  try {
    for await (const { saved_objects: pendingInvalidations } of finder.find()) {
      pagesOfIds.push(pendingInvalidations.map(({ id }) => id));
    }
  } catch (err) {
    if (pagesOfIds.length === 0) {
      throw err;
    }
    // The pages that were read are still handled. The ones after them wait for the next run.
    logger.error(
      `Failed to read all pending API key invalidations, continuing with the first ${pagesOfIds.length} pages: ${err.message}`
    );
  } finally {
    // The finder logs a point in time it cannot close, which then expires on its own. That must
    // not stop the pages that were read from being handled.
    await finder.close().catch(() => {});
  }
  return pagesOfIds;
};

const getPendingInvalidations = async ({
  ids,
  logger,
  savedObjectsClient,
  savedObjectType,
}: Pick<RunInvalidateOpts, 'logger' | 'savedObjectsClient' | 'savedObjectType'> & {
  ids: string[];
}): Promise<Array<SavedObject<ApiKeyToInvalidate>>> => {
  const { saved_objects: results } = await savedObjectsClient.bulkGet<ApiKeyToInvalidate>(
    ids.map((id) => ({ type: savedObjectType, id }))
  );

  const pendingInvalidations: Array<SavedObject<ApiKeyToInvalidate>> = [];
  for (const result of results) {
    if (!isSavedObjectErrorResult(result)) {
      pendingInvalidations.push(result);
      continue;
    }
    // One that no longer exists was removed after its id was read, and needs nothing more.
    if (result.error.statusCode !== 404) {
      logger.error(
        `Failed to read pending API key invalidation "${result.id}": ${result.error.message}`
      );
    }
  }
  return pendingInvalidations;
};

export async function runInvalidate(opts: RunInvalidateOpts): Promise<RunInvalidateResult> {
  const {
    encryptedSavedObjectsClient,
    invalidateApiKeyFn,
    invalidateUiamApiKeyFn,
    logger,
    removalDelay,
    savedObjectsClient,
    savedObjectType,
  } = opts;

  const startedAt = Date.now();
  let missingApiKeyRetries = opts.missingApiKeyRetries ?? {};
  let totalInvalidated = 0;

  // Each pending invalidation is handled once per run. One that is left in place, because its key
  // is still in use or could not be invalidated, is neither read again nor added to a search
  // filter, so any number of them can be passed over to reach the ones after them.
  const pagesOfPendingInvalidationIds = await getPagesOfPendingInvalidationIds({
    logger,
    removalDelay,
    savedObjectsClient,
    savedObjectType,
  });

  const deadline = Math.max(startedAt + RUN_TIME_BUDGET_MS, Date.now() + MIN_INVALIDATION_TIME_MS);

  // More pending objects than fit in a page can hold the same key, so this outlives a page.
  const revokedUiamApiKeyIds = new Set<string>();

  const countPendingInvalidationsFrom = (pageIndex: number) =>
    pagesOfPendingInvalidationIds
      .slice(pageIndex)
      .reduce((count, pendingInvalidationIds) => count + pendingInvalidationIds.length, 0);

  let consecutivePageFailures = 0;
  for (const [pageIndex, pendingInvalidationIds] of pagesOfPendingInvalidationIds.entries()) {
    // The pages are ordered newest first, so the ones left for the next run are the oldest.
    if (Date.now() >= deadline) {
      logger.warn(
        `Stopped invalidating API keys after ${Math.round(
          (Date.now() - startedAt) / 1000
        )} seconds: ${countPendingInvalidationsFrom(
          pageIndex
        )} pending API key invalidations wait for the next run`
      );
      break;
    }

    try {
      const apiKeysToInvalidate = await getPendingInvalidations({
        ids: pendingInvalidationIds,
        logger,
        savedObjectsClient,
        savedObjectType,
      });

      if (apiKeysToInvalidate.length > 0) {
        const { apiKeyIdsToInvalidate, uiamApiKeysToInvalidate } = await getApiKeyIdsToInvalidate({
          apiKeySOsPendingInvalidation: { saved_objects: apiKeysToInvalidate },
          encryptedSavedObjectsClient,
          logger,
          removalDelay,
          savedObjectsClient,
          savedObjectType,
          savedObjectTypesToQuery: opts.savedObjectTypesToQuery,
        });

        const result = await invalidateApiKeysAndDeletePendingApiKeySavedObject({
          apiKeyIdsToInvalidate,
          uiamApiKeysToInvalidate,
          deadline,
          invalidateApiKeyFn,
          invalidateUiamApiKeyFn,
          logger,
          missingApiKeyRetries,
          revokedUiamApiKeyIds,
          savedObjectsClient,
          savedObjectType,
        });
        totalInvalidated += result.totalInvalidated;
        missingApiKeyRetries = result.missingApiKeyRetries;
      }
      consecutivePageFailures = 0;
    } catch (err) {
      // The pending invalidations of a page that fails wait for the next run. Failing the run
      // here would lose what the other pages did, such as the retry counts of missing API keys,
      // and would keep the pages after this one from being handled.
      logger.error(
        `Failed to invalidate a page of ${pendingInvalidationIds.length} pending API key invalidations: ${err.message}`
      );

      consecutivePageFailures++;
      const pendingInvalidationsLeft = countPendingInvalidationsFrom(pageIndex + 1);
      if (
        consecutivePageFailures >= MAX_CONSECUTIVE_PAGE_FAILURES &&
        pendingInvalidationsLeft > 0
      ) {
        logger.error(
          `Stopped invalidating API keys after ${consecutivePageFailures} pages in a row failed: ${pendingInvalidationsLeft} more pending API key invalidations wait for the next run`
        );
        break;
      }
    }
  }

  return { totalInvalidated, missingApiKeyRetries };
}
