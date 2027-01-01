/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PublicMethodsOf } from '@kbn/utility-types';
import Boom from '@hapi/boom';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';

import {
  MAX_BULK_CREATE_OBSERVABLES,
  MAX_OBSERVABLE_IDS_IN_ERROR,
  MAX_OBSERVABLES_PER_CASE,
  MAX_STORED_OBSERVABLES_PER_CASE,
} from '../../../common/constants';
import type { Observable } from '../../../common/types/domain';
import { UserActionTypes, CaseSchema } from '../../../common/types/domain';
import type { ObservablesActionType } from '../../../common/types/domain/user_action/observables/v1';
import {
  type AddObservableRequest,
  type UpdateObservableRequest,
  type BulkAddObservablesRequest,
  type BulkCreateObservablesRequest,
  type BulkCreateObservablesResponse,
  type BulkDeleteObservablesRequest,
  type BulkGetObservablesRequest,
  type ObservablePost,
} from '../../../common/types/api';
import {
  AddObservableRequestSchema,
  UpdateObservableRequestSchema,
  BulkAddObservablesRequestSchema,
  BulkCreateObservablesRequestSchema,
  BulkCreateObservablesResponseSchema,
  BulkDeleteObservablesRequestSchema,
  BulkGetObservablesRequestSchema,
} from '../../../common/types/api';
import type { CasesClient } from '../client';
import type { CasesClientArgs } from '../types';
import { decodeOrThrowZod, decodeWithExcessOrThrowZod } from '../../common/runtime_types';
import type { Authorization } from '../../authorization';
import { Operations } from '../../authorization';
import { createCaseError } from '../../common/error';
import type { CaseSavedObjectTransformed } from '../../common/types/case';
import { flattenCaseSavedObject, mergeObservablesPreview } from '../../common/utils';
import { LICENSING_CASE_OBSERVABLES_FEATURE } from '../../common/constants';
import { ObservableBulkCreateError, type ObservableKey } from '../../services/observables';
import { ObservableBulkDeleteError, toObservable } from '../../services/observables/utils';
import {
  validateChangedObservableLengths,
  validateDuplicatedObservablesInRequest,
  validateObservableTypeKeyExists,
  validateObservableTypeKeysExist,
  validateObservableValue,
} from '../validators';
import { processObservables } from './utils';
import { getObservableDedupeKey } from '../../../common/observables/get_observable_dedupe_key';
import { emitObservablesAddedEvent } from './trigger_utils';
import { addObservablesToType, type AddObservablesToTypeResult } from './add_observables_to_type';
import { getSkippedObservables, type SkippedObservables } from './skipped_observables';

const ensureUpdateAuthorized = async (
  authorization: PublicMethodsOf<Authorization>,
  theCase: CaseSavedObjectTransformed
) => {
  return authorization.ensureAuthorized({
    operation: Operations.updateCase,
    entities: [
      {
        id: theCase.id,
        owner: theCase.attributes.owner,
      },
    ],
  });
};

/**
 * Fails with a conflict when a case read again has another owner than the one the request was
 * authorized against, which a saved object import can cause.
 */
const ensureSameOwner = (
  { id, attributes: { owner } }: CaseSavedObjectTransformed,
  authorizedOwner: string
): void => {
  if (owner !== authorizedOwner) {
    throw Boom.conflict(
      `The owner of case ${id} changed while its observables were being saved. Retry the request.`
    );
  }
};

const MAX_OBSERVABLES_WRITE_ATTEMPTS = 3;

const DUPLICATED_OBSERVABLES_MESSAGE = 'Invalid duplicated observables in request.';

const toObservableKey = ({ typeKey, value }: ObservableKey): string =>
  getObservableDedupeKey(typeKey, value);

/** The most observables a case can hold across both stores, set by where new observables go. */
const getObservablesLimit = ({ config }: CasesClientArgs): number =>
  config.observablesTypeWrites.enabled ? MAX_STORED_OBSERVABLES_PER_CASE : MAX_OBSERVABLES_PER_CASE;

interface ObservablesWrite<TResult> {
  /** The case field's observables after the write; left out when the write does not change the field. */
  observables?: Observable[];
  /** When and by whom the case was last changed; left out to keep them as they are. */
  modified?: Pick<CaseSavedObjectTransformed['attributes'], 'updated_at' | 'updated_by'>;
  result: TResult;
}

interface ObservablesWriteArgs<TResult, TComputed extends ObservablesWrite<TResult> | undefined> {
  caseId: string;
  prefetchedCase?: CaseSavedObjectTransformed;
  caseService: CasesClientArgs['services']['caseService'];
  observableService: CasesClientArgs['services']['observableService'];
  /** Receives the case and how many `cases-observables` objects it holds, counted after the case is read. */
  compute: (
    retrievedCase: CaseSavedObjectTransformed,
    typeCount: number
  ) => TComputed | Promise<TComputed>;
}

interface ObservablesWriteOutcome<TResult> {
  retrievedCase: CaseSavedObjectTransformed;
  patchedCase: Awaited<ReturnType<CasesClientArgs['services']['caseService']['patchCase']>>;
  result: TResult;
}

