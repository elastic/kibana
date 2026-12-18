/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { partitionFilterValues } from '../../../common/filter_values';
import { matchedFilterValues, pageFilterValue } from '../../../common/page_url';
import {
  isFreeTextFilter,
  OVERVIEW_FILTER_MAX_LENGTHS,
  OVERVIEW_FILTER_NAMES,
  OVERVIEW_FILTER_SIZE,
  URL_FILTER_NAMES,
  type ListedFilterName,
  type OverviewFilterName,
  type OverviewFilterOptions,
  type OverviewFilters,
} from '../../../common/overview_filters';
import { ENVIRONMENT_FIELDS, EVENT_NAVIGATION_TIMING } from '../../../common/otel_data';
import {
  FIELD_VALUE_LABELS,
  FILTER_SOURCE_FIELDS,
  PAGE_PATH_FIELDS,
} from '../../../common/overview_filter_fields';
import { SESSION_ATTRIBUTE_FIELDS } from '../../../common/session_attribute_fields';
import { facetAggregations, facetBuckets, type FacetAggregation } from '../helpers/aggregations';
import { environmentFilter } from '../helpers/environment';
import { eventCount } from './queries';

/** The runtime field that coalesces the alternatives of a filter. */
const runtimeFieldOf = (name: OverviewFilterName) => `digital_experience_filter_${name}`;

/** The field to filter and aggregate a filter on. */
export const filterFieldOf = (name: OverviewFilterName): string =>
  FILTER_SOURCE_FIELDS[name].length > 1 ? runtimeFieldOf(name) : FILTER_SOURCE_FIELDS[name][0];

/**
 * Takes the first non-empty value of the fields, like the session summaries do, so a
 * document with the same value in both scopes is counted once. Unmapped fields are skipped: the
 * OTel indices map only what their data had. A field with `params.labels` says its value in other
 * words, e.g. `true` as "Mobile"; a value without a label is skipped. A field of
 * `params.pathFields` is read as a page: its URL without the query string and the fragment (unless
 * that is a route), as the ES|QL queries' `pagePathValue` does.
 */
const COALESCE_SCRIPT = `
  String pagePath(String url) {
    StringBuilder kept = new StringBuilder();
    boolean inQuery = false;
    for (int i = 0; i < url.length(); i++) {
      char c = url.charAt(i);
      if (c == (char) '?') {
        inQuery = true;
      } else if (c == (char) '#') {
        inQuery = false;
      }
      if (!inQuery) {
        kept.append(c);
      }
    }
    String path = kept.toString();
    int hash = path.indexOf('#');
    if (hash >= 0 && !(hash + 1 < path.length() && path.charAt(hash + 1) == (char) '/')) {
      path = path.substring(0, hash);
    }
    return path;
  }

  for (def field : params.fields) {
    if (doc.containsKey(field) && doc[field].size() > 0) {
      String value = doc[field].value.toString().trim();
      if (params.pathFields.contains(field)) {
        value = pagePath(value);
      }
      def labels = params.labels.get(field);
      if (labels != null) {
        value = labels.getOrDefault(value, '');
      }
      if (value != '' && value != 'null') {
        emit(value);
        break;
      }
    }
  }
`;

/**
 * The URL of an event as a page, without its query string and fragment (`PAGE_PATH_FIELDS`), which
 * groups a page's URLs where `url.full` has one value for each query string. Unlike the page
 * filter, it has no route: the sessions' frustrated pages are paths, which a row links to.
 */
export const PAGE_PATH_FIELD = 'digital_experience_page_path';

/** The runtime field of `PAGE_PATH_FIELD`; add it to a search that ranks pages by it. */
export const pagePathRuntimeMapping = (): estypes.MappingRuntimeFields => ({
  [PAGE_PATH_FIELD]: {
    type: 'keyword' as const,
    script: {
      source: COALESCE_SCRIPT,
      params: {
        fields: [...PAGE_PATH_FIELDS],
        labels: FIELD_VALUE_LABELS,
        pathFields: [...PAGE_PATH_FIELDS],
      },
    },
  },
});

