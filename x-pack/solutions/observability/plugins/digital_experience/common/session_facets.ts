/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encode, safeDecode } from '@kbn/rison';
import { lazySchema, z } from '@kbn/zod/v4';
import { FILTER_VALUE_CAP, singleIncludedValue, type FilterValue } from './filter_values';
import { SESSIONS_LIST_MAX_FACET_LENGTHS } from './sessions';

export const SESSION_FACET_NAMES = [
  'browser',
  'os',
  'device',
  'country',
  'appVersion',
  'entryPage',
] as const;
export type SessionFacetName = (typeof SESSION_FACET_NAMES)[number];
export type SessionFacetFilters = Partial<Record<SessionFacetName, FilterValue[]>>;
type SessionFacetQuery = Partial<Record<SessionFacetName | 'facets', string>>;
export const SESSION_FACETS_PARAM_MAX_LENGTH = 8192;

const facet = (name: SessionFacetName) =>
  z
    .array(
      z.strictObject({
        value: z.string().min(1).max(SESSIONS_LIST_MAX_FACET_LENGTHS[name]),
        exclude: z.boolean(),
      })
    )
    .min(1)
    .max(FILTER_VALUE_CAP)
    .refine(
      (values) =>
        singleIncludedValue(values) === undefined &&
        new Set(values.map(({ value }) => value)).size === values.length
    )
    .optional();

const facetsSchema = lazySchema(() =>
  z
    .strictObject({
      browser: facet('browser'),
      os: facet('os'),
      device: facet('device'),
      country: facet('country'),
      appVersion: facet('appVersion'),
      entryPage: facet('entryPage'),
    })
    .refine((filters) => Object.keys(filters).length > 0)
);

const parseFacets = (input?: string): SessionFacetFilters | undefined =>
  input && input.length <= SESSION_FACETS_PARAM_MAX_LENGTH
    ? facetsSchema.safeParse(safeDecode(input)).data
    : undefined;

export const sessionFacetsParamIssue = (
  input: string,
  query: SessionFacetQuery = {}
): string | undefined => {
  const filters = parseFacets(input);
  if (!filters) return 'Invalid session facets';
  if (SESSION_FACET_NAMES.some((name) => query[name] !== undefined && filters[name])) {
    return 'A session facet must not be specified twice';
  }
  return undefined;
};

export const decodeSessionFacets = (query: SessionFacetQuery): SessionFacetFilters => {
  const filters = parseFacets(query.facets) ?? {};
  for (const name of SESSION_FACET_NAMES) {
    const value = query[name];
    if (value && value.length <= SESSIONS_LIST_MAX_FACET_LENGTHS[name]) {
      filters[name] = [{ value, exclude: false }];
    }
  }
  return filters;
};

/** Keep existing links readable and reserve `facets` for exclusions and multi-selects. */
export const encodeSessionFacets = (filters: SessionFacetFilters): SessionFacetQuery => {
  const query: SessionFacetQuery = {};
  const complex: SessionFacetFilters = {};
  for (const name of SESSION_FACET_NAMES) {
    const values = filters[name];
    if (!values?.length) continue;
    const single = singleIncludedValue(values);
    if (single !== undefined) {
      query[name] = single;
    } else {
      complex[name] = values;
    }
  }
  if (Object.keys(complex).length) query.facets = encode(complex);
  return query;
};