/**
 * Reads the case and counts its `cases-observables` objects, lets `compute` derive the new
 * observables list from them, and writes the list with the case version. The stored total counts
 * both stores. On a version conflict the case is re-read, the objects counted again and `compute`
 * runs again, so a concurrent writer's observables are never overwritten. `compute` returns
 * undefined when there is nothing to write, and leaves out the list to write only the total.
 *
 * Authorization runs once, against the first read. A saved object import can overwrite the case
 * with a different owner, so a re-read whose owner changed fails with a conflict rather than being
 * written under the first read's authorization.
 */
function writeObservablesWithRetry<TResult>(
  args: ObservablesWriteArgs<TResult, ObservablesWrite<TResult>>
): Promise<ObservablesWriteOutcome<TResult>>;
function writeObservablesWithRetry<TResult>(
  args: ObservablesWriteArgs<TResult, ObservablesWrite<TResult> | undefined>
): Promise<ObservablesWriteOutcome<TResult> | undefined>;
async function writeObservablesWithRetry<TResult>({
  caseId,
  prefetchedCase,
  caseService,
  observableService,
  compute,
}: ObservablesWriteArgs<TResult, ObservablesWrite<TResult> | undefined>): Promise<
  ObservablesWriteOutcome<TResult> | undefined
> {
  let ownerAtFirstRead: string | undefined;

  for (let attempt = 1; attempt <= MAX_OBSERVABLES_WRITE_ATTEMPTS; attempt++) {
    // Writers to the type change its objects before they write the case, so counting after the case
    // is read lets the version check reject any count older than the case.
    const retrievedCase =
      attempt === 1 && prefetchedCase ? prefetchedCase : await caseService.getCase({ id: caseId });
    const typeCount = await observableService.getter.countForCase(caseId);

    ownerAtFirstRead ??= retrievedCase.attributes.owner;
    ensureSameOwner(retrievedCase, ownerAtFirstRead);

    const write = await compute(retrievedCase, typeCount);
    if (!write) {
      return;
    }

    const fieldObservables = write.observables ?? retrievedCase.attributes.observables ?? [];

    try {
      const patchedCase = await caseService.patchCase({
        caseId: retrievedCase.id,
        originalCase: retrievedCase,
        version: retrievedCase.version,
        updatedAttributes: {
          ...write.modified,
          ...(write.observables !== undefined && { observables: write.observables }),
          total_observables: fieldObservables.length + typeCount,
        },
      });

      return { retrievedCase, patchedCase, result: write.result };
    } catch (error) {
      if (!SavedObjectsErrorHelpers.isConflictError(error as Error)) {
        throw error;
      }
    }
  }

  throw Boom.conflict(
    `The observables of case ${caseId} were modified concurrently ${MAX_OBSERVABLES_WRITE_ATTEMPTS} times in a row. Retry the request.`
  );
}

/**
 * Wraps an observable write failure in a 400, keeping a version conflict's 409 so the caller knows to retry.
 */
const toObservableWriteError = (message: string, error: unknown): Boom.Boom =>
  Boom.isBoom(error, 409) ? error : Boom.badRequest(`${message}: ${error}`);

/** Like toObservableWriteError, but a failed create of `cases-observables` objects keeps its status. */
const toObservableAddError = (error: unknown): Boom.Boom =>
  error instanceof ObservableBulkCreateError
    ? Boom.boomify(error)
    : toObservableWriteError('Failed to add observable', error);

const createObservablesUserAction = (
  theCase: CaseSavedObjectTransformed,
  observables: { actionType: ObservablesActionType; count: number },
  { services: { userActionService }, user }: CasesClientArgs
): Promise<void> =>
  userActionService.creator.createUserAction({
    userAction: {
      type: UserActionTypes.observables,
      caseId: theCase.id,
      owner: theCase.attributes.owner,
      user,
      payload: { observables },
    },
  });

/** Sets the stored total after a write to `cases-observables` objects, which leaves the case field as it is. */
const setObservablesTotal = (
  retrievedCase: CaseSavedObjectTransformed,
  { services: { caseService, observableService } }: CasesClientArgs
): Promise<ObservablesWriteOutcome<undefined>> =>
  writeObservablesWithRetry({
    caseId: retrievedCase.id,
    prefetchedCase: retrievedCase,
    caseService,
    observableService,
    compute: () => ({ result: undefined }),
  });

type ApplyObservablesResult = AddObservablesToTypeResult;

/**
 * License-agnostic core that dedupes, caps, persists, and records a user action
 * for a set of observables on a case. Callers MUST enforce the Platinum license
 * gate and call notifyUsage themselves.
 *
 * New observables go to the case field, or with `xpack.cases.observablesTypeWrites.enabled`
 * to `cases-observables` objects (see addObservablesToType). Values the case already holds
 * in either store are skipped, and the cap counts both stores.
 *
 * Skips both the patchCase write and the user action write when no new
 * observables were added (idempotency — avoids a no-op SO write on every
 * re-extraction of the same alert), and reports whether that was because
 * every observable was already stored or because the case is full. Either
 * way, the result lists the inputs it skipped as repeats or over the limit.
 *
 * @param prefetchedCase - The case as a read returned it, with the owner the caller was authorized
 *   against, which saves a getCase round-trip. The add starts from it: a case that an import gave
 *   another owner since then fails the add, and attributes older than the version would overwrite
 *   observables saved since. Without it, the add starts from a new read. When provided, `caseId`
 *   is ignored for the initial fetch.
 */
