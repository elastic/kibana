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
 * Whether `value` starts with `prefix`, ignoring case the way a `case_insensitive` prefix query
 * does: each character of the prefix matches itself or its other case. Lowercasing whole strings
 * would not match, since JavaScript lowercases by context and can expand a character.
 */
export const startsWithIgnoringCase = (value: string, prefix: string): boolean => {
  const valueChars = [...value];
  const prefixChars = [...prefix];

  return (
    prefixChars.length <= valueChars.length &&
    prefixChars.every(
      (char, index) => valueChars[index] === char || valueChars[index] === otherCase(char)
    )
  );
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

/** Matches the observables that reference any of the cases. */
export const caseReferencesQuery = (caseIds: string[]): estypes.QueryDslQueryContainer => ({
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
});

/** Matches the observables of the cases that also match every one of `filters`. */
export const caseObservablesQuery = (
  caseIds: string[],
  filters: estypes.QueryDslQueryContainer[] = []
): estypes.QueryDslQueryContainer => ({
  bool: { filter: [caseReferencesQuery(caseIds), ...filters] },
});

/**
 * Matches the observables whose value starts with `prefix`, ignoring case. A value longer than the
 * mapping's `ignore_above` is not indexed, so it never matches.
 */
export const valuePrefixQuery = (prefix: string): estypes.QueryDslQueryContainer => ({
  prefix: { [observableField('value')]: { value: prefix, case_insensitive: true } },
});

export interface CaseIdsBucket {
  key: string;
  doc_count: number;
}

export interface CaseIdsAggregations<Bucket extends CaseIdsBucket = CaseIdsBucket> {
  refs: { cases: { caseIds: { buckets: Bucket[]; sum_other_doc_count?: number } } };
}

/**
 * Groups the matching objects by the case they reference. The `terms` options pick and order the
 * case ids, by default the cases holding the most matches first; `aggs` runs under each case.
 */
export const buildCaseIdsAggregations = (
  terms: Omit<estypes.AggregationsTermsAggregation, 'field'>,
  aggs?: Record<string, estypes.AggregationsAggregationContainer>
): Record<string, estypes.AggregationsAggregationContainer> => ({
  refs: {
    nested: { path: 'references' },
    aggs: {
      cases: {
        filter: { term: { 'references.type': CASE_SAVED_OBJECT } },
        aggs: {
          caseIds: {
            terms: { field: 'references.id', ...terms },
            ...(aggs != null && { aggs }),
          },
        },
      },
    },
  },
});

/** The key of an observable, which no other type key and value pair shares. */
export const observableKey = ({ typeKey, value }: ObservableKey): string =>
  JSON.stringify([typeKey, value]);

/** The values of the keys grouped by type key, without repeats. */
export const groupValuesByTypeKey = (keys: ObservableKey[]): Map<string, string[]> => {
  const valuesByTypeKey = new Map<string, Set<string>>();
  for (const { typeKey, value } of keys) {
    valuesByTypeKey.set(typeKey, (valuesByTypeKey.get(typeKey) ?? new Set()).add(value));
  }

  return new Map([...valuesByTypeKey].map(([typeKey, values]) => [typeKey, [...values]]));
};

/** The fields an observable's type key and value are stored in, as Elasticsearch sees them. */
export interface ObservableKeyFields {
  typeKey: string;
  value: string;
}

export const OBSERVABLE_KEY_FIELDS: Readonly<ObservableKeyFields> = {
  typeKey: observableField('type_key'),
  value: observableField('value'),
};

/** The case's nested `observables` field. */
export const CASE_FIELD_OBSERVABLES = `${CASE_SAVED_OBJECT}.observables`;

export const CASE_FIELD_KEY_FIELDS: Readonly<ObservableKeyFields> = {
  typeKey: `${CASE_FIELD_OBSERVABLES}.typeKey`,
  value: `${CASE_FIELD_OBSERVABLES}.value`,
};

/**
 * One clause per type key holding its values as a set, so the clause count follows the number of
 * types, not the number of observables, and stays far below Elasticsearch's clause limit. `fields`
 * names the fields of the store the query runs on, `cases-observables` objects by default.
 */
export const keysQuery = (
  keys: ObservableKey[],
  fields: Readonly<ObservableKeyFields> = OBSERVABLE_KEY_FIELDS
): estypes.QueryDslQueryContainer => ({
  bool: {
    should: [...groupValuesByTypeKey(keys)].map(([typeKey, values]) => ({
      bool: {
        filter: [{ term: { [fields.typeKey]: typeKey } }, { terms: { [fields.value]: values } }],
      },
    })),
    minimum_should_match: 1,
  },
});

/** Matches the cases whose `observables` field holds any of the keys. */
export const caseFieldKeysQuery = (keys: ObservableKey[]): estypes.QueryDslQueryContainer => ({
  nested: { path: CASE_FIELD_OBSERVABLES, query: keysQuery(keys, CASE_FIELD_KEY_FIELDS) },
});

/** Keeps the observables of `owners` when it is given. */
export const ownersFilter = (owners?: string[]): estypes.QueryDslQueryContainer[] =>
  owners != null ? [{ terms: { [observableField('owner')]: owners } }] : [];

/**
 * Matches the observables holding any of the keys, of `owners` when it is given, outside the
 * excluded case.
 */
export const keysScopeQuery = ({
  keys,
  owners,
  excludeCaseId,
}: {
  keys: ObservableKey[];
  owners?: string[];
  excludeCaseId?: string;
}): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [keysQuery(keys), ...ownersFilter(owners)],
    ...(excludeCaseId != null && { must_not: [caseReferencesQuery([excludeCaseId])] }),
  },
});

