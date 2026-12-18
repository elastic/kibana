/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { estypes } from '@elastic/elasticsearch';
import type {
  Logger,
  SavedObject,
  SavedObjectsBulkDeleteStatus,
  SavedObjectsRawDoc,
} from '@kbn/core/server';
import {
  CASE_OBSERVABLE_SAVED_OBJECT,
  CASE_SAVED_OBJECT,
  MAX_OBSERVABLES_PER_CASE,
} from '../../../common/constants';
import type { Observable } from '../../../common/types/domain';
import type { ObservablePersistedAttributes } from '../../common/types/observable';
import { escapeWildcard } from '../../common/escape_wildcard';
import type {
  CaseWithFieldObservables,
  ObservableKey,
  ObservableSortField,
  ObservableSortValues,
} from './types';

/** A completed bulk delete with item failures; already-missing objects belong to neither list. */
export class ObservableBulkDeleteError extends Error {
  public readonly failedIds: string[];

  constructor(
    public readonly deletedIds: string[],
    failures: SavedObjectsBulkDeleteStatus[]
  ) {
    super(
      `Failed to delete ${failures.length} observables: ${failures
        .map(({ id, error }) => `${id}: ${error?.message ?? 'delete failed'}`)
        .join('; ')}`
    );
    this.failedIds = failures.map(({ id }) => id);
  }
}

/** Throws one error listing every per-object failure other than `toleratedStatusCode`. */
export const throwOnErrors = (
  action: string,
  results: Array<{ id: string; error?: { statusCode: number; message: string } }>,
  toleratedStatusCode: number
): void => {
  const failures = results.filter(
    ({ error }) => error != null && error.statusCode !== toleratedStatusCode
  );

  if (failures.length > 0) {
    throw Boom.internal(
      `Failed to ${action} ${failures.length} observables: ${failures
        .map(({ id, error }) => `${id}: ${error?.message}`)
        .join('; ')}`
    );
  }
};

/** Throws a 400 when a search size is outside `min` to `max`, before Elasticsearch fails the search. */
export const assertSizeInRange = (
  name: string,
  size: number,
  { min, max }: { min: number; max: number }
): void => {
  if (size >= min && size <= max) {
    return;
  }

  throw Boom.badRequest(`${name} must be from ${min} to ${max}, got ${size}`);
};

/** Runs `operation`, logging the attempt at debug and a failure at error before rethrowing it. */
export const logged = async <T>(
  log: Logger,
  operation: string,
  run: () => Promise<T>
): Promise<T> => {
  try {
    log.debug(`Attempting to ${operation}`);
    return await run();
  } catch (error) {
    log.error(`Failed to ${operation}: ${error}`, { error });
    throw error;
  }
};

export const observableField = (name: keyof ObservablePersistedAttributes): string =>
  `${CASE_OBSERVABLE_SAVED_OBJECT}.${name}`;

const SORT_FIELDS: Readonly<Record<ObservableSortField, string>> = {
  createdAt: observableField('created_at'),
  value: observableField('value'),
  typeKey: observableField('type_key'),
};

/** The indexed tie-breakers; a page boundary inside a remaining tie is resolved by saved-object ID. */
const TIE_BREAKERS: Readonly<Record<ObservableSortField, ObservableSortField[]>> = {
  createdAt: ['typeKey', 'value'],
  value: ['typeKey', 'createdAt'],
  typeKey: ['value', 'createdAt'],
};

/** The fields a sort compares, in order: the requested field, then its tie-breakers. */
export const getSortFields = (sortField: ObservableSortField): ObservableSortField[] => [
  sortField,
  ...TIE_BREAKERS[sortField],
];

/** Matches exactly one group of equal Elasticsearch sort values, including unindexed keywords. */
export const sortValueFilters = (
  sortField: ObservableSortField,
  values: ObservableSortValues
): estypes.QueryDslQueryContainer[] =>
  getSortFields(sortField).map((field, index) => {
    const name = SORT_FIELDS[field];
    const value = values[index];
    return value === null
      ? { bool: { must_not: { exists: { field: name } } } }
      : { term: { [name]: value } };
  });

/**
 * Sorts the requested field in the requested order and the tie-breakers ascending. A value over the
 * mapping's `ignore_above` has no sort value and comes last in either order, which
 * `compareSortValues` mirrors.
 */
export const buildSort = (
  sortField: ObservableSortField,
  sortOrder: estypes.SortOrder
): estypes.SortCombinations[] =>
  getSortFields(sortField).map((field, index) => ({
    [SORT_FIELDS[field]]: { order: index === 0 ? sortOrder : 'asc', missing: '_last' },
  }));

