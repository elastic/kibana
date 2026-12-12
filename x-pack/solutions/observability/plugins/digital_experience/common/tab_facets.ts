/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encode, safeDecode } from '@kbn/rison';
import { lazySchema, z } from '@kbn/zod/v4';
import { FILTER_VALUE_CAP, type FilterValue } from './filter_values';

export const ERROR_FILTER_NAMES = [
  'browser',
  'os',
  'country',
  'appVersion',
  'device',
  'pageUrl',
  'errorType',
] as const;
export const NETWORK_FILTER_NAMES = [
  'browser',
  'os',
  'country',
  'method',
  'statusCode',
  'domain',
  'requestUrl',
] as const;
export type ErrorFilterName = (typeof ERROR_FILTER_NAMES)[number];
export type NetworkFilterName = (typeof NETWORK_FILTER_NAMES)[number];
export type FilterTab = 'errors' | 'network';

export const NETWORK_STATUS_CODE = /^(0|[1-5]\d{2})$/;

/** GROK needs a named capture; the table's runtime field reads the first group. */
export const networkDomainPattern = (engine: 'grok' | 'painless'): string =>
  `^https?://(?:[^/?#]*@)?(${engine === 'grok' ? '?<filter_domain>' : ''}[a-z0-9.-]+)(?::[0-9]+)?(?:[/?#]|$)`;

export const TAB_FACETS_MAX_LENGTH = 8192;
export const TAB_FACET_MAX_LENGTHS = {
  errorType: 256,
  method: 64,
  statusCode: 3,
  domain: 256,
  requestUrl: 1024,
} as const;
type TabFacetName = keyof typeof TAB_FACET_MAX_LENGTHS;
export type TabFacets = Partial<Record<TabFacetName, FilterValue[]>>;

const values = (name: TabFacetName) => {
  const text = z.string().min(1).max(TAB_FACET_MAX_LENGTHS[name]);
  return z
    .array(
      z.strictObject({
        value: name === 'statusCode' ? text.regex(NETWORK_STATUS_CODE) : text,
        exclude: z.boolean(),
      })
    )
    .min(1)
    .max(FILTER_VALUE_CAP)
    .refine((items) => new Set(items.map(({ value }) => value)).size === items.length);
};

const schemas = {
  errors: lazySchema(() => z.strictObject({ errorType: values('errorType') })),
  network: lazySchema(() =>
    z
      .strictObject({
        method: values('method').optional(),
        statusCode: values('statusCode').optional(),
        domain: values('domain').optional(),
        requestUrl: values('requestUrl').optional(),
      })
      .refine((facets) => Object.keys(facets).length > 0)
  ),
};

export const decodeTabFacets = (tab: FilterTab, input?: string): TabFacets | undefined =>
  input && input.length <= TAB_FACETS_MAX_LENGTH
    ? schemas[tab].safeParse(safeDecode(input)).data
    : undefined;

/** Shared dimensions stay in the Overview's `filters` parameter for cross-tab links. */
export const encodeTabFacets = (
  tab: FilterTab,
  filters: Partial<Record<ErrorFilterName | NetworkFilterName, FilterValue[]>>
): string | undefined => {
  const entries = schemas[tab]
    .keyof()
    .options.filter((name) => filters[name]?.length)
    .map((name) => [name, filters[name]]);
  return entries.length ? encode(Object.fromEntries(entries)) : undefined;
};
