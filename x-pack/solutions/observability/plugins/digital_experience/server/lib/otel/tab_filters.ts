/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import {
  EXCEPTION_TYPE,
  HTTP_REQUEST_METHOD,
  HTTP_RESPONSE_STATUS_CODE,
  URL_FULL,
} from '@kbn/apm-types';
import { partitionFilterValues } from '../../../common/filter_values';
import {
  OVERVIEW_FILTER_MAX_LENGTHS,
  OVERVIEW_FILTER_SIZE,
  type OverviewFilters,
} from '../../../common/overview_filters';
import { pageFilterValue } from '../../../common/page_url';
import type { FacetBucket } from '../../../common/sessions';
import {
  NETWORK_STATUS_CODE,
  TAB_FACET_MAX_LENGTHS,
  type ErrorFilterName,
  type NetworkFilterName,
  type TabFacets,
} from '../../../common/tab_facets';
import { facetAggregations, facetBuckets, type FacetAggregation } from '../helpers/aggregations';
import { documentFilters, filterFieldOf, termsFilters } from './overview_filters';
import { inEnvironmentFilter } from './queries';

type FilterName = ErrorFilterName | NetworkFilterName;
interface TabFilters {
  filters?: OverviewFilters;
  facets?: TabFacets;
  environment?: string;
}

export const DOMAIN_FIELD = 'digital_experience_filter_domain';

const FACET_FIELDS = {
  errorType: EXCEPTION_TYPE,
  method: HTTP_REQUEST_METHOD,
  statusCode: HTTP_RESPONSE_STATUS_CODE,
  domain: DOMAIN_FIELD,
  requestUrl: URL_FULL,
} satisfies Record<keyof TabFacets, string>;
const FACET_NAMES = Object.keys(FACET_FIELDS) as Array<keyof TabFacets>;
const isFacet = (name: FilterName): name is keyof TabFacets => name in FACET_FIELDS;

const matchDomain = (value: string) => value.toLowerCase();
const matchValue = (name: FilterName) => {
  if (name === 'pageUrl') return pageFilterValue;
  if (name === 'domain') return matchDomain;
  return undefined;
};

export const tabDocumentFilters = (
  { filters = {}, facets = {} }: TabFilters,
  omit?: FilterName
): estypes.QueryDslQueryContainer[] => [
  ...documentFilters(filters, omit && !isFacet(omit) ? omit : undefined),
  ...FACET_NAMES.flatMap((name) => {
    const selection = facets[name];
    if (name === omit || !selection) return [];
    const { include, exclude } = partitionFilterValues(selection);
    const match = matchValue(name);
    return termsFilters(FACET_FIELDS[name], {
      include: match ? include.map(match) : include,
      exclude: match ? exclude.map(match) : exclude,
    });
  }),
];

/** Scope every facet to the same events, but apply only the other facets' selections. */
export const tabFilterOptionsAgg = (
  names: readonly FilterName[],
  params: TabFilters,
  events: estypes.QueryDslQueryContainer[] = []
) => ({
  filter: inEnvironmentFilter(params.environment, events),
  aggs: Object.fromEntries(
    names.map(
      (name) =>
        [
          name,
          {
            filter: { bool: { filter: tabDocumentFilters(params, name) } },
            aggs: facetAggregations(
              isFacet(name) ? FACET_FIELDS[name] : filterFieldOf(name),
              OVERVIEW_FILTER_SIZE,
              isFacet(name) ? params.facets?.[name] : params.filters?.[name],
              matchValue(name)
            ),
          },
        ] as const
    )
  ),
});

const MAX_LENGTHS = { ...OVERVIEW_FILTER_MAX_LENGTHS, ...TAB_FACET_MAX_LENGTHS };

export const toTabFilterOptions = <Name extends FilterName>(
  names: readonly Name[],
  options?: object
): Record<Name, FacetBucket[]> => {
  const aggregations = options as Partial<Record<Name, FacetAggregation>> | undefined;
  return Object.fromEntries(
    names.map((name) => [
      name,
      facetBuckets(aggregations?.[name]).filter(({ key }) =>
        name === 'statusCode'
          ? NETWORK_STATUS_CODE.test(key)
          : key.length > 0 && key.length <= MAX_LENGTHS[name]
      ),
    ])
  ) as Record<Name, FacetBucket[]>;
};
