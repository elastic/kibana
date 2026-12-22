/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { termQuery, termsQuery } from '@kbn/es-query';
import { OTEL_EVENT_NAME, SESSION_ID, URL_FULL } from '@kbn/apm-types';
import { CORE_WEB_VITAL, type CoreWebVital } from '../../../../common/core_web_vitals';
import {
  SOURCE_NAVIGATION_SAME_DOCUMENT_FIELD,
  SOURCE_URL_TEMPLATE_FIELD,
} from '../../../../common/otel_source_fields';
import { PAGE_LIST_ROWS, TOP_ROWS } from '../../../../common/top_rows';
import { p75Of } from '../../../lib/helpers/aggregations';
import { apdexAggregation } from '../../../lib/helpers/apdex';
import {
  BROWSER_CSS_SELECTOR,
  BROWSER_TAG_NAME,
  EVENT_EXCEPTION,
  EVENT_NAVIGATION,
  EVENT_NAVIGATION_TIMING,
  EVENT_USER_ACTION_CLICK,
  EVENT_WEB_VITAL,
  FRUSTRATION_EVENTS,
  NAVIGATION_TIMING_LOAD_EVENT_END,
  WEB_VITAL_VALUE,
} from '../../../../common/otel_data';
import {
  CITY_FIELD,
  documentFilters,
  filterFieldOf,
  filterRuntimeMappings,
  geoSubdivisionRuntimeMappings,
  PAGE_PATH_FIELD,
  pageLoadFilters,
  pagePathRuntimeMapping,
  REGION_FIELD,
} from '../../../lib/otel/overview_filters';
import {
  applicationDocuments,
  byEnvironment,
  eventCount,
  otelSearchDefaults,
  webVitalNameFilter,
} from '../../../lib/otel/queries';
import {
  SESSION_WEIGHT_FIELD,
  sessionWeightRuntimeMappings,
  sessionWeightSum,
} from '../../../lib/otel/session_weight';
import type { ApplicationSearchParams } from '../../application_tab_route';

/**
 * Candidates per row: folding URLs into paths leaves fewer rows, and the pages with the most web
 * vitals and errors need not be those loaded the most.
 */
const PAGE_CANDIDATES_PER_ROW = 3;

/** A full page load: the navigation timing of a document. */
const PAGE_LOAD = { term: { [OTEL_EVENT_NAME]: EVENT_NAVIGATION_TIMING } };

/** An in-app route change: a navigation that stayed in the same document, with no load time. */
const ROUTE_CHANGE = {
  bool: {
    filter: [
      { term: { [OTEL_EVENT_NAME]: EVENT_NAVIGATION } },
      { term: { [SOURCE_NAVIGATION_SAME_DOCUMENT_FIELD]: true } },
    ],
  },
};

/** The 75th percentile of one web vital among the events of a page. */
const pageVital = (vital: CoreWebVital) => ({
  filter: webVitalNameFilter(vital),
  aggs: { value: p75Of(WEB_VITAL_VALUE) },
});

/** The segments with vitals and errors read per row: the rows of a breakdown and some candidates more. */
const SEGMENT_CANDIDATES_PER_ROW = 3;

/** The vitals and JS errors of the web vital and exception events of each value of a field. */
const segmentSignalsAgg = (field: string) => ({
  terms: { field, size: TOP_ROWS * SEGMENT_CANDIDATES_PER_ROW },
  aggs: {
    lcp: pageVital(CORE_WEB_VITAL.lcp),
    inp: pageVital(CORE_WEB_VITAL.inp),
    jsErrors: {
      filter: { term: { [OTEL_EVENT_NAME]: EVENT_EXCEPTION } },
      aggs: { weight: sessionWeightSum() },
    },
  },
});

const breakdownTermsAgg = (field: string, size: number) => ({
  terms: { field, size, order: { weight: 'desc' as const } },
  aggs: { weight: sessionWeightSum() },
});

