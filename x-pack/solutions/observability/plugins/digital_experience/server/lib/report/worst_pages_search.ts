/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { termQuery, termsQuery } from '@kbn/es-query';
import { OTEL_EVENT_NAME, TELEMETRY_SDK_LANGUAGE } from '@kbn/apm-types';
import {
  CORE_WEB_VITAL,
  CORE_WEB_VITAL_THRESHOLDS,
  getVitalRating,
} from '../../../common/core_web_vitals';
import type { CoreWebVital } from '../../../common/core_web_vitals';
import {
  BROWSER_SDK_LANGUAGE,
  EVENT_EXCEPTION,
  EVENT_NAVIGATION_TIMING,
  EVENT_WEB_VITAL,
  WEB_VITAL_VALUE,
} from '../../../common/otel_data';
import { SOURCE_URL_TEMPLATE_FIELD } from '../../../common/otel_source_fields';
import { pageOfUrl } from '../../../common/page_url';
import type { ScorecardWorstPage } from '../../../common/types/scorecard';
import {
  ASSESSED_CORE_WEB_VITALS,
  MAX_WORST_PAGE_LENGTH,
  MAX_WORST_PAGES,
} from '../../../common/types/scorecard';
import type { ApplicationSearchParams } from '../../routes/application_tab_route';
import type { PercentilesAggregation } from '../helpers/aggregations';
import { getP75, p75Of } from '../helpers/aggregations';
import type { PickerEnvironmentAggregations } from '../otel/environments';
import {
  documentFilters,
  filterOptionsAggs,
  filterRuntimeMappings,
  pageLoadFilters,
  type FilterOptionsAggregations,
} from '../otel/overview_filters';
import {
  inEnvironmentFilter,
  otelSearchDefaults,
  pickerEnvironmentAggs,
  serviceDocuments,
  webVitalNameFilter,
} from '../otel/queries';

/** A page needs this many page loads to be called worst: a page loaded now and then proves nothing. */
export const MIN_WORST_PAGE_LOADS = 10;

/** The routes of the application the search goes through, the most loaded first. */
const MAX_PAGES = 2000;

/** The 75th percentile of one vital among the samples of a page. */
const pageVital = (vital: CoreWebVital) => ({
  filter: {
    bool: {
      filter: [...termQuery(OTEL_EVENT_NAME, EVENT_WEB_VITAL), webVitalNameFilter(vital)],
    },
  },
  aggs: { value: p75Of(WEB_VITAL_VALUE) },
});

/**
 * Compared as the vitals are stored, as floats: a CLS of 0.1 reads back as 0.10000000149011612 and
 * is still good.
 */
const goodLimits = () => ({
  lcp: Math.fround(CORE_WEB_VITAL_THRESHOLDS[CORE_WEB_VITAL.lcp].good),
  inp: Math.fround(CORE_WEB_VITAL_THRESHOLDS[CORE_WEB_VITAL.inp].good),
  cls: Math.fround(CORE_WEB_VITAL_THRESHOLDS[CORE_WEB_VITAL.cls].good),
});

export interface EventPickers {
  environments?: boolean;
  options?: 'all' | 'pageUrl';
}

/**
 * The pages that fail the Core Web Vitals, found by the search itself so that none is missed for
 * being outside the most loaded ones: each route of the application with its page loads and the
 * 75th percentile of each assessed vital, kept when a vital is not good and it has the page loads
 * to say so, the most loaded first. It reads only these, not the usage the Overview shows.
 */
