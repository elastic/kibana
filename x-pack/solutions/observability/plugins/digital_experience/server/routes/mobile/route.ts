/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { lazySchema, type z } from '@kbn/zod/v4';
import { toSources } from '../../../common/indices';
import { OTEL_LOGS_INDEX, OTEL_TRACES_INDEX } from '../../../common/otel_data';
import { MOBILE_SESSIONS_READ_PATTERN } from '../../../common/sessions';
import type { MobileFilterOptionsResponse, MobileKpisResponse } from '../../../common/types/mobile';
import type {
  MobileHostCoverageResponse,
  MobileNetworkResponse,
  MobileRequestEnvironmentsResponse,
  MobileRequestFilterOptionsResponse,
} from '../../../common/types/network';
import { getBackendTraceIndices } from '../../lib/otel/backend_spans';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  toApplicationSearch,
} from '../application_tab_route';
import {
  createDigitalExperienceServerRoute,
  type DigitalExperienceRouteHandlerResources,
} from '../create_digital_experience_server_route';
import { getMobileAppStarts } from './get_mobile_app_starts';
import { getMobileCrashRate } from './get_mobile_crash_rate';
import { getMobileSessionFilterOptions } from './get_mobile_filter_options';
import { getMobileFreezeRates } from './get_mobile_freeze_rates';
import { getMobileFreezes } from './get_mobile_freezes';
import { getMobileKpis } from './get_mobile_kpis';
import { getMobileHostCoverage } from './get_mobile_host_coverage';
import { getMobileNetwork } from './get_mobile_network';
import { getMobileRequestEnvironments } from './get_mobile_request_environments';
import { getMobileRequestFilterOptions } from './get_mobile_request_filter_options';
import { getMobileReleases } from './get_mobile_releases';
import { getMobileRendering } from './get_mobile_rendering';
import { getMobileViews } from './get_mobile_views';
import {
  mobileFiltersParams,
  mobileSeriesParams,
  mobileTimeRangeParams,
  toMobilePanelFilters,
  type MobileSeriesSearch,
} from './mobile_params';
import { isMobilePartialRead } from './partial_read';
import { getMobileSummariesCoverage } from '../../services/sessions/summaries_reach';

export const MOBILE_KPIS_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/kpis';

export const MOBILE_FILTER_OPTIONS_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/filter_options';

export const MOBILE_RELEASES_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/releases';

export const MOBILE_CRASH_RATE_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/crash_rate';

export const MOBILE_APP_STARTS_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/app_starts';

export const MOBILE_FREEZES_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/freezes';

export const MOBILE_FREEZE_RATES_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/freeze_rates';

export const MOBILE_NETWORK_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/network';

export const MOBILE_NETWORK_COVERAGE_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/network/coverage';

export const MOBILE_NETWORK_FILTER_OPTIONS_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/network/filter_options';

export const MOBILE_NETWORK_ENVIRONMENTS_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/network/environments';
export const MOBILE_VIEWS_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/views';

export const MOBILE_RENDERING_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/rendering';

type MobileSeriesHandlerResources = DigitalExperienceRouteHandlerResources & {
  params: z.infer<ReturnType<typeof mobileSeriesParams>>;
};

const mobileSeriesRoute = <TResponse>(
  fetchSeries: (params: MobileSeriesSearch & { logger: Logger }) => Promise<TResponse>
) => ({
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(mobileSeriesParams),
  handler: async ({
    params,
    context,
    request,
    logger,
  }: MobileSeriesHandlerResources): Promise<TResponse> => {
    const { filters, timeZone } = params.query;
    const { esClient, indices, serviceName, start, end, environment, kuery } =
      await toApplicationSearch({ params, context, request, logger });
    return fetchSeries({
      esClient,
      indices,
      filters: toMobilePanelFilters(serviceName, filters, kuery),
      start,
      end,
      environment,
      timeZone,
      logger,
    });
  },
});

/**
 * A `mobileSeriesRoute` on the raw OTel `indices`, not the summaries, whose response tells whether
 * the user can read only some of them.
 */
