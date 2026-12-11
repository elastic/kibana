/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { lazySchema, type z } from '@kbn/zod/v4';
import { MOBILE_SESSIONS_READ_PATTERN } from '../../../common/sessions';
import type { MobileFilterOptionsResponse, MobileKpisResponse } from '../../../common/types/mobile';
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
import { getMobileReleases } from './get_mobile_releases';
import {
  mobileFiltersParams,
  mobileSeriesParams,
  toMobilePanelFilters,
  type MobileSeriesSearch,
} from './mobile_params';
import { isMobilePartialRead } from './partial_read';
import { getMobileComparisonFrom } from '../../services/sessions/summaries_reach';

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
    const { esClient, indices, serviceName, start, end, environment } = await toApplicationSearch({
      params,
      context,
      request,
      logger,
    });
    return fetchSeries({
      esClient,
      indices,
      filters: toMobilePanelFilters(serviceName, filters),
      start,
      end,
      environment,
      timeZone,
      logger,
    });
  },
});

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
    const [{ esClient, indices, serviceName, start, end, environment }, { taskManager }] =
      await Promise.all([
        toApplicationSearch({ params, context, request, logger }),
        getSessionsServices(),
      ]);
    const summariesFrom = await getMobileComparisonFrom(taskManager, logger, end, indices);
    const [kpis, isPartial] = await Promise.all([
      getMobileKpis({
        esClient,
        indices,
        filters: toMobilePanelFilters(serviceName, params.query.filters),
        start,
        end,
        environment,
        summariesFrom,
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
    const { esClient, indices, serviceName, start, end, environment } = await toApplicationSearch({
      params,
      context,
      request,
      logger,
    });
    const options = await getMobileSessionFilterOptions({
      esClient,
      indices,
      filters: toMobilePanelFilters(serviceName, params.query.filters),
      start,
      end,
      environment,
    });
    return { options };
  },
});

export const mobileRouteRepository = {
  ...kpisRoute,
  ...filterOptionsRoute,
  ...releasesRoute,
  ...crashRateRoute,
  ...appStartsRoute,
  ...freezesRoute,
  ...freezeRatesRoute,
};
