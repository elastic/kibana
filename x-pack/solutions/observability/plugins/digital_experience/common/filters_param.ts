/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FILTERS, type Filter } from '@kbn/es-query';
import { encode, safeDecode } from '@kbn/rison';
import { codePointLength } from './filter_lengths';
import { FILTER_VALUE_CAP, partitionFilterValues, type FilterValue } from './filter_values';

/*
 * A page's filters travel as one param: Kibana's own filters (`Filter[]` from `@kbn/es-query`), as
 * rison, like the filters of the SLO list or the service map. A filter is a `phrase` (one value) or
 * `phrases` (several) filter on one of the page's filters, with `meta.negate` for the values to
 * leave out:
 *
 *   !((meta:(key:browser,type:phrases,params:!(Chrome,Safari),negate:!f)),
 *     (meta:(key:browser,type:phrase,params:(query:Firefox),negate:!t)))
 *
 * The routes read `meta` only, and never a query a client wrote, so the param can name nothing but
 * a filter's values. That is also why the filters have no `query`, and are not built with
 * `buildPhrasesFilter`: their keys are the page's filters, not fields, so `buildEsQuery`, the
 * filter bar and Discover can't apply them.
 */

/**
 * A bound on the filters param, well above what the pickers produce, though not every value a
 * filter accepts at its longest.
 */
export const FILTERS_PARAM_MAX_LENGTH = 8192;

/**
 * The selected values of each filter, included or excluded; a filter without any is not applied.
 * Several included values keep the documents with any of them, and the excluded values leave out
 * those with any of them.
 */
export type FilterSelection<TName extends string> = Partial<Record<TName, FilterValue[]>>;

export type ParsedFiltersParam<TName extends string> =
  | { filters: FilterSelection<TName> }
  | { issue: string };