export const applyObservablesToCase = async (
  caseId: string,
  observables: ObservablePost[],
  clientArgs: CasesClientArgs,
  prefetchedCase?: CaseSavedObjectTransformed
): Promise<ApplyObservablesResult> => {
  const {
    services: { caseService, userActionService, observableService },
    user,
  } = clientArgs;

  if (observables.length === 0) {
    return { status: 'skipped', reason: 'nothing_new', skipped: { duplicates: [], overLimit: [] } };
  }

  if (clientArgs.config.observablesTypeWrites.enabled) {
    const theCase = prefetchedCase ?? (await caseService.getCase({ id: caseId }));
    return addObservablesToType({
      theCase,
      observables,
      clientArgs,
      updateCase: async () => {
        // Starting from the authorized case makes a case that an import gave another owner during the
        // add fail the update, rather than be returned to a caller authorized only for this owner.
        const { retrievedCase, patchedCase } = await writeObservablesWithRetry({
          caseId,
          prefetchedCase: theCase,
          caseService,
          observableService,
          compute: () => ({
            modified: { updated_at: new Date().toISOString(), updated_by: user },
            result: undefined,
          }),
        });
        return {
          ...retrievedCase,
          ...patchedCase,
          attributes: { ...retrievedCase.attributes, ...patchedCase?.attributes },
          references: retrievedCase.references,
        };
      },
      recordActivity: (count) =>
        createObservablesUserAction(theCase, { actionType: 'add', count }, clientArgs),
    });
  }

  // Set by the last `compute` run, which is the one that wrote or decided there was nothing to write.
  let skipReason: 'nothing_new' | 'limit_reached' = 'nothing_new';
  let skipped: SkippedObservables = { duplicates: [], overLimit: [] };

  const written = await writeObservablesWithRetry({
    caseId,
    prefetchedCase,
    caseService,
    observableService,
    compute: async (retrievedCase, typeCount) => {
      const currentObservables = retrievedCase.attributes.observables ?? [];
      // Build a key-set from existing observables so we never overwrite or collapse
      // them — even when two stored rows share the same typeKey+value (reachable
      // via SO import or data written before the dedupe path was added).
      const existingKeys = new Set(currentObservables.map(toObservableKey));

      // Dedupe incoming entries against existing ones and against each other.
      // processObservables mints ids/timestamps for ObservablePost entries and
      // skips repeats, so it is safe to call for every incoming entry.
      const incomingMap = new Map<string, Observable>();
      observables.forEach((observable) => {
        if (existingKeys.has(toObservableKey(observable))) {
          return;
        }
        processObservables(incomingMap, observable);
      });

      // Respect the per-case cap, which counts both stores: add as many new observables as fit.
      const remainingCapacity = Math.max(
        0,
        MAX_OBSERVABLES_PER_CASE - currentObservables.length - typeCount
      );

      // Each object of the type repeats at most one candidate, so candidates beyond the ones that fit,
      // plus one per object and one more, cannot change what is added or why nothing is. This bounds
      // the search however many values alert extraction supplies. It never cuts a bulk create, so
      // that route can tell every repeat from an observable over the limit.
      const candidates = Array.from(incomingMap.values()).slice(
        0,
        Math.max(remainingCapacity + typeCount + 1, MAX_BULK_CREATE_OBSERVABLES)
      );

      // The type is searched only when it holds objects, which it doesn't until a later release
      // writes to it.
      const heldInType =
        typeCount > 0
          ? await observableService.getter.findExisting(retrievedCase.id, candidates)
          : [];
      const heldInTypeKeys = new Set(heldInType.map(toObservableKey));
      const newObservables = candidates.filter(
        (observable) => !heldInTypeKeys.has(toObservableKey(observable))
      );
      const newlyAddedObservables = newObservables.slice(0, remainingCapacity);
      skipped = getSkippedObservables(observables, {
        saved: new Set(newlyAddedObservables.map(toObservableKey)),
        held: new Set([...existingKeys, ...heldInTypeKeys]),
      });

      // Nothing new was added — skip both the patch write and the user action to
      // avoid a no-op SO write on every idempotent re-extraction (e.g. the same
      // alert being attached multiple times).
      if (newlyAddedObservables.length === 0) {
        skipReason = newObservables.length > 0 ? 'limit_reached' : 'nothing_new';
        return;
      }

      return {
        observables: [...currentObservables, ...newlyAddedObservables],
        result: newlyAddedObservables,
      };
    },
  });

  if (!written) {
    return { status: 'skipped', reason: skipReason, skipped };
  }

  const { retrievedCase, patchedCase, result: newlyAddedObservables } = written;

  await userActionService.creator.createUserAction({
    userAction: {
      type: UserActionTypes.observables,
      caseId: retrievedCase.id,
      owner: retrievedCase.attributes.owner,
      user,
      payload: {
        observables: { count: newlyAddedObservables.length, actionType: 'add' },
      },
    },
  });

  // Return the merged case and the new observables so the caller can emit the
  // trigger after a successful decode — never emit from inside this function
  // because bulk callers decode *after* calling applyObservablesToCase.
  return {
    status: 'added',
    caseWithPatch: {
      ...retrievedCase,
      ...patchedCase,
      attributes: { ...retrievedCase.attributes, ...patchedCase?.attributes },
      references: retrievedCase.references,
    },
    newlyAddedObservables,
    skipped,
  };
};