export interface KeyCountBucket {
  key: string;
  doc_count: number;
  /** The cases holding the value, when the count runs on the nested case field. */
  cases?: { doc_count: number };
}

/** The aggregations `buildKeyCountAggregations` builds, as Elasticsearch returns them. */
export type KeyCountAggregations = Partial<
  Record<string, { values?: { buckets: KeyCountBucket[] } }>
>;

/**
 * Counts every key in one search: a `filter` per type key holding a `terms` aggregation over that
 * type key's values only (`include`). Each document then costs one lookup however many keys the
 * search counts, where a `filters` bucket per key would test every key against every document.
 * `aggs` runs under each value, such as a `reverse_nested` that counts the cases holding it.
 */
export const buildKeyCountAggregations = (
  keys: ObservableKey[],
  fields: Readonly<ObservableKeyFields>,
  aggs?: Record<string, estypes.AggregationsAggregationContainer>
): Record<string, estypes.AggregationsAggregationContainer> =>
  Object.fromEntries(
    [...groupValuesByTypeKey(keys)].map(([typeKey, values], index) => [
      `type${index}`,
      {
        filter: { term: { [fields.typeKey]: typeKey } },
        aggs: {
          values: {
            terms: { field: fields.value, include: values, size: values.length },
            ...(aggs != null && { aggs }),
          },
        },
      },
    ])
  );

/**
 * Reads each key's count, in key order, from the aggregations `buildKeyCountAggregations` built for
 * the same keys. A key no document holds counts 0.
 */
export const readKeyCounts = (
  keys: ObservableKey[],
  aggregations: KeyCountAggregations | undefined,
  count: (bucket: KeyCountBucket) => number
): number[] => {
  const counts = new Map<string, number>();
  [...groupValuesByTypeKey(keys)].forEach(([typeKey], index) => {
    for (const bucket of aggregations?.[`type${index}`]?.values?.buckets ?? []) {
      counts.set(observableKey({ typeKey, value: bucket.key }), count(bucket));
    }
  });

  return keys.map((key) => counts.get(observableKey(key)) ?? 0);
};

/** The aggregations `buildCaseFieldKeyCountAggregations` builds, as Elasticsearch returns them. */
export interface CaseFieldKeyCountAggregations {
  observables?: KeyCountAggregations;
}

/**
 * Counts, for each key, the cases whose `observables` field holds it: the per-type-key counts of
 * `buildKeyCountAggregations` inside the nested field, with a `reverse_nested` that counts cases.
 */
export const buildCaseFieldKeyCountAggregations = (
  keys: ObservableKey[]
): Record<string, estypes.AggregationsAggregationContainer> => ({
  observables: {
    nested: { path: CASE_FIELD_OBSERVABLES },
    aggs: buildKeyCountAggregations(keys, CASE_FIELD_KEY_FIELDS, { cases: { reverse_nested: {} } }),
  },
});

/** Reads each key's case count, in key order, from `buildCaseFieldKeyCountAggregations`. */
export const readCaseFieldKeyCounts = (
  keys: ObservableKey[],
  aggregations: CaseFieldKeyCountAggregations | undefined
): number[] => readKeyCounts(keys, aggregations?.observables, ({ cases }) => cases?.doc_count ?? 0);

export type PreviewAggregations = CaseIdsAggregations<
  CaseIdsBucket & {
    reverse: { doc_count: number; oldest?: { hits: { hits: SavedObjectsRawDoc[] } } };
  }
>;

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
): Record<string, estypes.AggregationsAggregationContainer> =>
  buildCaseIdsAggregations(
    { size: caseIds.length, include: caseIds },
    {
      reverse: {
        reverse_nested: {},
        ...(previewSize > 0 && {
          aggs: { oldest: { top_hits: { size: previewSize, sort: OLDEST_FIRST } } },
        }),
      },
    }
  );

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
