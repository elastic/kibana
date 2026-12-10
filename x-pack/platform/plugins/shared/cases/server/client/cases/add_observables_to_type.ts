/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import { v4 as uuid } from 'uuid';
import {
  MAX_OBSERVABLES_PER_WRITE_CHUNK,
  MAX_STORED_OBSERVABLES_PER_CASE,
} from '../../../common/constants';
import { getObservableDedupeKey } from '../../../common/observables/get_observable_dedupe_key';
import type { ObservablePost } from '../../../common/types/api';
import type { Observable } from '../../../common/types/domain';
import type { CaseSavedObjectTransformed } from '../../common/types/case';
import { ObservableBulkCreateError, type ObservableKey } from '../../services/observables';
import type { CasesClientArgs } from '../types';
import { getSkippedObservables, type SkippedObservables } from './skipped_observables';
import { emitObservablesAddedEvent } from './trigger_utils';

interface AddObservablesToTypeArgs {
  theCase: CaseSavedObjectTransformed;
  observables: ObservablePost[];
  clientArgs: CasesClientArgs;
  /** Sets the case's stored total, `updated_at` and `updated_by`, and returns the updated case. */
  updateCase: () => Promise<CaseSavedObjectTransformed>;
  /** Records one user action for the observables the request added. */
  recordActivity: (count: number) => Promise<void>;
}

export type AddObservablesToTypeResult =
  | {
      status: 'added';
      caseWithPatch: CaseSavedObjectTransformed;
      newlyAddedObservables: Observable[];
      skipped: SkippedObservables;
    }
  | { status: 'skipped'; reason: 'nothing_new' | 'limit_reached'; skipped: SkippedObservables };

const keyOf = ({ typeKey, value }: ObservableKey): string => getObservableDedupeKey(typeKey, value);

/**
 * Saves new observables as `cases-observables` objects, 1,000 at a time, and leaves the case field
 * as it is. Each batch skips values the request already had or either store holds, and the ones
 * over the limit, which counts both stores; the result lists them. When a batch, the case update or the user action fails,
 * the observables already saved still update the case, get a user action and reach workflows: a
 * retry skips them as repeats. A failed batch keeps its error, which a retry can act on for the
 * rest; a failed case update or user action fails the request with an error that says the
 * observables are saved.
 */
export const addObservablesToType = async ({
  theCase,
  observables,
  clientArgs,
  updateCase,
  recordActivity,
}: AddObservablesToTypeArgs): Promise<AddObservablesToTypeResult> => {
  const {
    id: caseId,
    attributes: { owner },
  } = theCase;
  const {
    services: { caseService, observableService },
    user,
    logger,
  } = clientArgs;
  const log = logger.get('observables');
  const added: Observable[] = [];
  const seen = new Set<string>();
  // Values either store held when a batch was checked, to tell repeats from observables over the limit.
  const held = new Set<string>();
  const startedAt = Date.now();
  let skippedOverLimit = 0;

  const addBatch = async (batch: ObservablePost[]): Promise<void> => {
    const currentCase = await caseService.getCase({ id: caseId });
    const fieldObservables = currentCase.attributes.observables ?? [];
    const inField = new Set(fieldObservables.map(keyOf));
    inField.forEach((key) => held.add(key));
    const candidates = batch.filter((observable) => {
      const key = keyOf(observable);
      if (inField.has(key) || seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });

    if (candidates.length === 0) {
      return;
    }

    const [inType, typeCount] = await Promise.all([
      observableService.getter.findExisting(caseId, candidates),
      observableService.getter.countForCase(caseId),
    ]);
    const inTypeKeys = new Set(inType.map(keyOf));
    inTypeKeys.forEach((key) => held.add(key));
    const newObservables = candidates.filter((observable) => !inTypeKeys.has(keyOf(observable)));
    const room = Math.max(0, MAX_STORED_OBSERVABLES_PER_CASE - fieldObservables.length - typeCount);
    skippedOverLimit += Math.max(0, newObservables.length - room);

    const toCreate = newObservables
      .slice(0, room)
      .map(({ typeKey, value, description }, index) => ({
        id: uuid(),
        typeKey,
        value,
        description,
        // A distinct timestamp each keeps the request's order when observables are sorted by creation.
        createdAt: new Date(startedAt + added.length + index).toISOString(),
      }));

    if (toCreate.length === 0) {
      return;
    }

    try {
      added.push(
        ...(await observableService.bulkCreate({ caseId, owner, user, observables: toCreate }))
      );
    } catch (error) {
      if (error instanceof ObservableBulkCreateError) {
        added.push(...error.created);
      }
      throw error;
    }
  };

  const failure = await (async () => {
    for (const batch of chunk(observables, MAX_OBSERVABLES_PER_WRITE_CHUNK)) {
      await addBatch(batch);
    }
  })().then(
    () => undefined,
    (error: Error) => error
  );

  if (skippedOverLimit > 0) {
    // Expected for a full case, for example on every alert attached to it, so not a warning.
    log.debug(
      `Case ${caseId} reached the observable limit of ${MAX_STORED_OBSERVABLES_PER_CASE}; skipped ${skippedOverLimit}.`
    );
  }

  if (added.length === 0) {
    if (failure) {
      throw failure;
    }
    return {
      status: 'skipped',
      reason: skippedOverLimit > 0 ? 'limit_reached' : 'nothing_new',
      skipped: getSkippedObservables(observables, { saved: new Set(), held }),
    };
  }

  // A retry skips the saved observables as repeats, so each step runs for them even after an
  // earlier one failed, and the request fails with the first error.
  const errors: Error[] = failure ? [failure] : [];
  const savedCount = `${added.length} observable${added.length === 1 ? '' : 's'}`;
  const logFailure = (step: string) => (error: Error) =>
    log.error(`Failed to ${step} for the ${added.length} observables saved on case ${caseId}`, {
      error,
    });
  const runStep = <T>(step: string, run: () => Promise<T>): Promise<T | undefined> =>
    run().catch((error: Error) => {
      logFailure(step)(error);
      // The step's own error can be a conflict that asks for a retry, which would only skip the
      // saved observables as repeats, so the request's error says they are saved instead.
      errors.push(
        new Error(
          `Saved ${savedCount} to case ${caseId}, but failed to ${step}. Do not retry the request: its new observables are saved.`,
          { cause: error }
        )
      );
      return undefined;
    });

  const caseWithPatch = await runStep('update the case', updateCase);
  await runStep('record the user action', () => recordActivity(added.length));

  if (caseWithPatch !== undefined && errors.length === 0) {
    return {
      status: 'added',
      caseWithPatch,
      newlyAddedObservables: added,
      skipped: getSkippedObservables(observables, { saved: new Set(added.map(keyOf)), held }),
    };
  }

  // Callers announce only a successful add, so announce what this failed request saved here.
  try {
    emitObservablesAddedEvent(clientArgs, theCase, added);
  } catch (error) {
    logFailure('notify workflows')(error);
  }
  throw errors[0];
};