export const addObservable = async (
  caseId: string,
  params: AddObservableRequest,
  clientArgs: CasesClientArgs,
  casesClient: CasesClient
) => {
  const {
    services: { caseService, licensingService, observableService },
    authorization,
  } = clientArgs;

  const hasPlatinumLicenseOrGreater = await licensingService.isAtLeastPlatinum();

  if (!hasPlatinumLicenseOrGreater) {
    throw Boom.forbidden(
      'In order to assign observables to cases, you must be subscribed to an Elastic Platinum license'
    );
  }

  licensingService.notifyUsage(LICENSING_CASE_OBSERVABLES_FEATURE);

  // Extract into an inner function so the emit can run outside the error-wrapping
  // boundary. A throw from the event bus must not turn a fully-committed write into
  // a 400 — and a decode failure (CaseSchema) must not silently skip the emit for a
  // write that the API reports as failed. Both invariants require the emit to sit
  // after the try/catch, which `.catch` makes possible without `let` variables.
  const {
    result: decodedCase,
    caseForEmit,
    observablesForEmit,
  } = await (async () => {
    const paramArgs = decodeWithExcessOrThrowZod(AddObservableRequestSchema)(params);
    const retrievedCase = await caseService.getCase({ id: caseId });
    await ensureUpdateAuthorized(authorization, retrievedCase);

    await validateObservableTypeKeyExists(casesClient, {
      caseOwner: retrievedCase.attributes.owner,
      observableTypeKey: params.observable.typeKey,
    });

    validateObservableValue(paramArgs.observable.typeKey, paramArgs.observable.value);

    const applied = await applyObservablesToCase(
      caseId,
      [paramArgs.observable],
      clientArgs,
      retrievedCase
    );
    if (applied.status === 'skipped') {
      throw applied.reason === 'limit_reached'
        ? Boom.forbidden(`Max ${getObservablesLimit(clientArgs)} observables per case is allowed.`)
        : Boom.badRequest(DUPLICATED_OBSERVABLES_MESSAGE);
    }

    const flattenedCase = flattenCaseSavedObject({ savedObject: applied.caseWithPatch });
    const observablesPreviews = await observableService.getter.getPreviews([flattenedCase], {
      ignoreErrors: true,
    });
    const res = mergeObservablesPreview(flattenedCase, observablesPreviews.get(flattenedCase.id));

    // Decode before emitting — if the SO fails CaseSchema validation, we must not fire
    // the trigger for a request the API will report as failed. Matches the precedent
    // in create.ts where decodeOrThrow runs before the emit.
    const result = decodeOrThrowZod(CaseSchema)(res);
    return {
      result,
      caseForEmit: applied.caseWithPatch,
      observablesForEmit: applied.newlyAddedObservables,
    };
  })().catch((error) => {
    throw toObservableAddError(error);
  });

  emitObservablesAddedEvent(clientArgs, caseForEmit, observablesForEmit);
  return decodedCase;
};

const isUnchangedObservable = (stored: Observable, original: Observable | undefined): boolean =>
  stored.value === original?.value &&
  stored.description === original?.description &&
  stored.updatedAt === original?.updatedAt;

const MODIFIED_BY_ANOTHER_REQUEST_MESSAGE = (observableId: string) =>
  `Observable id ${observableId} was modified by another request. Reload the case and try again.`;

interface UpdateObservableInStoreArgs {
  observableId: string;
  patch: UpdateObservableRequest['observable'];
  retrievedCase: CaseSavedObjectTransformed;
  clientArgs: CasesClientArgs;
}

const updateObservableInField = async ({
  observableId,
  patch,
  retrievedCase,
  originalObservable,
  clientArgs,
}: UpdateObservableInStoreArgs & {
  originalObservable: Observable;
}): Promise<ObservablesWriteOutcome<undefined>> => {
  const { caseService, observableService } = clientArgs.services;

  const outcome = await writeObservablesWithRetry({
    caseId: retrievedCase.id,
    prefetchedCase: retrievedCase,
    caseService,
    observableService,
    compute: async (currentCase, typeCount) => {
      const currentObservables = currentCase.attributes.observables ?? [];

      const observableIndex = currentObservables.findIndex(
        (observable) => observable.id === observableId
      );

      if (observableIndex === -1) {
        throw Boom.notFound(`Failed to update observable: observable id ${observableId} not found`);
      }

      const currentObservable = currentObservables[observableIndex];

      if (!isUnchangedObservable(currentObservable, originalObservable)) {
        throw Boom.conflict(MODIFIED_BY_ANOTHER_REQUEST_MESSAGE(observableId));
      }

      validateChangedObservableLengths(currentObservable, patch);
      validateObservableValue(currentObservable.typeKey, patch.value);

      const updatedObservables = [...currentObservables];
      updatedObservables[observableIndex] = {
        ...currentObservable,
        ...patch,
        updatedAt: new Date().toISOString(),
      };

      validateDuplicatedObservablesInRequest({
        requestFields: updatedObservables,
      });

      if (patch.value !== currentObservable.value && typeCount > 0) {
        const heldInType = await observableService.getter.findExisting(currentCase.id, [
          { typeKey: currentObservable.typeKey, value: patch.value },
        ]);

        if (heldInType.length > 0) {
          throw Boom.badRequest(DUPLICATED_OBSERVABLES_MESSAGE);
        }
      }

      return { observables: updatedObservables, result: undefined };
    },
  });

  await createObservablesUserAction(
    outcome.retrievedCase,
    { count: 1, actionType: 'update' },
    clientArgs
  );

  return outcome;
};