const mobileRawEventsRoute = <TResponse extends object>(
  fetchSeries: (params: MobileSeriesSearch & { logger: Logger }) => Promise<TResponse>,
  indices: string[]
) => {
  const route = mobileSeriesRoute(fetchSeries);
  return {
    ...route,
    handler: async (
      resources: MobileSeriesHandlerResources
    ): Promise<TResponse & { isPartial: boolean }> => {
      const { context, request, logger } = resources;
      const [series, isPartial] = await Promise.all([
        route.handler(resources),
        // The check covers this cluster's patterns only: the internal user can't resolve remote ones.
        isMobilePartialRead({ context, request, logger, indices }),
      ]);
      return { ...series, isPartial };
    },
  };
};

const releasesRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_RELEASES_ENDPOINT,
  ...mobileSeriesRoute(getMobileReleases),
});

const crashRateRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_CRASH_RATE_ENDPOINT,
  ...mobileSeriesRoute(getMobileCrashRate),
});

const appStartsRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_APP_STARTS_ENDPOINT,
  ...mobileSeriesRoute(getMobileAppStarts),
});

const freezesRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_FREEZES_ENDPOINT,
  ...mobileSeriesRoute(getMobileFreezes),
});

const freezeRatesRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_FREEZE_RATES_ENDPOINT,
  ...mobileSeriesRoute(getMobileFreezeRates),
});

/** The KPI row of the mobile application page. */
const kpisRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_KPIS_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(mobileFiltersParams),
  handler: async ({
    params,
    context,
    request,
    logger,
    getSessionsServices,
  }): Promise<MobileKpisResponse> => {
    const [{ esClient, indices, serviceName, start, end, environment, kuery }, { taskManager }] =
      await Promise.all([
        toApplicationSearch({ params, context, request, logger }),
        getSessionsServices(),
      ]);
    const { comparisonFrom, scoredFrom } = await getMobileSummariesCoverage(
      taskManager,
      logger,
      end,
      indices
    );
    const [kpis, isPartial] = await Promise.all([
      getMobileKpis({
        esClient,
        indices,
        filters: toMobilePanelFilters(serviceName, params.query.filters, kuery),
        start,
        end,
        environment,
        summariesFrom: comparisonFrom,
        scoredFrom,
      }),
      isMobilePartialRead({
        context,
        request,
        logger,
        // The check covers this cluster's patterns only: the internal user can't resolve remote ones.
        indices: [MOBILE_SESSIONS_READ_PATTERN],
      }),
    ]);
    return { ...kpis, isPartial };
  },
});

/** The options of the mobile application page's filters, with their sessions. */
const filterOptionsRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_FILTER_OPTIONS_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(mobileFiltersParams),
  handler: async ({ params, context, request, logger }): Promise<MobileFilterOptionsResponse> => {
    const { esClient, indices, serviceName, start, end, environment, kuery } =
      await toApplicationSearch({ params, context, request, logger });
    const options = await getMobileSessionFilterOptions({
      esClient,
      indices,
      filters: toMobilePanelFilters(serviceName, params.query.filters, kuery),
      start,
      end,
      environment,
    });
    return { options };
  },
});

/**
 * The Network tab of the mobile application page: its endpoints and connections, read from the
 * request spans with the page's filters and the tab's own KQL query on the span fields.
 */
const networkRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_NETWORK_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(mobileSeriesParams),
  handler: async ({
    params,
    context,
    request,
    logger,
    plugins,
  }): Promise<MobileNetworkResponse> => {
    const { esClient, indices, serviceName, start, end, environment } = await toApplicationSearch({
      params,
      context,
      request,
      logger,
    });
    const [network, isPartial] = await Promise.all([
      getMobileNetwork({
        esClient,
        logger,
        indices: toSources(indices.traces),
        filters: toMobilePanelFilters(serviceName, params.query.filters),
        // Run as ES|QL `KQL()` in the user's time zone, as Lens runs the trends'; the route has
        // already validated it.
        kuery: params.query.kuery,
        timeZone: params.query.timeZone,
        start,
        end,
        environment,
        getBackendIndices: async () => {
          const { savedObjects } = await context.core;
          return getBackendTraceIndices(plugins.apmDataAccess, savedObjects.client);
        },
      }),
      isMobilePartialRead({
        context,
        request,
        logger,
        // The check covers this cluster's patterns only: the internal user can't resolve remote ones.
        indices: [OTEL_TRACES_INDEX],
      }),
    ]);
    return { ...network, isPartial };
  },
});