/** The runtime fields of the filters that read more than one field; add them to a search. */
export const filterRuntimeMappings = (): estypes.MappingRuntimeFields =>
  Object.fromEntries(
    OVERVIEW_FILTER_NAMES.filter((name) => FILTER_SOURCE_FIELDS[name].length > 1).map((name) => [
      runtimeFieldOf(name),
      {
        type: 'keyword' as const,
        script: {
          source: COALESCE_SCRIPT,
          params: {
            fields: [...FILTER_SOURCE_FIELDS[name]],
            labels: FIELD_VALUE_LABELS,
            pathFields: [...PAGE_PATH_FIELDS],
          },
        },
      },
    ])
  );

export const REGION_FIELD = 'digital_experience_geo_region';
export const CITY_FIELD = 'digital_experience_geo_city';

const GEO_SUBDIVISION_SCRIPT = `
  // A Painless function can't read the script's variables, so it takes the doc values itself
  String firstNonEmpty(def docValues, List fields) {
    for (def field : fields) {
      if (docValues.containsKey(field) && docValues[field].size() > 0) {
        String value = docValues[field].value.toString().trim();
        if (value != '' && value != 'null') {
          return value;
        }
      }
    }
    return '';
  }

  String primary = firstNonEmpty(doc, params.primary);
  if (primary != '') {
    StringBuilder out = new StringBuilder(primary);
    if (params.region.size() > 0) {
      String region = firstNonEmpty(doc, params.region);
      if (region != '' && !region.equals(primary)) {
        out.append(', ').append(region);
      }
    }
    String country = firstNonEmpty(doc, params.country);
    if (country != '') {
      out.append(', ').append(country);
    }
    emit(out.toString());
  }
`;

/** Runtime fields coalescing ECS and OTel GeoIP region/city fields with parent geo disambiguation. */
export const geoSubdivisionRuntimeMappings = (): estypes.MappingRuntimeFields => ({
  [REGION_FIELD]: {
    type: 'keyword' as const,
    script: {
      source: GEO_SUBDIVISION_SCRIPT,
      params: {
        primary: [...SESSION_ATTRIBUTE_FIELDS.region],
        region: [],
        country: [...SESSION_ATTRIBUTE_FIELDS.countryIso],
      },
    },
  },
  [CITY_FIELD]: {
    type: 'keyword' as const,
    script: {
      source: GEO_SUBDIVISION_SCRIPT,
      params: {
        primary: [...SESSION_ATTRIBUTE_FIELDS.city],
        region: [...SESSION_ATTRIBUTE_FIELDS.region],
        country: [...SESSION_ATTRIBUTE_FIELDS.countryIso],
      },
    },
  },
});

/** `value` as a wildcard pattern's literal text: `*` and `?` match themselves. */
const escapeWildcard = (value: string): string => value.replace(/[\\*?]/g, '\\$&');

/** One query for the page URLs that contain `text`, whatever its case. */
const containsQuery = (field: string, text: string): estypes.QueryDslQueryContainer => ({
  wildcard: { [field]: { value: `*${escapeWildcard(text)}*`, case_insensitive: true } },
});

/**
 * Keeps the documents with any included value of a filter and none of its excluded values. The
 * values of a filter that matches text are patterns: the URLs that contain any included text and
 * none of the excluded.
 */
const filterClause = (
  name: OverviewFilterName,
  filters: OverviewFilters
): estypes.QueryDslQueryContainer[] => {
  const partitioned = partitionFilterValues(filters[name] ?? []);
  const include = matchedFilterValues(name, partitioned.include);
  const exclude = matchedFilterValues(name, partitioned.exclude);
  const field = filterFieldOf(name);
  if (isFreeTextFilter(name)) {
    return [
      ...(include.length > 0
        ? [
            {
              bool: {
                should: include.map((text) => containsQuery(field, text)),
                minimum_should_match: 1,
              },
            },
          ]
        : []),
      ...(exclude.length > 0
        ? [{ bool: { must_not: exclude.map((text) => containsQuery(field, text)) } }]
        : []),
    ];
  }
  return termsFilters(field, { include, exclude });
};