const frustrationAggs = {
  weight: sessionWeightSum(),
  byType: {
    terms: { field: OTEL_EVENT_NAME, size: FRUSTRATION_EVENTS.length },
    aggs: { weight: sessionWeightSum() },
  },
  // Group distinct session counts by sampling weight so mixed-rate sessions extrapolate cleanly.
  // An app sets one rate, or a few with its versions, so the groups are few and the size is no
  // limit in practice; it is large so that a session at a rate beyond it is never left out.
  sessionsByWeight: {
    terms: { field: SESSION_WEIGHT_FIELD, size: 1000 },
    aggs: { sessions: { cardinality: { field: SESSION_ID } } },
  },
};

export interface UsageSearchOptions {
  /**
   * Also read the countries and the vitals and JS errors of every breakdown row, which only the
   * Overview shows: they cost a terms aggregation with percentiles per breakdown.
   */
  withSegments?: boolean;
  /** Read the breakdowns and their segments, which the session summaries can give instead. */
  withBreakdowns?: boolean;
  /** The application's Apdex target T in milliseconds, which each top page is scored at. */
  apdexThresholdMs: number;
}

/**
 * What users load and do in one application: top pages and breakdowns (navigation timings), top
 * clicks, frustration signals and the web vitals and JS errors of the pages, over the selected
 * environment and the Overview's filters. The
 * filter on the URL text narrows the page loads and the frustration, which carry a URL, but not
 * the clicks. The breakdowns read the fields the filters and the Sessions read,
 * so a row is a value the filter takes. The environments for the picker ignore the selected one and
 * the filters, not the KQL query.
 */