/**
 * Edits a `cases-observables` object in place with its version, records the edit, then sets the
 * case's stored total. The edit is recorded first because a failed total write keeps it.
 */
const updateObservableInType = async ({
  observableId,
  patch,
  retrievedCase,
  clientArgs,
}: UpdateObservableInStoreArgs): Promise<ObservablesWriteOutcome<undefined>> => {
  const {
    services: { observableService },
    user,
  } = clientArgs;
  const notFoundMessage = `Failed to update observable: observable id ${observableId} not found`;

  const {
    found: [storedObservable],
  } = await observableService.getter.getForCase(retrievedCase.id, [observableId]);

  if (storedObservable === undefined) {
    throw Boom.notFound(notFoundMessage);
  }

  const { type_key: typeKey, value } = storedObservable.attributes;

  validateChangedObservableLengths(storedObservable.attributes, patch);
  validateObservableValue(typeKey, patch.value);

  if (patch.value !== value) {
    const heldInField = (retrievedCase.attributes.observables ?? []).some(
      (observable) => observable.typeKey === typeKey && observable.value === patch.value
    );
    const heldInType = await observableService.getter.findExisting(retrievedCase.id, [
      { typeKey, value: patch.value },
    ]);

    if (heldInField || heldInType.some(({ id }) => id !== observableId)) {
      throw Boom.badRequest(DUPLICATED_OBSERVABLES_MESSAGE);
    }
  }

  try {
    await observableService.update({
      observable: storedObservable,
      attributes: {
        value: patch.value,
        description: patch.description,
        updated_at: new Date().toISOString(),
        updated_by: user,
      },
    });
  } catch (error) {
    if (SavedObjectsErrorHelpers.isConflictError(error as Error)) {
      throw Boom.conflict(MODIFIED_BY_ANOTHER_REQUEST_MESSAGE(observableId));
    }
    // Another request deleted the object after this one found it.
    if (SavedObjectsErrorHelpers.isNotFoundError(error as Error)) {
      throw Boom.notFound(notFoundMessage);
    }
    throw error;
  }

  await createObservablesUserAction(retrievedCase, { count: 1, actionType: 'update' }, clientArgs);

  return setObservablesTotal(retrievedCase, clientArgs);
};

export const updateObservable = async (
  caseId: string,
  observableId: string,
  params: UpdateObservableRequest,
  clientArgs: CasesClientArgs,
  casesClient: CasesClient
) => {
  const {
    services: { caseService, licensingService, observableService },
    authorization,
  } = clientArgs;

  const hasPlatinumLicenseOrGreater = await licensingService.isAtLeastPlatinum();

  if (!hasPlatinumLicenseOrGreater) {
    throw Boom.forbidden(
      'In order to update observables in cases, you must be subscribed to an Elastic Platinum license'
    );
  }

  licensingService.notifyUsage(LICENSING_CASE_OBSERVABLES_FEATURE);

  try {
    const paramArgs = decodeWithExcessOrThrowZod(UpdateObservableRequestSchema)(params);
    const retrievedCase = await caseService.getCase({ id: caseId });
    await ensureUpdateAuthorized(authorization, retrievedCase);

    const originalObservable = retrievedCase.attributes.observables?.find(
      ({ id }) => id === observableId
    );
    const storeArgs = { observableId, patch: paramArgs.observable, retrievedCase, clientArgs };

    // An edited observable stays in the store that holds it.
    const { retrievedCase: latestCase, patchedCase: updatedCase } =
      originalObservable !== undefined
        ? await updateObservableInField({ ...storeArgs, originalObservable })
        : await updateObservableInType(storeArgs);

    const flattenedCase = flattenCaseSavedObject({
      savedObject: {
        ...latestCase,
        ...updatedCase,
        attributes: { ...latestCase.attributes, ...updatedCase?.attributes },
        references: latestCase.references,
      },
    });
    const observablesPreviews = await observableService.getter.getPreviews([flattenedCase], {
      ignoreErrors: true,
    });
    const res = mergeObservablesPreview(flattenedCase, observablesPreviews.get(flattenedCase.id));

    return decodeOrThrowZod(CaseSchema)(res);
  } catch (error) {
    throw toObservableWriteError('Failed to update observable', error);
  }
};