export const termsFilters = (
  field: string,
  { include, exclude }: ReturnType<typeof partitionFilterValues>
): estypes.QueryDslQueryContainer[] => [
  ...(include.length > 0 ? [{ terms: { [field]: include } }] : []),
  ...(exclude.length > 0 ? [{ bool: { must_not: [{ terms: { [field]: exclude } }] } }] : []),
];

/**
 * The selected filters that narrow every log of the Overview, except `exclude`'s own. The filters
 * on the URL text are left out: the web vitals and JS errors carry no URL, so they narrow the page
 * loads only (`pageLoadFilters`).
 */
export const documentFilters = (
  filters: OverviewFilters,
  exclude?: OverviewFilterName
): estypes.QueryDslQueryContainer[] =>
  OVERVIEW_FILTER_NAMES.filter(
    (name) => !URL_FILTER_NAMES.some((url) => url === name) && name !== exclude
  ).flatMap((name) => filterClause(name, filters));

/** The selected filters on the URL text, which narrow the page loads (except `exclude`'s own). */
export const pageLoadFilters = (
  filters: OverviewFilters,
  exclude?: OverviewFilterName
): estypes.QueryDslQueryContainer[] =>
  URL_FILTER_NAMES.filter((name) => name !== exclude).flatMap((name) =>
    filterClause(name, filters)
  );

const optionsKeyOf = (name: ListedFilterName) => `${name}Options` as const;

export type FilterOptionsAggregations = Record<`${ListedFilterName}Options`, FacetAggregation>;

const LISTED_FILTER_NAMES = OVERVIEW_FILTER_NAMES.filter(
  (name): name is ListedFilterName => !isFreeTextFilter(name)
);

/**
 * Each listed filter's most used values among the page loads of `environment`, narrowed by the
 * other selected filters. A filter that matches text has no list.
 */
export const filterOptionsAggs = (
  filters: OverviewFilters,
  environment: string | undefined,
  names: readonly ListedFilterName[] = LISTED_FILTER_NAMES
): Record<string, estypes.AggregationsAggregationContainer> =>
  Object.fromEntries(
    names.map((name) => [
      optionsKeyOf(name),
      {
        filter: {
          bool: {
            filter: [
              environmentFilter(ENVIRONMENT_FIELDS, environment),
              eventCount(EVENT_NAVIGATION_TIMING).filter,
              ...documentFilters(filters, name),
              ...pageLoadFilters(filters, name),
            ],
          },
        },
        aggs: facetAggregations(
          filterFieldOf(name),
          OVERVIEW_FILTER_SIZE,
          filters[name],
          name === 'pageUrl' ? pageFilterValue : undefined
        ),
      },
    ])
  );

const toBuckets = (name: ListedFilterName, aggregation?: FacetAggregation) =>
  facetBuckets(aggregation).filter(({ key }) => key.length <= OVERVIEW_FILTER_MAX_LENGTHS[name]);

/** The values of every filter; empty ones for the empty data of indices that do not exist. */
export const toFilterOptions = (
  aggregations?: Partial<FilterOptionsAggregations>
): OverviewFilterOptions => ({
  browser: toBuckets('browser', aggregations?.browserOptions),
  os: toBuckets('os', aggregations?.osOptions),
  device: toBuckets('device', aggregations?.deviceOptions),
  country: toBuckets('country', aggregations?.countryOptions),
  appVersion: toBuckets('appVersion', aggregations?.appVersionOptions),
  pageUrl: toBuckets('pageUrl', aggregations?.pageUrlOptions),
  // Text the URL contains is written, not picked from a list.
  pageContains: [],
});
