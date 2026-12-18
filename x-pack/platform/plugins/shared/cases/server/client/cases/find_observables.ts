/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { estypes } from '@elastic/elasticsearch';
import { DEFAULT_OBSERVABLES_FIND_PER_PAGE } from '../../../common/constants';
import type { FindObservablesRequest, FindObservablesResponse } from '../../../common/types/api';
import {
  FindObservablesRequestSchema,
  FindObservablesResponseSchema,
} from '../../../common/types/api';
import type { Observable } from '../../../common/types/domain';
import { getObservableDedupeKey } from '../../../common/observables/get_observable_dedupe_key';
import { startsWithIgnoringCase } from '../../../common/observables/starts_with_ignoring_case';
import { Operations } from '../../authorization';
import { createCaseError } from '../../common/error';
import { decodeOrThrowZod, decodeWithExcessOrThrowZod } from '../../common/runtime_types';
import type { CaseSavedObjectTransformed } from '../../common/types/case';
import type {
  ObservableKey,
  ObservableSortField,
  ObservableSortValues,
} from '../../services/observables';
import {
  compareSortValues,
  compareIds,
  getSortValues,
  isSortValues,
} from '../../services/observables/utils';
import type { CasesClient, CasesClientArgs } from '..';
import { getAvailableObservableTypes } from '../observable_types';

/** Where an observable is stored: the case `observables` field or a `cases-observables` object. */
type ObservableStore = 'field' | 'type';

/** Where an observable sits in the merged order of both stores. */
interface ObservablePosition {
  values: ObservableSortValues;
  store: ObservableStore;
  id: string;
}

interface ObservablesCursor extends ObservablePosition {
  sortField: ObservableSortField;
  sortOrder: estypes.SortOrder;
  moreTiedObjects?: true;
}

interface PageItem extends ObservablePosition {
  observable: Observable;
}

/** On equal sort values an object of the type comes first, so a page after it can be found. */
const STORE_ORDER: Readonly<Record<ObservableStore, number>> = { type: 0, field: 1 };

const comparePositions = (
  a: ObservablePosition,
  b: ObservablePosition,
  sortOrder: estypes.SortOrder
): number =>
  compareSortValues(a.values, b.values, sortOrder) ||
  STORE_ORDER[a.store] - STORE_ORDER[b.store] ||
  compareIds(a.id, b.id);

const encodeCursor = (cursor: ObservablesCursor): string =>
  Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64');

const INVALID_CURSOR_MESSAGE = 'The observables cursor is not valid for this sort.';

const parseCursor = (cursor: string): unknown => {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64').toString('utf8'));
  } catch {
    throw Boom.badRequest(INVALID_CURSOR_MESSAGE);
  }
};

/** Rejects a cursor of another sort, which would otherwise return the wrong page without error. */
const decodeCursor = (
  cursor: string,
  sortField: ObservableSortField,
  sortOrder: estypes.SortOrder
): ObservablesCursor => {
  const decoded = parseCursor(cursor);

  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    !('sortField' in decoded) ||
    decoded.sortField !== sortField ||
    !('sortOrder' in decoded) ||
    decoded.sortOrder !== sortOrder ||
    !('values' in decoded) ||
    !isSortValues(decoded.values, sortField) ||
    !('store' in decoded) ||
    (decoded.store !== 'field' && decoded.store !== 'type') ||
    ('moreTiedObjects' in decoded &&
      (decoded.moreTiedObjects !== true || decoded.store !== 'type')) ||
    !('id' in decoded) ||
    typeof decoded.id !== 'string'
  ) {
    throw Boom.badRequest(INVALID_CURSOR_MESSAGE);
  }

  return {
    sortField,
    sortOrder,
    values: decoded.values,
    store: decoded.store,
    id: decoded.id,
    ...('moreTiedObjects' in decoded && { moreTiedObjects: true }),
  };
};

const toKey = ({ typeKey, value }: ObservableKey): string => getObservableDedupeKey(typeKey, value);

const matchesFilters = (
  { typeKey, value }: Observable,
  typeKeys: ReadonlySet<string> | undefined,
  search: string | undefined,
  keysInCommon?: ReadonlySet<string>
): boolean =>
  (keysInCommon == null || keysInCommon.has(toKey({ typeKey, value }))) &&
  (typeKeys == null || typeKeys.has(typeKey)) &&
  (search == null || startsWithIgnoringCase(value, search));

/**
 * Loads the case, and the other case when only what both hold is listed, and authorizes reading
 * both before either one's observables are read, so the list never shows what a case the user
 * can't read holds.
 */
const getAuthorizedCases = async (
  caseId: string,
  inCommonWithCaseId: string | undefined,
  { services: { caseService }, authorization }: CasesClientArgs
): Promise<{ theCase: CaseSavedObjectTransformed; otherCase?: CaseSavedObjectTransformed }> => {
  const [theCase, otherCase] = await Promise.all([
    caseService.getCase({ id: caseId }),
    inCommonWithCaseId != null ? caseService.getCase({ id: inCommonWithCaseId }) : undefined,
  ]);
  const cases = otherCase != null ? [theCase, otherCase] : [theCase];

  await authorization.ensureAuthorized({
    operation: Operations.findObservables,
    entities: cases.map(({ id, attributes }) => ({ id, owner: attributes.owner })),
  });

  return { theCase, otherCase };
};