export const OLDEST_FIRST = buildSort('createdAt', 'asc');

/**
 * The sort values of an observable as Elasticsearch returns them for an object of the type: the
 * created time in epoch milliseconds, keywords as strings. A created time that does not parse
 * counts as the epoch, so it still has a value to compare and to page after.
 */
export const getSortValues = (
  { createdAt, value, typeKey }: Pick<Observable, 'createdAt' | 'value' | 'typeKey'>,
  sortField: ObservableSortField
): ObservableSortValues => {
  const valueByField: Readonly<Record<ObservableSortField, string | number>> = {
    createdAt: Number.isNaN(Date.parse(createdAt)) ? 0 : Date.parse(createdAt),
    value,
    typeKey,
  };

  return getSortFields(sortField).map((field) => valueByField[field]);
};

/**
 * Whether `values` can be the sort values of `sortField`: a number for the created time, and a
 * string, or `null` when the value was too long to index, for a keyword.
 */
export const isSortValues = (
  values: unknown,
  sortField: ObservableSortField
): values is ObservableSortValues => {
  const fields = getSortFields(sortField);

  return (
    Array.isArray(values) &&
    values.length === fields.length &&
    values.every((sortValue, index) =>
      fields[index] === 'createdAt'
        ? typeof sortValue === 'number' && Number.isFinite(sortValue)
        : sortValue === null || typeof sortValue === 'string'
    )
  );
};

/**
 * Simple case mappings JavaScript cannot produce: its lowercase of `İ` is two characters, while
 * Java's one-character mapping, which Elasticsearch folds with, gives `i`.
 */
const SIMPLE_CASE_EXCEPTIONS: Readonly<Record<string, string>> = { '\u0130': 'i' };

/**
 * The other case of one character as a case-insensitive Elasticsearch query folds it: the
 * uppercase of a lowercase letter, otherwise the lowercase, and none when that mapping would take
 * more than one character.
 */
const otherCase = (char: string): string | undefined => {
  const exception = SIMPLE_CASE_EXCEPTIONS[char];
  if (exception != null) {
    return exception;
  }

  const lower = char.toLowerCase();
  const upper = char.toUpperCase();
  const other = lower === char && upper !== char ? upper : lower;

  return other !== char && [...other].length === 1 ? other : undefined;
};

/**
 * Whether `value` contains `search`, ignoring case the way a `case_insensitive` wildcard query
 * does: each character of the search matches itself or its other case. Lowercasing whole strings
 * would not match, since JavaScript lowercases by context and can expand a character.
 */
export const includesIgnoringCase = (value: string, search: string): boolean => {
  const valueChars = [...value];
  const searchChars = [...search];
  const searchOtherCases = searchChars.map(otherCase);

  for (let start = 0; start <= valueChars.length - searchChars.length; start++) {
    if (
      searchChars.every((char, index) => {
        const valueChar = valueChars[start + index];
        return valueChar === char || valueChar === searchOtherCases[index];
      })
    ) {
      return true;
    }
  }

  return false;
};

/** Compares keywords by their UTF-8 bytes, the order Elasticsearch sorts them in. */
const compareKeywords = (a: string, b: string): number =>
  Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

/** ES|QL orders `_id` as a keyword; use the same order when merging ties in memory. */
export const compareIds = compareKeywords;

/** Compares two sort values ascending, with a missing value last. */
const compareSortValue = (left: string | number | null, right: string | number | null): number => {
  if (left === right) {
    return 0;
  }

  if (left === null) {
    return 1;
  }

  if (right === null) {
    return -1;
  }

  return typeof left === 'number' && typeof right === 'number'
    ? Math.sign(left - right)
    : compareKeywords(String(left), String(right));
};

/**
 * Compares the sort values of two observables in the order `buildSort` asks Elasticsearch for: the
 * requested field in `sortOrder`, the tie-breakers ascending, and a missing value last either way.
 */
export const compareSortValues = (
  a: ObservableSortValues,
  b: ObservableSortValues,
  sortOrder: estypes.SortOrder
): number => {
  for (const [index, left] of a.entries()) {
    const compared = compareSortValue(left, b[index]);

    if (compared !== 0) {
      // A missing value comes last in either order, so only a comparison of two values reverses.
      const bothPresent = left !== null && b[index] !== null;
      return index === 0 && sortOrder === 'desc' && bothPresent ? -compared : compared;
    }
  }

  return 0;
};