export const usageSearch = ({
  environment,
  filters = {},
  withSegments = false,
  withBreakdowns = true,
  apdexThresholdMs,
  indices,
  ...application
}: ApplicationSearchParams & UsageSearchOptions) => {
  return {
    ...otelSearchDefaults(indices.logs),
    runtime_mappings: {
      ...filterRuntimeMappings(),
      ...pagePathRuntimeMapping(),
      ...sessionWeightRuntimeMappings(),
      ...(withSegments && withBreakdowns ? geoSubdivisionRuntimeMappings() : {}),
    },
    query: {
      bool: {
        filter: [
          ...applicationDocuments(application),
          ...termsQuery(OTEL_EVENT_NAME, [
            EVENT_NAVIGATION,
            EVENT_NAVIGATION_TIMING,
            EVENT_USER_ACTION_CLICK,
            ...FRUSTRATION_EVENTS,
            EVENT_WEB_VITAL,
            EVENT_EXCEPTION,
          ]),
        ],
      },
    },
    aggs: byEnvironment(
      environment,
      {
        pageLoads: {
          filter: {
            bool: {
              filter: [
                ...termQuery(OTEL_EVENT_NAME, EVENT_NAVIGATION_TIMING),
                ...pageLoadFilters(filters),
              ],
            },
          },
          aggs: {
            weight: sessionWeightSum(),
            ...(withBreakdowns
              ? {
                  browsers: breakdownTermsAgg(filterFieldOf('browser'), TOP_ROWS),
                  operatingSystems: breakdownTermsAgg(filterFieldOf('os'), TOP_ROWS),
                  devices: breakdownTermsAgg(filterFieldOf('device'), TOP_ROWS),
                }
              : {}),
            ...(withSegments && withBreakdowns
              ? {
                  countries: breakdownTermsAgg(filterFieldOf('country'), PAGE_LIST_ROWS),
                  regions: breakdownTermsAgg(REGION_FIELD, PAGE_LIST_ROWS),
                  cities: breakdownTermsAgg(CITY_FIELD, PAGE_LIST_ROWS),
                }
              : {}),
          },
        },
        // The pages with the most views: full page loads and in-app route changes together, so a
        // single-page app's page reached mostly by route changes is ranked by all of its views
        pageViews: {
          filter: {
            bool: {
              filter: [
                { bool: { should: [PAGE_LOAD, ROUTE_CHANGE], minimum_should_match: 1 } },
                ...pageLoadFilters(filters),
              ],
            },
          },
          aggs: {
            pages: {
              // Ranked by the views the sessions stand for, so a sampled session counts for more
              terms: {
                field: filterFieldOf('pageUrl'),
                size: PAGE_LIST_ROWS,
                order: { weight: 'desc' as const },
              },
              aggs: {
                weight: sessionWeightSum(),
                pageLoads: {
                  filter: PAGE_LOAD,
                  aggs: {
                    weight: sessionWeightSum(),
                    loadTime: p75Of(NAVIGATION_TIMING_LOAD_EVENT_END),
                    apdex: apdexAggregation(NAVIGATION_TIMING_LOAD_EVENT_END, apdexThresholdMs),
                  },
                },
                routeChanges: { filter: ROUTE_CHANGE, aggs: { weight: sessionWeightSum() } },
                // Named by its route, which its web vitals and JS errors are joined on
                routed: { filter: { exists: { field: SOURCE_URL_TEMPLATE_FIELD } } },
              },
            },
          },
        },
        // The web vitals and JS errors of the top pages, joined to them by the route: they carry
        // the route of their page but no URL, so the pages of an app that reports no route have
        // none. The indexed route, not the page's runtime field: its URL fallback adds nothing here.
        pageSignals: {
          filter: {
            bool: { filter: termsQuery(OTEL_EVENT_NAME, [EVENT_WEB_VITAL, EVENT_EXCEPTION]) },
          },
          aggs: {
            pages: {
              terms: {
                field: SOURCE_URL_TEMPLATE_FIELD,
                size: PAGE_LIST_ROWS * PAGE_CANDIDATES_PER_ROW,
              },
              aggs: {
                lcp: pageVital(CORE_WEB_VITAL.lcp),
                inp: pageVital(CORE_WEB_VITAL.inp),
                cls: pageVital(CORE_WEB_VITAL.cls),
                jsErrors: {
                  filter: { term: { [OTEL_EVENT_NAME]: EVENT_EXCEPTION } },
                  aggs: { weight: sessionWeightSum() },
                },
              },
            },
          },
        },
        // The web vitals and JS errors of each browser, system, device and country, joined to the
        // rows of the breakdowns by name: the events carry the resource attributes of their page
        // load, and no URL, so the URL text filter doesn't apply.
        ...(withSegments && withBreakdowns
          ? {
              segmentSignals: {
                filter: {
                  bool: { filter: termsQuery(OTEL_EVENT_NAME, [EVENT_WEB_VITAL, EVENT_EXCEPTION]) },
                },
                aggs: {
                  browsers: segmentSignalsAgg(filterFieldOf('browser')),
                  operatingSystems: segmentSignalsAgg(filterFieldOf('os')),
                  devices: segmentSignalsAgg(filterFieldOf('device')),
                  countries: segmentSignalsAgg(filterFieldOf('country')),
                  regions: segmentSignalsAgg(REGION_FIELD),
                  cities: segmentSignalsAgg(CITY_FIELD),
                },
              },
            }
          : {}),
        clicks: {
          ...eventCount(EVENT_USER_ACTION_CLICK),
          aggs: {
            weight: sessionWeightSum(),
            selectors: {
              terms: {
                field: BROWSER_CSS_SELECTOR,
                size: TOP_ROWS,
                order: { weight: 'desc' as const },
              },
              aggs: {
                weight: sessionWeightSum(),
                tagName: { terms: { field: BROWSER_TAG_NAME, size: 1 } },
              },
            },
          },
        },
        frustration: {
          filter: {
            bool: {
              filter: [
                ...termsQuery(OTEL_EVENT_NAME, [...FRUSTRATION_EVENTS]),
                ...pageLoadFilters(filters),
              ],
            },
          },
          aggs: {
            ...frustrationAggs,
            elements: {
              terms: {
                field: BROWSER_CSS_SELECTOR,
                size: TOP_ROWS,
                order: { weight: 'desc' as const },
              },
              aggs: {
                ...frustrationAggs,
                tagName: { terms: { field: BROWSER_TAG_NAME, size: 1 } },
                topPage: { terms: { field: URL_FULL, size: 1 } },
              },
            },
            pages: {
              // The URL without its query string, so a page spread over many query strings is
              // ranked as one.
              terms: {
                field: PAGE_PATH_FIELD,
                size: TOP_ROWS * PAGE_CANDIDATES_PER_ROW,
                order: { weight: 'desc' as const },
              },
              aggs: frustrationAggs,
            },
          },
        },
      },
      documentFilters(filters)
    ),
  };
};