interface KeysInCommon {
  keys: ObservableKey[];
  /** The keys as `getObservableDedupeKey` writes them. */
  keySet: ReadonlySet<string>;
}

/**
 * The type keys and values the other case holds in both stores, of the types configured for
 * `owner`, the way similar cases reads the source case's, or none without another case. A case
 * holds at most about 10,000.
 */
const getKeysInCommon = async (
  otherCase: CaseSavedObjectTransformed | undefined,
  owner: string,
  clientArgs: CasesClientArgs,
  casesClient: CasesClient
): Promise<KeysInCommon | undefined> => {
  if (otherCase == null) {
    return undefined;
  }

  // Unlike similar cases, a failed read of the configured types fails the request: an empty list
  // would contradict the shared count the flyout opened from.
  const [availableObservableTypes, typeKeys] = await Promise.all([
    getAvailableObservableTypes(casesClient, owner),
    clientArgs.services.observableService.getter.getKeysForCase(otherCase.id),
  ]);
  const configuredTypeKeys = new Set(availableObservableTypes.map(({ key }) => key));
  const keys = [...(otherCase.attributes.observables ?? []), ...typeKeys]
    .filter(({ typeKey }) => configuredTypeKeys.has(typeKey))
    .map(({ typeKey, value }) => ({ typeKey, value }));

  return { keys, keySet: new Set(keys.map(toKey)) };
};

/**
 * Lists a case's observables a page at a time across both stores. The case field holds few, so it
 * is filtered and sorted in memory with the same rules as the search of the case's
 * `cases-observables` objects, and the two merge under one cursor: where the last observable of the
 * page sits in the merged order. With `inCommonWithCaseId`, only the observables whose type key and
 * value that case also holds are listed, matched exactly as similar cases matches them.
 */
export const findObservables = async (
  caseId: string,
  params: FindObservablesRequest,
  clientArgs: CasesClientArgs,
  casesClient: CasesClient
): Promise<FindObservablesResponse> => {
  const {
    services: { observableService },
    logger,
  } = clientArgs;

  try {
    const {
      perPage = DEFAULT_OBSERVABLES_FIND_PER_PAGE,
      cursor: encodedCursor,
      sortField = 'createdAt',
      sortOrder = 'desc',
      typeKeys,
      search,
      inCommonWithCaseId,
    } = decodeWithExcessOrThrowZod(FindObservablesRequestSchema)(params);

    const { theCase, otherCase } = await getAuthorizedCases(caseId, inCommonWithCaseId, clientArgs);

    const cursor =
      encodedCursor != null ? decodeCursor(encodedCursor, sortField, sortOrder) : undefined;
    const typeKeySet = typeKeys != null && typeKeys.length > 0 ? new Set(typeKeys) : undefined;
    const searchPrefix = search != null && search.length > 0 ? search : undefined;

    const inCommon = await getKeysInCommon(
      otherCase,
      theCase.attributes.owner,
      clientArgs,
      casesClient
    );

    const fieldMatches = (theCase.attributes.observables ?? []).filter((observable) =>
      matchesFilters(observable, typeKeySet, searchPrefix, inCommon?.keySet)
    );
    const fieldItems: PageItem[] = fieldMatches
      .map((observable) => ({
        observable,
        values: getSortValues(observable, sortField),
        store: 'field' as const,
        id: observable.id,
      }))
      .filter((item) => cursor == null || comparePositions(item, cursor, sortOrder) > 0);

    // One more than the page, so the merge knows whether another page follows.
    const typePage = await observableService.getter.findPage({
      caseId: theCase.id,
      perPage: perPage + 1,
      searchAfter: cursor?.values,
      ...(cursor?.moreTiedObjects && { afterTieId: cursor.id }),
      sortField,
      sortOrder,
      typeKeys,
      search,
      keys: inCommon?.keys,
    });
    const typeItems: PageItem[] = typePage.items.map(({ observable, sort }) => ({
      observable,
      values: sort,
      store: 'type' as const,
      id: observable.id,
    }));

    const merged = [...fieldItems, ...typeItems].sort((a, b) => comparePositions(a, b, sortOrder));
    const page = merged.slice(0, perPage);
    const last = page[page.length - 1];
    const next = merged[perPage];

    return decodeOrThrowZod(FindObservablesResponseSchema)({
      observables: page.map(({ observable }) => observable),
      total: fieldMatches.length + typePage.total,
      cursor:
        next != null && last != null
          ? encodeCursor({
              sortField,
              sortOrder,
              values: last.values,
              store: last.store,
              id: last.id,
              ...(last.store === 'type' &&
                next.store === 'type' &&
                compareSortValues(last.values, next.values, sortOrder) === 0 && {
                  moreTiedObjects: true,
                }),
            })
          : null,
    });
  } catch (error) {
    throw createCaseError({
      message: `Failed to find observables of case id: ${caseId}: ${error}`,
      error,
      logger,
    });
  }
};
