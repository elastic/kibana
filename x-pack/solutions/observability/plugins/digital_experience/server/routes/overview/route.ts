/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { getRequestAbortedSignal } from '../get_request_aborted_signal';
import { getIndices } from '../../lib/helpers/get_indices';
import { supportsSessionTrends } from '../../../common/histogram';
import {
  OVERVIEW_FILTER_MAX_LENGTHS,
  OVERVIEW_PERCENTILES,
} from '../../../common/overview_filters';
import { readOverviewFilters } from '../../../common/overview_filters_param';
import { MAX_RELEASE_LENGTH } from '../../../common/filter_lengths';
import type {
  ApplicationEntryPagesResponse,
  ApplicationOverviewKpisResponse,
  ApplicationPageDetailsResponse,
  ApplicationOverviewResponse,
  ApplicationTrendSourceResponse,
} from '../../../common/types/overview';
import type {
  VersionComparisonResponse,
  VersionTrendsResponse,
  VersionsResponse,
} from '../../../common/types/versions';
import { MAX_TREND_VERSIONS } from '../../../common/versions';
import { APM_API_PRIVILEGE, DIGITAL_EXPERIENCE_API_PRIVILEGES } from '../../../common/feature';
import { kueryToQuery } from '../../lib/helpers/kuery';
import {
  getSummariesReachFor,
  getViewAndScoreReaches,
} from '../../lib/helpers/get_summaries_reach_for';
import { getApdexThreshold } from '../../lib/apdex/apdex_thresholds';
import { getHistogramInterval } from '../../lib/helpers/time_series';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  filteredApplicationTabRouteParams,
  toApplicationSearch,
} from '../application_tab_route';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';
import { toReadError } from '../read_error';
import {
  START_AFTER_END_ISSUE,
  filteredTimeRangeShape,
  isStartBeforeEnd,
  serviceNameParam,
  timeZoneShape,
} from '../params';
import { getEntryPages } from './otel/get_entry_pages';
import { getPageDetails } from './otel/get_page_details';
import { getOtelOverview } from './otel/get_otel_overview';
import { getOtelOverviewKpis } from './otel/get_otel_overview_kpis';
import { getVersionComparison, getVersionTrends, getVersions } from './otel/get_versions';
import { getTrendSource } from './otel/get_trend_source';
import { canReadSummaries } from './otel/summary_filters';

export const APPLICATION_OVERVIEW_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/overview';

export const APPLICATION_TREND_SOURCE_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/overview/trend-source';

export const APPLICATION_ENTRY_PAGES_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/overview/entry-pages';

export const APPLICATION_OVERVIEW_KPIS_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/overview/kpis';

export const APPLICATION_PAGE_DETAILS_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/overview/page-details';

export const APPLICATION_VERSIONS_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/overview/versions';

export const APPLICATION_VERSION_COMPARISON_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/overview/versions/comparison';

export const APPLICATION_VERSION_TRENDS_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/overview/versions/trends';

/** The longest `versions` param of the trends: a JSON array of the versions. */
const MAX_TREND_VERSIONS_PARAM_LENGTH = MAX_TREND_VERSIONS * (MAX_RELEASE_LENGTH + 3) + 2;

/** The versions of the trends, as a JSON array in one query param. */
const trendVersionsParam = () =>
  z
    .string()
    .max(MAX_TREND_VERSIONS_PARAM_LENGTH)
    .transform((raw, context) => {
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        context.addIssue({ code: 'custom', message: '`versions` must be a JSON array' });
        return z.NEVER;
      }
    })
    .pipe(z.array(z.string().min(1).max(MAX_RELEASE_LENGTH)).min(1).max(MAX_TREND_VERSIONS));

/** The percentile of the load time, as a string like the rest of the query; 75 when left out. */
const percentileParam = () =>
  z
    .enum(OVERVIEW_PERCENTILES.map(String))
    .transform((raw) => OVERVIEW_PERCENTILES.find((candidate) => String(candidate) === raw))
    .optional();

const overviewRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_OVERVIEW_ENDPOINT,
  options: { access: 'internal' },
  security: {
    authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read, APM_API_PRIVILEGE] },
  },
  params: lazySchema(() =>
    z.object({
      path: z.object({
        serviceName: serviceNameParam(),
      }),
      query: z
        .object({
          ...filteredTimeRangeShape(),
          ...timeZoneShape(),
          percentile: percentileParam(),
        })
        .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
    })
  ),
  handler: async ({
    params,
    context,
    request,
    logger,
    getSessionsServices,
  }): Promise<ApplicationOverviewResponse> => {
    const { serviceName } = params.path;
    const { environment, filters, percentile, kuery, timeZone } = params.query;
    const start = Date.parse(params.query.start);
    const end = Date.parse(params.query.end);

    const [{ elasticsearch, savedObjects }, indices] = await Promise.all([
      context.core,
      getIndices(context.core, logger),
    ]);
    // Read on every request, so a changed T applies to past data at once.
    const [{ summaries, scoredSummaries }, apdexThreshold] = await Promise.all([
      getViewAndScoreReaches({
        indices,
        esClient: elasticsearch.client.asCurrentUser,
        getSessionsServices,
        logger,
      }),
      getApdexThreshold(savedObjects.client, serviceName, logger),
    ]);
    const esClient = elasticsearch.client.asCurrentUser;
    const signal = getRequestAbortedSignal(request.events.aborted$);

    return getOtelOverview({
      esClient,
      apdexThreshold,
      serviceName,
      start,
      end,
      environment,
      filters: readOverviewFilters(filters),
      percentile,
      kuery: kueryToQuery(kuery),
      histogram: { interval: getHistogramInterval(start, end), timeZone },
      signal,
      summaries,
      scoredSummaries,
      indices,
    });
  },
});

const trendSourceRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_TREND_SOURCE_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: filteredApplicationTabRouteParams,
  handler: async ({
    params,
    context,
    request,
    logger,
    getSessionsServices,
  }): Promise<ApplicationTrendSourceResponse> => {
    const search = await toApplicationSearch({ params, context, request, logger });
    const { start, end, filters, kuery, indices } = search;
    if (
      !supportsSessionTrends(getHistogramInterval(start, end)) ||
      !canReadSummaries(filters ?? {}, kuery)
    ) {
      return { summariesQuery: null };
    }
    const summaries = await getSummariesReachFor({ indices, getSessionsServices, logger });
    return getTrendSource(search, summaries);
  },
});

/** The Overview's KPI row, against the period of equal length before the time range. */
const overviewKpisRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_OVERVIEW_KPIS_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(() =>
    z.object({
      path: z.object({ serviceName: serviceNameParam() }),
      query: z
        .object({ ...filteredTimeRangeShape(), percentile: percentileParam() })
        .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
    })
  ),
  handler: async ({
    params,
    context,
    request,
    logger,
    getSessionsServices,
  }): Promise<ApplicationOverviewKpisResponse> => {
    const search = await toApplicationSearch({ params, context, request, logger });
    const { elasticsearch, savedObjects } = await context.core;
    // Read on every request, so a changed T applies to past data at once.
    const [{ summaries, scoredSummaries }, apdexThreshold] = await Promise.all([
      getViewAndScoreReaches({
        indices: search.indices,
        esClient: elasticsearch.client.asCurrentUser,
        getSessionsServices,
        logger,
      }),
      getApdexThreshold(savedObjects.client, params.path.serviceName, logger),
    ]);
    return getOtelOverviewKpis({
      ...search,
      apdexThreshold,
      percentile: params.query.percentile,
      kueryText: params.query.kuery,
      summaries,
      scoredSummaries,
    });
  },
});

/**
 * The pages sessions started on, from the session summaries: read with the sessions' privilege, as
 * the Sessions tab does, and not APM's, which the events behind the rest of the Overview need.
 */
const entryPagesRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_ENTRY_PAGES_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: { authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] } },
  params: filteredApplicationTabRouteParams,
  handler: async ({ params, context, logger, request }): Promise<ApplicationEntryPagesResponse> => {
    const { elasticsearch } = await context.core;
    const { start, end, environment, filters } = params.query;
    const indices = await getIndices(context.core, logger);
    try {
      return await getEntryPages(
        elasticsearch.client.asCurrentUser,
        {
          serviceName: params.path.serviceName,
          start: Date.parse(start),
          end: Date.parse(end),
          environment,
          filters: readOverviewFilters(filters),
          indices,
        },
        getRequestAbortedSignal(request.events.aborted$)
      );
    } catch (error) {
      throw toReadError(error, logger, 'the entry pages');
    }
  },
});

/**
 * One page of Top pages, for its flyout: its web vitals with their ratings, from the events (APM's
 * privilege), and its sessions, from the session summaries, in the Overview's range and filters.
 */
const pageDetailsRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_PAGE_DETAILS_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(() =>
    z.object({
      path: z.object({ serviceName: serviceNameParam() }),
      query: z
        .object({
          ...filteredTimeRangeShape(),
          // The page as Top pages names it: its route, or its URL without the query string
          page: z.string().min(1).max(OVERVIEW_FILTER_MAX_LENGTHS.pageUrl),
        })
        .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
    })
  ),
  handler: async ({
    params,
    context,
    request,
    logger,
    getSessionsServices,
  }): Promise<ApplicationPageDetailsResponse> => {
    const search = await toApplicationSearch({ params, context, request, logger });
    const summaries = await getSummariesReachFor({
      indices: search.indices,
      getSessionsServices,
      logger,
    });
    try {
      return await getPageDetails({ ...search, page: params.query.page, summaries });
    } catch (error) {
      throw toReadError(error, logger, 'the page details');
    }
  },
});

/** The busiest and the newest versions of the application, with their metrics. */
const versionsRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_VERSIONS_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(() =>
    z.object({
      path: z.object({ serviceName: serviceNameParam() }),
      query: z
        .object({
          ...filteredTimeRangeShape(),
          // For the versions page's environment picker, which the Overview has no use for
          includeEnvironments: z.union([z.boolean(), z.stringbool()]).optional(),
        })
        .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
    })
  ),
  handler: async ({ params, context, request, logger }): Promise<VersionsResponse> => {
    const search = await toApplicationSearch({ params, context, request, logger });
    try {
      return await getVersions(search, { includeEnvironments: params.query.includeEnvironments });
    } catch (error) {
      throw toReadError(error, logger, 'the versions');
    }
  },
});

/** One version against the one before it and all before it, and its new JS error groups. */
const versionComparisonRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_VERSION_COMPARISON_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(() =>
    z.object({
      path: z.object({ serviceName: serviceNameParam() }),
      query: z
        .object({
          ...filteredTimeRangeShape(),
          version: z.string().min(1).max(MAX_RELEASE_LENGTH),
        })
        .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
    })
  ),
  handler: async ({ params, context, request, logger }): Promise<VersionComparisonResponse> => {
    const search = await toApplicationSearch({ params, context, request, logger });
    try {
      return await getVersionComparison(search, params.query.version);
    } catch (error) {
      throw toReadError(error, logger, 'the version comparison');
    }
  },
});

/** LCP and JS errors per page load of some versions over the time range, for the comparison's charts. */
const versionTrendsRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_VERSION_TRENDS_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(() =>
    z.object({
      path: z.object({ serviceName: serviceNameParam() }),
      query: z
        .object({
          ...filteredTimeRangeShape(),
          ...timeZoneShape(),
          versions: trendVersionsParam(),
        })
        .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
    })
  ),
  handler: async ({ params, context, request, logger }): Promise<VersionTrendsResponse> => {
    const search = await toApplicationSearch({ params, context, request, logger });
    try {
      return await getVersionTrends(search, params.query.versions, params.query.timeZone);
    } catch (error) {
      throw toReadError(error, logger, 'the version trends');
    }
  },
});

/** The Overview's routes, keyed by their endpoints; `plugin.ts` registers them. */
export const overviewRouteRepository = {
  ...overviewRoute,
  ...trendSourceRoute,
  ...overviewKpisRoute,
  ...entryPagesRoute,
  ...pageDetailsRoute,
  ...versionsRoute,
  ...versionComparisonRoute,
  ...versionTrendsRoute,
};