const deleteObservableInField = async (
  observableId: string,
  retrievedCase: CaseSavedObjectTransformed,
  clientArgs: CasesClientArgs
): Promise<void> => {
  const { caseService, observableService } = clientArgs.services;

  const { retrievedCase: latestCase } = await writeObservablesWithRetry({
    caseId: retrievedCase.id,
    prefetchedCase: retrievedCase,
    caseService,
    observableService,
    compute: (currentCase) => {
      const updatedObservables = currentCase.attributes.observables.filter(
        (observable) => observable.id !== observableId
      );

      // NOTE: same length of observables pre and post filter means that the observable id has not been found
      if (updatedObservables.length === currentCase.attributes.observables.length) {
        throw Boom.notFound(`Failed to delete observable: observable id ${observableId} not found`);
      }

      return { observables: updatedObservables, result: undefined };
    },
  });

  await createObservablesUserAction(latestCase, { count: 1, actionType: 'delete' }, clientArgs);
};

/**
 * Deletes a `cases-observables` object, records the deletion, then sets the case's stored total. The
 * deletion is recorded first because a failed total write keeps it.
 */
const deleteObservableInType = async (
  observableId: string,
  retrievedCase: CaseSavedObjectTransformed,
  clientArgs: CasesClientArgs
): Promise<void> => {
  const { observableService } = clientArgs.services;
  const notFoundMessage = `Failed to delete observable: observable id ${observableId} not found`;
  const { found } = await observableService.getter.getForCase(retrievedCase.id, [observableId]);

  if (found.length === 0) {
    throw Boom.notFound(notFoundMessage);
  }

  // Another request can delete the object after this one found it; only that request records it.
  const deletedCount = await observableService.bulkDelete(found);
  if (deletedCount === 0) {
    throw Boom.notFound(notFoundMessage);
  }

  await createObservablesUserAction(retrievedCase, { count: 1, actionType: 'delete' }, clientArgs);
  await setObservablesTotal(retrievedCase, clientArgs);
};

export const deleteObservable = async (
  caseId: string,
  observableId: string,
  clientArgs: CasesClientArgs,
  casesClient: CasesClient
) => {
  const {
    services: { caseService, licensingService },
    authorization,
  } = clientArgs;

  const hasPlatinumLicenseOrGreater = await licensingService.isAtLeastPlatinum();

  if (!hasPlatinumLicenseOrGreater) {
    throw Boom.forbidden(
      'In order to delete observables from cases, you must be subscribed to an Elastic Platinum license'
    );
  }

  licensingService.notifyUsage(LICENSING_CASE_OBSERVABLES_FEATURE);

  try {
    const retrievedCase = await caseService.getCase({ id: caseId });
    await ensureUpdateAuthorized(authorization, retrievedCase);

    const isInField = (retrievedCase.attributes.observables ?? []).some(
      ({ id }) => id === observableId
    );
    if (isInField) {
      await deleteObservableInField(observableId, retrievedCase, clientArgs);
    } else {
      await deleteObservableInType(observableId, retrievedCase, clientArgs);
    }
  } catch (error) {
    throw toObservableWriteError(`Failed to delete observable id: ${observableId}`, error);
  }
};

export const bulkAddObservables = async (
  params: BulkAddObservablesRequest,
  clientArgs: CasesClientArgs,
  casesClient: CasesClient
) => {
  const {
    services: { caseService, licensingService, observableService },
    authorization,
  } = clientArgs;

  const hasPlatinumLicenseOrGreater = await licensingService.isAtLeastPlatinum();

  if (!hasPlatinumLicenseOrGreater) {
    throw Boom.forbidden(
      'In order to assign observables to cases, you must be subscribed to an Elastic Platinum license'
    );
  }

  licensingService.notifyUsage(LICENSING_CASE_OBSERVABLES_FEATURE);

  // Same inner-function pattern as addObservable: emit must run outside the
  // error-wrapping boundary so bus errors cannot turn a committed write into a 400,
  // and the decode must precede the emit so a CaseSchema failure does not fire the
  // trigger for a request the API will report as failed.
  const {
    result: decodedCase,
    caseForEmit,
    observablesForEmit,
  } = await (async () => {
    const paramArgs = decodeWithExcessOrThrowZod(BulkAddObservablesRequestSchema)(params);
    const retrievedCase = await caseService.getCase({ id: paramArgs.caseId });
    await ensureUpdateAuthorized(authorization, retrievedCase);

    await validateObservableTypeKeysExist(casesClient, {
      caseOwner: retrievedCase.attributes.owner,
      observableTypeKeys: paramArgs.observables.map(({ typeKey }) => typeKey),
    });

    const applied = await applyObservablesToCase(
      paramArgs.caseId,
      paramArgs.observables,
      clientArgs,
      retrievedCase
    );
    if (applied.status === 'skipped') {
      throw Boom.badRequest(`Failed to add observable`);
    }
    const flattenedCase = flattenCaseSavedObject({ savedObject: applied.caseWithPatch });
    const observablesPreviews = await observableService.getter.getPreviews([flattenedCase], {
      ignoreErrors: true,
    });
    const res = mergeObservablesPreview(flattenedCase, observablesPreviews.get(flattenedCase.id));
    const result = decodeOrThrowZod(CaseSchema)(res);
    return {
      result,
      caseForEmit: applied.caseWithPatch,
      observablesForEmit: applied.newlyAddedObservables,
    };
  })().catch((error) => {
    throw toObservableAddError(error);
  });

  emitObservablesAddedEvent(clientArgs, caseForEmit, observablesForEmit);
  return decodedCase;
};