/** How one page's filters are written to, and read from, their param. */
export interface FiltersParamCodec<TName extends string> {
  /**
   * The filters as Kibana filters, `meta` only: the included values of each filter, then the
   * excluded ones.
   */
  toKibanaFilters: (filters: FilterSelection<TName>) => Filter[];
  /** The param of `filters`; `undefined` for none, which leaves the param out. */
  encode: (filters: FilterSelection<TName>) => string | undefined;
  /**
   * What a param selects, or what is wrong with it: not a list of `phrase` and `phrases` filters on
   * the page's filters, a value that is empty, too long, against its filter's rule or given twice,
   * or more values of a filter than it takes. It never repairs a param, so what a request asks for is what it gets.
   */
  parse: (raw: string) => ParsedFiltersParam<TName>;
  /** What is wrong with a param, or `undefined` when `parse` takes it. */
  issue: (raw: string) => string | undefined;
  /** The filters a param selects; none when it is unset or not valid. */
  read: (raw?: string) => FilterSelection<TName>;
  /** The filters of a param that are not `names`, as a param. */
  omit: (raw: string | undefined, names: readonly TName[]) => string | undefined;
  /**
   * A param with only the values of it that `filters` select, written as it is, so taking values
   * off a valid param keeps it valid, even when its own form is shorter than `encode`'s.
   */
  keep: (raw: string, filters: FilterSelection<TName>) => string | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The values of a `phrase` or `phrases` filter's `meta.params`, or `undefined` for any other. */
const valuesOf = (type: unknown, params: unknown): unknown[] | undefined => {
  if (type === FILTERS.PHRASE && isRecord(params)) {
    return [params.query];
  }
  return type === FILTERS.PHRASES && Array.isArray(params) ? params : undefined;
};

/** A rule a filter's values follow besides their length, e.g. an OS version's numeric major. */
export interface FilterValueRule {
  isValid: (value: string) => boolean;
  /** What a value looks like, in the issue of one that doesn't. */
  shape: string;
}

/** The codec of the filters `names`, each value at most as long as `maxLengths` says. */
export const createFiltersParam = <TName extends string>({
  names,
  maxLengths,
  valueRules,
  pageName,
}: {
  names: readonly TName[];
  maxLengths: Readonly<Record<TName, number>>;
  valueRules?: Readonly<Partial<Record<TName, FilterValueRule>>>;
  /** Names the page in the issues, e.g. `Overview`. */
  pageName: string;
}): FiltersParamCodec<TName> => {
  // A filter can be both included and excluded, each with its own filter.
  const maxFilters = names.length * 2;

  const isFilterName = (value: unknown): value is TName => names.some((name) => name === value);

  const kibanaFilter = (key: TName, values: string[], negate: boolean): Filter[] => {
    if (values.length === 0) {
      return [];
    }
    const meta = { key, negate, disabled: false, alias: null };
    return [
      values.length === 1
        ? { meta: { ...meta, type: FILTERS.PHRASE, params: { query: values[0] } } }
        : { meta: { ...meta, type: FILTERS.PHRASES, params: values } },
    ];
  };

  const toKibanaFilters = (filters: FilterSelection<TName>): Filter[] =>
    names.flatMap((name) => {
      const { include, exclude } = partitionFilterValues(filters[name] ?? []);
      return [...kibanaFilter(name, include, false), ...kibanaFilter(name, exclude, true)];
    });

  const encodeFilters = (filters: FilterSelection<TName>): string | undefined => {
    const kibanaFilters = toKibanaFilters(filters);
    return kibanaFilters.length === 0 ? undefined : encode(kibanaFilters);
  };

  const parse = (raw: string): ParsedFiltersParam<TName> => {
    if (raw.length > FILTERS_PARAM_MAX_LENGTH) {
      return { issue: 'The filters are too long' };
    }
    const decoded = safeDecode(raw);
    if (!Array.isArray(decoded) || decoded.length > maxFilters) {
      return { issue: `The filters must be a list of up to ${maxFilters} filters` };
    }

    const filters: FilterSelection<TName> = {};
    for (const item of decoded) {
      const meta = isRecord(item) ? item.meta : undefined;
      if (!isRecord(meta) || !isFilterName(meta.key)) {
        return { issue: `A filter must be on one of the ${pageName} filters` };
      }
      const { key, type, params, negate = false, disabled = false } = meta;
      const values = valuesOf(type, params);
      if (!values || typeof negate !== 'boolean' || disabled !== false) {
        return { issue: `The ${key} filter must be an enabled phrase or phrases filter` };
      }
      for (const value of values) {
        if (typeof value !== 'string' || value === '' || codePointLength(value) > maxLengths[key]) {
          return { issue: `A value of ${key} must be 1 to ${maxLengths[key]} characters` };
        }
        const rule = valueRules?.[key];
        if (rule && !rule.isValid(value)) {
          return { issue: `A value of ${key} must be ${rule.shape}` };
        }
        filters[key] = [...(filters[key] ?? []), { value, exclude: negate }];
      }
    }

    for (const name of names) {
      const values = filters[name] ?? [];
      if (values.length > FILTER_VALUE_CAP) {
        return { issue: `A filter takes at most ${FILTER_VALUE_CAP} values` };
      }
      if (new Set(values.map(({ value }) => value)).size < values.length) {
        return {
          issue: `A value of ${name} must not be given twice, nor both included and excluded`,
        };
      }
    }
    return { filters };
  };

  const issue = (raw: string): string | undefined => {
    const parsed = parse(raw);
    return 'issue' in parsed ? parsed.issue : undefined;
  };

  const read = (raw?: string): FilterSelection<TName> => {
    const parsed = raw ? parse(raw) : undefined;
    return parsed && 'filters' in parsed ? parsed.filters : {};
  };

  const omit = (raw: string | undefined, omitted: readonly TName[]): string | undefined => {
    const filters = read(raw);
    const kept: FilterSelection<TName> = {};
    for (const name of names) {
      if (!omitted.includes(name) && filters[name]) {
        kept[name] = filters[name];
      }
    }
    return encodeFilters(kept);
  };

  const keep = (raw: string, filters: FilterSelection<TName>): string | undefined => {
    const decoded = safeDecode(raw);
    if (!Array.isArray(decoded)) {
      return encodeFilters(filters);
    }
    const kept = decoded.flatMap((item: unknown) => {
      const meta = isRecord(item) ? item.meta : undefined;
      if (!isRecord(item) || !isRecord(meta) || !isFilterName(meta.key)) {
        return [];
      }
      const { key, type, params, negate = false } = meta;
      const isKept = (value: unknown) =>
        (filters[key] ?? []).some(
          (selected) => selected.value === value && selected.exclude === negate
        );
      const values = (valuesOf(type, params) ?? []).filter(isKept);
      if (values.length === 0) {
        return [];
      }
      return [type === FILTERS.PHRASES ? { ...item, meta: { ...meta, params: values } } : item];
    });
    return kept.length === 0 ? undefined : encode(kept);
  };

  return { toKibanaFilters, encode: encodeFilters, parse, issue, read, omit, keep };
};