/**
 * The Network tab's traces by request host and how many have backend spans, over the same requests
 * as its endpoints: read apart, so that a slow count leaves the tables available.
 */
const networkCoverageRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_NETWORK_COVERAGE_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(mobileSeriesParams),
  handler: async ({
    params,
    context,
    request,
    logger,
    plugins,
  }): Promise<MobileHostCoverageResponse> => {
    const { esClient, indices, serviceName, start, end, environment } = await toApplicationSearch({
      params,
      context,
      request,
      logger,
    });
    return getMobileHostCoverage({
      esClient,
      logger,
      indices: toSources(indices.traces),
      filters: toMobilePanelFilters(serviceName, params.query.filters),
      kuery: params.query.kuery,
      timeZone: params.query.timeZone,
      start,
      end,
      environment,
      getBackendIndices: async () => {
        const { savedObjects } = await context.core;
        return getBackendTraceIndices(plugins.apmDataAccess, savedObjects.client);
      },
    });
  },
});

/**
 * The options of the page's filters on the Network tab, from the request spans it counts, with its
 * KQL query on the span fields.
 */
const networkFilterOptionsRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_NETWORK_FILTER_OPTIONS_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(mobileSeriesParams),
  handler: async ({
    params,
    context,
    request,
    logger,
  }): Promise<MobileRequestFilterOptionsResponse> => {
    const { esClient, indices, serviceName, start, end, environment } = await toApplicationSearch({
      params,
      context,
      request,
      logger,
    });
    return getMobileRequestFilterOptions({
      esClient,
      indices: toSources(indices.traces),
      filters: toMobilePanelFilters(serviceName, params.query.filters),
      // Run as ES|QL `KQL()` in the user's time zone, as Lens runs the trends'; the route has
      // already validated it.
      kuery: params.query.kuery,
      timeZone: params.query.timeZone,
      start,
      end,
      environment,
    });
  },
});

/**
 * The environments of the Network tab's picker, over the time range alone, so a filter or KQL change
 * doesn't read them again.
 */
const networkEnvironmentsRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_NETWORK_ENVIRONMENTS_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(mobileTimeRangeParams),
  handler: async ({
    params,
    context,
    request,
    logger,
  }): Promise<MobileRequestEnvironmentsResponse> => {
    const { esClient, indices, serviceName, start, end } = await toApplicationSearch({
      params,
      context,
      request,
      logger,
    });
    return getMobileRequestEnvironments({
      esClient,
      indices: toSources(indices.traces),
      serviceName,
      start,
      end,
    });
  },
});

/** The tables of the Views section, read from the raw events on the screens. */
const viewsRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_VIEWS_ENDPOINT,
  ...mobileRawEventsRoute(getMobileViews, [OTEL_LOGS_INDEX, OTEL_TRACES_INDEX]),
});

/** The rendering quality of screen visits over time, read from the rendering events. */
const renderingRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_RENDERING_ENDPOINT,
  ...mobileRawEventsRoute(getMobileRendering, [OTEL_LOGS_INDEX]),
});

export const mobileRouteRepository = {
  ...networkRoute,
  ...networkCoverageRoute,
  ...networkFilterOptionsRoute,
  ...networkEnvironmentsRoute,
  ...kpisRoute,
  ...filterOptionsRoute,
  ...releasesRoute,
  ...crashRateRoute,
  ...appStartsRoute,
  ...freezesRoute,
  ...freezeRatesRoute,
  ...viewsRoute,
  ...renderingRoute,
};