/**
 * Counts both stores from a new read of the case. A skipped add can decide from a read newer than
 * its first one, when a conflict made it read the case again. Fails when the new read has another
 * owner than `authorizedCase`, so the response tells nothing about that owner's case.
 */
const countObservables = async (
  authorizedCase: CaseSavedObjectTransformed,
  { services: { caseService, observableService } }: CasesClientArgs
): Promise<number> => {
  const currentCase = await caseService.getCase({ id: authorizedCase.id });
  ensureSameOwner(currentCase, authorizedCase.attributes.owner);

  return (
    (currentCase.attributes.observables ?? []).length +
    (await observableService.getter.countForCase(currentCase.id))
  );
};

/**
 * Adds up to 1,000 observables and lists the ones it skipped as repeats or over the limit, instead
 * of failing when it added none. Backs the internal bulk create route.
 */
export const bulkCreateObservables = async (
  caseId: string,
  params: BulkCreateObservablesRequest,
  clientArgs: CasesClientArgs,
  casesClient: CasesClient
): Promise<BulkCreateObservablesResponse> => {
  const {
    services: { caseService, licensingService },
    authorization,
  } = clientArgs;

  const hasPlatinumLicenseOrGreater = await licensingService.isAtLeastPlatinum();

  if (!hasPlatinumLicenseOrGreater) {
    throw Boom.forbidden(
      'In order to assign observables to cases, you must be subscribed to an Elastic Platinum license'
    );
  }

  licensingService.notifyUsage(LICENSING_CASE_OBSERVABLES_FEATURE);

  // Checked before the write's error boundary, which would turn their 403, 404 and 400 into a 400.
  const { observables } = decodeWithExcessOrThrowZod(BulkCreateObservablesRequestSchema)(params);
  const retrievedCase = await caseService.getCase({ id: caseId });
  await ensureUpdateAuthorized(authorization, retrievedCase);
  await validateObservableTypeKeysExist(casesClient, {
    caseOwner: retrievedCase.attributes.owner,
    observableTypeKeys: observables.map(({ typeKey }) => typeKey),
  });
  observables.forEach(({ typeKey, value }) => validateObservableValue(typeKey, value));

  // As in addObservable, the emit runs outside the boundary and after the response is decoded.
  const { response, applied } = await (async () => {
    const result = await applyObservablesToCase(caseId, observables, clientArgs, retrievedCase);
    const totalObservables =
      (result.status === 'added' ? result.caseWithPatch.attributes.total_observables : undefined) ??
      (await countObservables(retrievedCase, clientArgs));

    return {
      applied: result,
      response: decodeOrThrowZod(BulkCreateObservablesResponseSchema)({
        added: result.status === 'added' ? result.newlyAddedObservables : [],
        skipped_duplicates: result.skipped.duplicates,
        skipped_over_limit: result.skipped.overLimit,
        total_observables: totalObservables,
      }),
    };
  })().catch((error) => {
    throw toObservableAddError(error);
  });

  if (applied.status === 'added') {
    emitObservablesAddedEvent(clientArgs, applied.caseWithPatch, applied.newlyAddedObservables);
  }

  return response;
};

const describeIds = (ids: string[]): string =>
  ids.length > MAX_OBSERVABLE_IDS_IN_ERROR
    ? `${ids.slice(0, MAX_OBSERVABLE_IDS_IN_ERROR).join(', ')} and ${
        ids.length - MAX_OBSERVABLE_IDS_IN_ERROR
      } more`
    : ids.join(', ');

/**
 * The error for a bulk delete whose case write failed after it deleted `cases-observables` objects.
 * A repeat of the request would fail on the deleted ids, so it names the ids left to delete.
 */
const toPartialBulkDeleteError = (
  deletedIds: string[],
  remainingIds: string[],
  error: unknown
): Boom.Boom => {
  const deleted = deletedIds.join(', ');
  const remaining = remainingIds.join(', ');
  const message =
    remainingIds.length > 0
      ? `observable ids ${deleted} were deleted but ${remaining} were not. Delete ${remaining} again.`
      : `observable ids ${deleted} were deleted but the observables total of the case was not updated.`;

  return new Boom.Boom(`Failed to bulk delete observables: ${message}`, {
    statusCode: Boom.isBoom(error) ? error.output.statusCode : 500,
  });
};