export const worstPagesSearch = ({
  serviceName,
  start,
  end,
  environment,
  filters = {},
  kuery,
  indices,
  pickers = {},
}: ApplicationSearchParams & { pickers?: EventPickers }) => {
  const docFilters = documentFilters(filters);
  return {
    ...otelSearchDefaults(indices.logs),
    ...(docFilters.length > 0 || pickers.options
      ? { runtime_mappings: filterRuntimeMappings() }
      : {}),
    query: {
      bool: {
        filter: [
          { range: { '@timestamp': { gte: start, lt: end, format: 'epoch_millis' } } },
          // Browser SDKs only: the OTel indices also hold backend services.
          ...termQuery(TELEMETRY_SDK_LANGUAGE, BROWSER_SDK_LANGUAGE),
          ...serviceDocuments(serviceName),
          ...(kuery ? [kuery] : []),
          ...termsQuery(OTEL_EVENT_NAME, [
            EVENT_NAVIGATION_TIMING,
            EVENT_WEB_VITAL,
            EVENT_EXCEPTION,
          ]),
        ],
      },
    },
    aggs: {
      ...(pickers.environments ? pickerEnvironmentAggs() : {}),
      ...(pickers.options
        ? filterOptionsAggs(
            filters,
            environment,
            pickers.options === 'pageUrl' ? ['pageUrl'] : undefined
          )
        : {}),
      inEnvironment: {
        filter: inEnvironmentFilter(environment, docFilters),
        aggs: {
          pages: {
            // The route is on every event of a page, so one grouping holds its loads and its vitals.
            terms: {
              field: SOURCE_URL_TEMPLATE_FIELD,
              size: MAX_PAGES,
              order: { loads: 'desc' as const },
            },
            aggs: {
              loads: {
                filter: {
                  bool: {
                    filter: [
                      ...termQuery(OTEL_EVENT_NAME, EVENT_NAVIGATION_TIMING),
                      ...pageLoadFilters(filters),
                    ],
                  },
                },
              },
              lcp: pageVital(CORE_WEB_VITAL.lcp),
              inp: pageVital(CORE_WEB_VITAL.inp),
              cls: pageVital(CORE_WEB_VITAL.cls),
              jsErrors: { filter: { term: { [OTEL_EVENT_NAME]: EVENT_EXCEPTION } } },
              failing: {
                bucket_selector: {
                  buckets_path: {
                    loads: 'loads>_count',
                    lcp: 'lcp>value[75.0]',
                    inp: 'inp>value[75.0]',
                    cls: 'cls>value[75.0]',
                  },
                  // A vital without samples is not known to fail: it counts as good.
                  script: {
                    source:
                      'params.loads >= params.minLoads && ((params.lcp != null && params.lcp > params.limits.lcp) || (params.inp != null && params.inp > params.limits.inp) || (params.cls != null && params.cls > params.limits.cls))',
                    params: { minLoads: MIN_WORST_PAGE_LOADS, limits: goodLimits() },
                  },
                },
              },
              mostLoaded: {
                bucket_sort: {
                  sort: [{ 'loads>_count': { order: 'desc' as const } }],
                  size: MAX_WORST_PAGES,
                },
              },
            },
          },
        },
      },
    },
  };
};

interface VitalBucket {
  value: PercentilesAggregation;
}

interface PageBucket {
  key: string;
  loads: { doc_count: number };
  lcp: VitalBucket;
  inp: VitalBucket;
  cls: VitalBucket;
  jsErrors: { doc_count: number };
}

/** The aggregations of `worstPagesSearch`. */
export interface WorstPagesAggregations extends Partial<FilterOptionsAggregations> {
  inEnvironment?: { pages?: { buckets: PageBucket[] } };
}

export type WorstPagesWithEnvironments = WorstPagesAggregations & PickerEnvironmentAggregations;

/** The worst pages of a `worstPagesSearch` response: each with the vitals that are not good. */
export const toWorstPages = (aggregations?: WorstPagesAggregations): ScorecardWorstPage[] =>
  (aggregations?.inEnvironment?.pages?.buckets ?? [])
    .map(({ key, loads, lcp, inp, cls, jsErrors }) => {
      const p75s = { lcp: getP75(lcp.value), inp: getP75(inp.value), cls: getP75(cls.value) };
      return {
        // A route has no query string; one an app reports in its template is cut, as the page filter does.
        page: pageOfUrl(String(key)),
        pageLoads: loads.doc_count,
        lcpP75Ms: p75s.lcp,
        inpP75Ms: p75s.inp,
        clsP75: p75s.cls,
        // The search keeps the pages with one, which is checked here for the one it names.
        failing: ASSESSED_CORE_WEB_VITALS.filter((vital) => {
          const value = p75s[vital];
          return value !== null && getVitalRating(vital, value) !== 'good';
        }),
        jsErrors: jsErrors.doc_count,
      };
    })
    // A page too long for the schema of the report is not a route, so it has no vitals anyway.
    .filter(
      ({ failing, page }) =>
        failing.length > 0 && page.length > 0 && page.length <= MAX_WORST_PAGE_LENGTH
    )
    .slice(0, MAX_WORST_PAGES);
