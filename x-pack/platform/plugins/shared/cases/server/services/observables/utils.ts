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

/**
 * Tie-breakers after the requested sort field. A type key and value are unique within a case, a
 * repeat aside, and the created time also separates repeats unless they were added at the same
 * moment, so the sort orders a case's observables. Elasticsearch cannot sort on `_id`, so two
 * objects that tie on every field can come back in either order, and `search_after` skips the
 * second when a page ends on the first.
 */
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
 * Characters a case-insensitive Elasticsearch query treats as the same letter beyond their upper
 * and lower case. Lucene's `CaseFolding` adds them to Java's one-character case mappings: Σ also
 * matches ς, k also matches the Kelvin sign. Taken from Lucene 10.5, and with the rest of
 * `matchesIgnoringCase` they give the same matches as Lucene for every Unicode character.
 */
const CASE_FOLDING_GROUPS: readonly string[] = [
  'Kk\u212A', // K k K
  'Ss\u017F', // S s ſ
  '\u00B5\u039C\u03BC', // µ Μ μ
  '\u00C5\u00E5\u212B', // Å å Å
  '\u00DF\u1E9E', // ß ẞ
  '\u01C4\u01C5\u01C6', // Ǆ ǅ ǆ
  '\u01C7\u01C8\u01C9', // Ǉ ǈ ǉ
  '\u01CA\u01CB\u01CC', // Ǌ ǋ ǌ
  '\u01F1\u01F2\u01F3', // Ǳ ǲ ǳ
  '\u0345\u0399\u03B9\u1FBE', // ◌ͅ Ι ι ι
  '\u0390\u1FD3', // ΐ ΐ
  '\u0392\u03B2\u03D0', // Β β ϐ
  '\u0395\u03B5\u03F5', // Ε ε ϵ
  '\u0398\u03B8\u03D1\u03F4', // Θ θ ϑ ϴ
  '\u039A\u03BA\u03F0', // Κ κ ϰ
  '\u03A0\u03C0\u03D6', // Π π ϖ
  '\u03A1\u03C1\u03F1', // Ρ ρ ϱ
  '\u03A3\u03C2\u03C3', // Σ ς σ
  '\u03A6\u03C6\u03D5', // Φ φ ϕ
  '\u03A9\u03C9\u2126', // Ω ω Ω
  '\u03B0\u1FE3', // ΰ ΰ
  '\u0412\u0432\u1C80', // В в ᲀ
  '\u0414\u0434\u1C81', // Д д ᲁ
  '\u041E\u043E\u1C82', // О о ᲂ
  '\u0421\u0441\u1C83', // С с ᲃ
  '\u0422\u0442\u1C84\u1C85', // Т т ᲄ ᲅ
  '\u042A\u044A\u1C86', // Ъ ъ ᲆ
  '\u0462\u0463\u1C87', // Ѣ ѣ ᲇ
  '\u1C88\uA64A\uA64B', // ᲈ Ꙋ ꙋ
  '\u1E60\u1E61\u1E9B', // Ṡ ṡ ẛ
  '\u1F80\u1F88', // ᾀ ᾈ
  '\u1F81\u1F89', // ᾁ ᾉ
  '\u1F82\u1F8A', // ᾂ ᾊ
  '\u1F83\u1F8B', // ᾃ ᾋ
  '\u1F84\u1F8C', // ᾄ ᾌ
  '\u1F85\u1F8D', // ᾅ ᾍ
  '\u1F86\u1F8E', // ᾆ ᾎ
  '\u1F87\u1F8F', // ᾇ ᾏ
  '\u1F90\u1F98', // ᾐ ᾘ
  '\u1F91\u1F99', // ᾑ ᾙ
  '\u1F92\u1F9A', // ᾒ ᾚ
  '\u1F93\u1F9B', // ᾓ ᾛ
  '\u1F94\u1F9C', // ᾔ ᾜ
  '\u1F95\u1F9D', // ᾕ ᾝ
  '\u1F96\u1F9E', // ᾖ ᾞ
  '\u1F97\u1F9F', // ᾗ ᾟ
  '\u1FA0\u1FA8', // ᾠ ᾨ
  '\u1FA1\u1FA9', // ᾡ ᾩ
  '\u1FA2\u1FAA', // ᾢ ᾪ
  '\u1FA3\u1FAB', // ᾣ ᾫ
  '\u1FA4\u1FAC', // ᾤ ᾬ
  '\u1FA5\u1FAD', // ᾥ ᾭ
  '\u1FA6\u1FAE', // ᾦ ᾮ
  '\u1FA7\u1FAF', // ᾧ ᾯ
  '\u1FB3\u1FBC', // ᾳ ᾼ
  '\u1FC3\u1FCC', // ῃ ῌ
  '\u1FF3\u1FFC', // ῳ ῼ
  '\uFB05\uFB06', // ﬅ ﬆ
];

const CASE_FOLDING_GROUP_OF: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  CASE_FOLDING_GROUPS.flatMap((group) => {
    const chars = new Set(group);
    return [...chars].map((char) => [char, chars] as const);
  })
);

/**
 * Java lowercases `İ` to `i`, so Elasticsearch matches `i` for it, while JavaScript's lowercase of
 * it is two characters. `i` does not match `İ` in return.
 */
const ONE_WAY_CASES: Readonly<Record<string, string>> = { '\u0130': 'i' };

const oneChar = (text: string): string | undefined => ([...text].length === 1 ? text : undefined);

/** Whether a case-insensitive Elasticsearch query matches `valueChar` for `searchChar`. */
const matchesIgnoringCase = (searchChar: string, valueChar: string): boolean =>
  valueChar === searchChar ||
  valueChar === oneChar(searchChar.toUpperCase()) ||
  valueChar === oneChar(searchChar.toLowerCase()) ||
  CASE_FOLDING_GROUP_OF.get(searchChar)?.has(valueChar) === true ||
  ONE_WAY_CASES[searchChar] === valueChar;

/**
 * Whether `value` starts with `prefix`, ignoring case the way a `case_insensitive` prefix query
 * does: each character of the prefix matches the characters Lucene folds it to. Lowercasing whole
 * strings would not match, since JavaScript lowercases by context and can expand a character.
 */
export const startsWithIgnoringCase = (value: string, prefix: string): boolean => {
  const valueChars = [...value];
  const prefixChars = [...prefix];

  return (
    prefixChars.length <= valueChars.length &&
    prefixChars.every((char, index) => matchesIgnoringCase(char, valueChars[index]))
  );
};

/** Compares keywords by their UTF-8 bytes, the order Elasticsearch sorts them in. */
const compareKeywords = (a: string, b: string): number =>
  Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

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