export const bulkDeleteObservables = async (
  params: BulkDeleteObservablesRequest,
  clientArgs: CasesClientArgs
) => {
  const {
    services: { caseService, licensingService, observableService },
    authorization,
    logger,
  } = clientArgs;

  const hasPlatinumLicenseOrGreater = await licensingService.isAtLeastPlatinum();

  if (!hasPlatinumLicenseOrGreater) {
    throw Boom.forbidden(
      'In order to delete observables from cases, you must be subscribed to an Elastic Platinum license'
    );
  }

  licensingService.notifyUsage(LICENSING_CASE_OBSERVABLES_FEATURE);

  const paramArgs = decodeWithExcessOrThrowZod(BulkDeleteObservablesRequestSchema)(params);
  const retrievedCase = await caseService.getCase({ id: paramArgs.caseId });
  await ensureUpdateAuthorized(authorization, retrievedCase);

  const idsToDelete = new Set(paramArgs.observableIds);
  const fieldIds = new Set(
    (retrievedCase.attributes.observables ?? [])
      .map(({ id }) => id)
      .filter((id) => idsToDelete.has(id))
  );

  // Every id must be found in one of the stores before anything is deleted.
  const { found: typeObservables, missingIds } = await observableService.getter.getForCase(
    retrievedCase.id,
    [...idsToDelete].filter((id) => !fieldIds.has(id))
  );

  if (missingIds.length > 0) {
    throw Boom.notFound(
      `Failed to bulk delete observables: observable ids not found: ${describeIds(missingIds)}`
    );
  }

  // Another request can delete an object after this one found it; only that request counts it.
  const deletedFromType = await observableService
    .bulkDelete(typeObservables)
    .catch(async (error) => {
      if (!(error instanceof ObservableBulkDeleteError)) {
        throw error;
      }
      if (error.failedIds.length === typeObservables.length) {
        throw Boom.internal(error.message);
      }

      // Keep the field intact, but record this request's confirmed deletes before repairing the total.
      if (error.deletedIds.length > 0) {
        await createObservablesUserAction(
          retrievedCase,
          { count: error.deletedIds.length, actionType: 'delete' },
          clientArgs
        );
        await setObservablesTotal(retrievedCase, clientArgs).catch((totalError) => {
          logger.error(`Failed to update the observables total of case ${retrievedCase.id}`, {
            error: totalError,
          });
        });
      }

      const remaining = [...error.failedIds, ...fieldIds].join(', ');
      throw Boom.internal(
        `Failed to bulk delete observables. Refresh the case and retry only these ids if still present: ${remaining}.`
      );
    });

  const {
    retrievedCase: latestCase,
    patchedCase: updatedCase,
    result: removedFromField,
  } = await writeObservablesWithRetry({
    caseId: paramArgs.caseId,
    prefetchedCase: retrievedCase,
    caseService,
    observableService,
    // The type objects are already deleted, so a field id that a concurrent request removed
    // before a retry counts as deleted rather than failing the request.
    compute: (currentCase) => {
      const currentObservables = currentCase.attributes.observables ?? [];
      const updatedObservables = currentObservables.filter(({ id }) => !fieldIds.has(id));
      const removed = currentObservables.length - updatedObservables.length;

      return { ...(removed > 0 && { observables: updatedObservables }), result: removed };
    },
  }).catch(async (error) => {
    if (typeObservables.length === 0) {
      throw error;
    }

    // The objects stay deleted, so their deletion is still recorded.
    logger.error(
      `Failed to write case ${retrievedCase.id} after deleting its observables: ${error}`,
      { error }
    );
    if (deletedFromType > 0) {
      await createObservablesUserAction(
        retrievedCase,
        { count: deletedFromType, actionType: 'delete' },
        clientArgs
      );
    }

    throw toPartialBulkDeleteError(
      typeObservables.map(({ id }) => id),
      [...fieldIds],
      error
    );
  });

  const deletedCount = removedFromField + deletedFromType;
  if (deletedCount > 0) {
    await createObservablesUserAction(
      latestCase,
      { count: deletedCount, actionType: 'delete' },
      clientArgs
    );
  }

  const flattenedCase = flattenCaseSavedObject({
    savedObject: {
      ...latestCase,
      ...updatedCase,
      attributes: { ...latestCase.attributes, ...updatedCase?.attributes },
      references: latestCase.references,
    },
  });
  const observablesPreviews = await observableService.getter.getPreviews([flattenedCase], {
    ignoreErrors: true,
  });
  const res = mergeObservablesPreview(flattenedCase, observablesPreviews.get(flattenedCase.id));

  const result = decodeOrThrowZod(CaseSchema)(res);
  return result;
};

/**
 * Returns the case's observables with the given ids, from either store. A case response lists at
 * most 50, so this reaches the rest. Ids the case does not hold are left out.
 */
export const bulkGetObservables = async (
  params: BulkGetObservablesRequest,
  clientArgs: CasesClientArgs
): Promise<Observable[]> => {
  const {
    services: { caseService, observableService },
    authorization,
    logger,
  } = clientArgs;

  try {
    const { caseId, observableIds } = decodeWithExcessOrThrowZod(BulkGetObservablesRequestSchema)(
      params
    );
    const theCase = await caseService.getCase({ id: caseId });

    await authorization.ensureAuthorized({
      operation: Operations.getCase,
      entities: [{ id: theCase.id, owner: theCase.attributes.owner }],
    });

    const ids = new Set(observableIds);
    const inField = (theCase.attributes.observables ?? []).filter(({ id }) => ids.has(id));
    const inFieldIds = new Set(inField.map(({ id }) => id));
    const { found } = await observableService.getter.getForCase(
      theCase.id,
      [...ids].filter((id) => !inFieldIds.has(id))
    );

    return [...inField, ...found.map(toObservable)];
  } catch (error) {
    throw createCaseError({
      message: `Failed to get observables of case id: ${params.caseId}: ${error}`,
      error,
      logger,
    });
  }
};
