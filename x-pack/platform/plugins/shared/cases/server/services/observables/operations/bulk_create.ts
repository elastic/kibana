/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as delay } from 'node:timers/promises';
import Boom from '@hapi/boom';
import type { SavedObject, SavedObjectsClientContract } from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import { fullJitterBackoffFactory } from '@kbn/response-ops-retry-service';
import type { Observable } from '../../../../common/types/domain';
import type { ObservablePersistedAttributes } from '../../../common/types/observable';

/** A bulk create that stopped after creating some or none of the requested observables. */
export class ObservableBulkCreateError extends Error {
  constructor(
    public readonly created: Observable[],
    cause: Error
  ) {
    super(cause.message, { cause });
    if (Boom.isBoom(cause)) {
      Boom.boomify(this, { statusCode: cause.output.statusCode, data: cause.data });
    }
  }
}

const MAX_ATTEMPTS = 3;
/** Failures a message names; a write can hold 1,000. */
const MAX_FAILURES_IN_MESSAGE = 10;
const backoff = fullJitterBackoffFactory({ baseDelay: 100, maxBackoffTime: 200 });

/** An item's error from the bulk response, or the error of a request that failed as a whole. */
type Failures = Map<string, { message: string }>;

/**
 * Creates the documents under their caller-assigned ids, writing the ones that failed again, up to
 * three attempts in all. Returns the failures left after the last attempt, and the ids that got a
 * 409: an earlier attempt, or the Elasticsearch client's own retry of one, already created those,
 * so they count as created, but their write returned without waiting for them to be searchable.
 */
export const createWithRetry = async (
  client: SavedObjectsClientContract,
  documents: Array<SavedObject<ObservablePersistedAttributes>>
): Promise<{ failures: Failures; conflicts: string[] }> => {
  const failures: Failures = new Map();
  const conflicts = new Set<string>();
  const retryDelay = backoff.create();
  let pending = documents;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS && pending.length > 0; attempt++) {
    if (attempt > 1) {
      await delay(retryDelay.nextBackOff());
    }

    try {
      const { saved_objects: results } = await client.bulkCreate<ObservablePersistedAttributes>(
        pending,
        { refresh: 'wait_for' }
      );
      const failed: Failures = new Map();
      for (const result of results.filter(isSavedObjectErrorResult)) {
        if (result.error.statusCode === 409) {
          conflicts.add(result.id);
        } else {
          failed.set(result.id, result.error);
        }
      }

      for (const { id } of pending) {
        const error = failed.get(id);
        if (error) {
          failures.set(id, error);
        } else {
          failures.delete(id);
        }
      }
      pending = pending.filter(({ id }) => failed.has(id));
    } catch (error) {
      const cause = error instanceof Error ? error : new Error(String(error));
      for (const { id } of pending) {
        failures.set(id, cause);
      }
    }
  }

  return { failures, conflicts: [...conflicts] };
};

/** Keeps a rejected request's error, or lists up to 10 of the individual failures. */
export const bulkCreateFailure = (failures: Failures): Error => {
  const errors = [...failures.values()];
  const [first] = errors;
  if (first instanceof Error && errors.every((error) => error === first)) {
    return first;
  }

  const named = [...failures]
    .slice(0, MAX_FAILURES_IN_MESSAGE)
    .map(([id, error]) => `${id}: ${error.message}`);
  const more = failures.size - named.length;
  return Boom.boomify(
    new AggregateError(
      errors,
      `Failed to create ${failures.size} observables: ${named.join('; ')}${
        more > 0 ? `; and ${more} more` : ''
      }`
    )
  );
};