/** Matches the observables of the cases that also match every one of `filters`. */
export const caseObservablesQuery = (
  caseIds: string[],
  filters: estypes.QueryDslQueryContainer[] = []
): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [
      {
        nested: {
          path: 'references',
          query: {
            bool: {
              filter: [
                { term: { 'references.type': CASE_SAVED_OBJECT } },
                { terms: { 'references.id': caseIds } },
              ],
            },
          },
        },
      },
      ...filters,
    ],
  },
});

/**
 * The `wildcard` sub-field of the value. A search for part of a value on it reads only the objects
 * holding the search's 3-character pieces; on the `keyword` field it would check every distinct
 * value in the index.
 */
export const OBSERVABLE_VALUE_SUBSTRING_FIELD = `${observableField('value')}.wildcard`;

/**
 * Matches the documents whose observable value `field` contains `search` anywhere, ignoring case
 * one character at a time. A value longer than the field's `ignore_above`, where it has one, is not
 * indexed, so it never matches.
 */
export const valueContainsQuery = (
  field: string,
  search: string
): estypes.QueryDslQueryContainer => ({
  wildcard: { [field]: { value: `*${escapeWildcard(search)}*`, case_insensitive: true } },
});

export interface CaseIdsAggregations {
  refs: { cases: { caseIds: { buckets: Array<{ key: string }> } } };
}

/**
 * Groups the matching objects by case and keeps up to `size` case ids, the cases holding the most
 * matches first.
 */
export const buildCaseIdsAggregations = (
  size: number
): Record<string, estypes.AggregationsAggregationContainer> => ({
  refs: {
    nested: { path: 'references' },
    aggs: {
      cases: {
        filter: { term: { 'references.type': CASE_SAVED_OBJECT } },
        aggs: { caseIds: { terms: { field: 'references.id', size } } },
      },
    },
  },
});

/**
 * One clause per type key holding its values as a set, so the clause count follows the number of
 * types, not the number of observables, and stays far below Elasticsearch's clause limit.
 */
export const keysQuery = (keys: ObservableKey[]): estypes.QueryDslQueryContainer => {
  const valuesByTypeKey = new Map<string, Set<string>>();
  for (const { typeKey, value } of keys) {
    valuesByTypeKey.set(typeKey, (valuesByTypeKey.get(typeKey) ?? new Set()).add(value));
  }

  return {
    bool: {
      should: [...valuesByTypeKey].map(([typeKey, values]) => ({
        bool: {
          filter: [
            { term: { [observableField('type_key')]: typeKey } },
            { terms: { [observableField('value')]: [...values] } },
          ],
        },
      })),
      minimum_should_match: 1,
    },
  };
};

export interface PreviewAggregations {
  refs: {
    cases: {
      caseIds: {
        buckets: Array<{
          key: string;
          reverse: { doc_count: number; oldest?: { hits: { hits: SavedObjectsRawDoc[] } } };
        }>;
      };
    };
  };
}

/**
 * How many of their oldest objects the cases need to fill their responses to 50 observables after
 * the ones in their fields: the most room any case has left, so at most 50, which stays under the
 * index's `max_inner_result_window` (100 by default).
 */
export const getPreviewSize = (cases: CaseWithFieldObservables[]): number =>
  cases.reduce(
    (size, { observables }) => Math.max(size, MAX_OBSERVABLES_PER_CASE - observables.length),
    0
  );

/**
 * Buckets the objects by case, counting each case's objects and, unless `previewSize` is 0, keeping
 * its oldest `previewSize`.
 */
export const buildPreviewAggregations = (
  caseIds: string[],
  previewSize: number
): Record<string, estypes.AggregationsAggregationContainer> => ({
  refs: {
    nested: { path: 'references' },
    aggs: {
      cases: {
        filter: { term: { 'references.type': CASE_SAVED_OBJECT } },
        aggs: {
          caseIds: {
            terms: { field: 'references.id', size: caseIds.length, include: caseIds },
            aggs: {
              reverse: {
                reverse_nested: {},
                ...(previewSize > 0 && {
                  aggs: { oldest: { top_hits: { size: previewSize, sort: OLDEST_FIRST } } },
                }),
              },
            },
          },
        },
      },
    },
  },
});

export const getTotal = (total: estypes.SearchTotalHits | number | undefined): number =>
  typeof total === 'number' ? total : (total?.value ?? 0);

export const toObservable = ({
  id,
  attributes,
}: Pick<SavedObject<ObservablePersistedAttributes>, 'id' | 'attributes'>): Observable => ({
  id,
  typeKey: attributes.type_key,
  value: attributes.value,
  description: attributes.description ?? null,
  createdAt: attributes.created_at,
  updatedAt: attributes.updated_at ?? null,
});
