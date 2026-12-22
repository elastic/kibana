/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { notFound } from '@hapi/boom';
import { i18n } from '@kbn/i18n';
import { lazySchema, z } from '@kbn/zod/v4';
import { EXPERIENCE_RATINGS } from '../../../../common/experience_rating';
import {
  REMOTE_CLUSTER_NAME_MAX_LENGTH,
  REMOTE_CLUSTER_NAME_PATTERN,
  indicesOfSession,
  searchesCluster,
} from '../../../../common/indices';
import {
  MOBILE_SESSION_SORT_FIELDS,
  type MobileSessionDetailResponse,
  type MobileSessionListResponse,
  type MobileSessionsHistogramResponse,
} from '../../../../common/mobile/sessions';
import { OTEL_LOGS_INDEX, OTEL_TRACES_INDEX } from '../../../../common/otel_data';
import {
  MOBILE_SESSIONS_READ_PATTERN,
  SESSIONS_LIST_DEFAULT_PER_PAGE,
  SESSIONS_LIST_MAX_DURATION_MS,
  SESSIONS_LIST_MAX_PAGE,
  SESSIONS_LIST_MAX_PER_PAGE,
  SESSIONS_MAX_ID_LENGTH,
} from '../../../../common/sessions';
import { createDigitalExperienceTracedEsClient } from '../../../lib/create_digital_experience_traced_es_client';
import { getIndices } from '../../../lib/helpers/get_indices';
import { getBackendTraceIndices } from '../../../lib/otel/backend_spans';
import { getMobileComparisonFrom } from '../../../services/sessions/summaries_reach';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  toApplicationSearch,
} from '../../application_tab_route';
import { createDigitalExperienceServerRoute } from '../../create_digital_experience_server_route';
import { START_AFTER_END_ISSUE, isStartBeforeEnd, serviceNameParam } from '../../params';
import { toReadError } from '../../read_error';
import { mobileFiltersShape, toMobilePanelFilters } from '../mobile_params';
import { isMobilePartialRead } from '../partial_read';
import { getMobileSession } from './get_mobile_session';
import { getMobileSessionsHistogram, listMobileSessions } from './list_mobile_sessions';

export const MOBILE_SESSIONS_LIST_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/sessions';

export const MOBILE_SESSIONS_HISTOGRAM_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/sessions_histogram';

export const MOBILE_SESSION_DETAIL_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/sessions/{sessionId}';

const durationMs = () =>
  z.coerce.number().int().min(0).max(SESSIONS_LIST_MAX_DURATION_MS).optional();

const mobileSessionsFilterShape = () => ({
  ...mobileFiltersShape(),
  experience: z.enum(EXPERIENCE_RATINGS).optional(),
  withCrashes: z.stringbool().optional(),
  withFreezes: z.stringbool().optional(),
  withErrors: z.stringbool().optional(),
  withFailedRequests: z.stringbool().optional(),
  includeBackground: z.stringbool().optional(),
  minDurationMs: durationMs(),
  maxDurationMs: durationMs(),
});

const isValidDurationRange = ({
  minDurationMs,
  maxDurationMs,
}: {
  minDurationMs?: number;
  maxDurationMs?: number;
}) => minDurationMs === undefined || maxDurationMs === undefined || minDurationMs < maxDurationMs;

const INVALID_DURATION_RANGE_ISSUE = {
  message: '`minDurationMs` must be below `maxDurationMs`',
  path: ['maxDurationMs'],
};

const mobileSessionsListParams = () =>
  z.object({
    path: z.object({ serviceName: serviceNameParam() }),
    query: z
      .object({
        ...mobileSessionsFilterShape(),
        sortField: z.enum(MOBILE_SESSION_SORT_FIELDS).default('start_time'),
        sortDirection: z.enum(['asc', 'desc']).default('desc'),
        page: z.coerce.number().int().min(0).max(SESSIONS_LIST_MAX_PAGE).default(0),
        perPage: z.coerce
          .number()
          .int()
          .min(1)
          .max(SESSIONS_LIST_MAX_PER_PAGE)
          .default(SESSIONS_LIST_DEFAULT_PER_PAGE),
      })
      .refine(isStartBeforeEnd, START_AFTER_END_ISSUE)
      .refine(isValidDurationRange, INVALID_DURATION_RANGE_ISSUE),
  });

const mobileSessionsHistogramParams = () =>
  z.object({
    path: z.object({ serviceName: serviceNameParam() }),
    query: z
      .object(mobileSessionsFilterShape())
      .refine(isStartBeforeEnd, START_AFTER_END_ISSUE)
      .refine(isValidDurationRange, INVALID_DURATION_RANGE_ISSUE),
  });

const mobileSessionDetailParams = () =>
  z.object({
    path: z.object({
      serviceName: serviceNameParam(),
      sessionId: z.string().min(1).max(SESSIONS_MAX_ID_LENGTH),
    }),
    query: z
      .object({
        cluster: z
          .string()
          .min(1)
          .max(REMOTE_CLUSTER_NAME_MAX_LENGTH)
          .regex(REMOTE_CLUSTER_NAME_PATTERN)
          .optional(),
      })
      .optional(),
  });

const mobileSessionNotFoundMessage = (sessionId: string) =>
  i18n.translate('xpack.digitalExperience.mobileSessions.api.sessionNotFound', {
    defaultMessage: 'Session [{sessionId}] not found',
    values: { sessionId },
  });

const mobileSessionsListRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_SESSIONS_LIST_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(mobileSessionsListParams),
  handler: async ({
    params,
    context,
    request,
    logger,
    getSessionsServices,
  }): Promise<MobileSessionListResponse> => {
    const {
      filters,
      experience,
      withCrashes,
      withFreezes,
      withErrors,
      withFailedRequests,
      includeBackground,
      minDurationMs,
      maxDurationMs,
      sortField,
      sortDirection,
      page,
      perPage,
    } = params.query;
    const [
      { elasticsearch },
      { esClient, indices, serviceName, start, end, environment, kuery },
      { taskManager },
    ] = await Promise.all([
      context.core,
      toApplicationSearch({ params, context, request, logger }),
      getSessionsServices(),
    ]);
    const panelFilters = toMobilePanelFilters(serviceName, filters, kuery);
    const [summariesFrom, isPartial] = await Promise.all([
      getMobileComparisonFrom(taskManager, logger, end, indices),
      isMobilePartialRead({
        context,
        request,
        logger,
        indices: [MOBILE_SESSIONS_READ_PATTERN],
      }),
    ]);

    try {
      return await listMobileSessions(elasticsearch.client.asCurrentUser, esClient, {
        serviceName,
        start,
        end,
        environment,
        filters: panelFilters.filters,
        kuery: panelFilters.kuery,
        issueFilters: {
          experience,
          withCrashes,
          withFreezes,
          withErrors,
          withFailedRequests,
          includeBackground,
          minDurationMs,
          maxDurationMs,
        },
        sortField,
        sortDirection,
        page,
        perPage,
        indices,
        summariesFrom,
        isPartial,
      });
    } catch (error) {
      throw toReadError(error, logger, `the mobile sessions of [${serviceName}]`);
    }
  },
});

const mobileSessionsHistogramRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_SESSIONS_HISTOGRAM_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(mobileSessionsHistogramParams),
  handler: async ({
    params,
    context,
    request,
    logger,
  }): Promise<MobileSessionsHistogramResponse> => {
    const {
      filters,
      experience,
      withCrashes,
      withFreezes,
      withErrors,
      withFailedRequests,
      includeBackground,
      minDurationMs,
      maxDurationMs,
    } = params.query;
    const [{ elasticsearch }, { indices, serviceName, start, end, environment, kuery }] =
      await Promise.all([context.core, toApplicationSearch({ params, context, request, logger })]);
    const panelFilters = toMobilePanelFilters(serviceName, filters, kuery);

    try {
      return await getMobileSessionsHistogram(elasticsearch.client.asCurrentUser, {
        serviceName,
        start,
        end,
        environment,
        filters: panelFilters.filters,
        kuery: panelFilters.kuery,
        issueFilters: {
          experience,
          withCrashes,
          withFreezes,
          withErrors,
          withFailedRequests,
          includeBackground,
          minDurationMs,
          maxDurationMs,
        },
        indices,
      });
    } catch (error) {
      throw toReadError(error, logger, `the mobile sessions histogram of [${serviceName}]`);
    }
  },
});

const mobileSessionDetailRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_SESSION_DETAIL_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(mobileSessionDetailParams),
  handler: async ({
    params,
    context,
    request,
    logger,
    plugins,
  }): Promise<MobileSessionDetailResponse> => {
    const { serviceName, sessionId } = params.path;
    const cluster = params.query?.cluster;
    const { elasticsearch, savedObjects } = await context.core;
    const indices = await getIndices(context.core, logger);

    if (cluster && !searchesCluster(indices, cluster)) {
      throw notFound(mobileSessionNotFoundMessage(sessionId));
    }

    const targetIndices = indicesOfSession(indices, cluster);
    const esClient = createDigitalExperienceTracedEsClient({
      client: elasticsearch.client.asCurrentUser,
      logger,
    });
    const isPartial = await isMobilePartialRead({
      context,
      request,
      logger,
      indices: [MOBILE_SESSIONS_READ_PATTERN, OTEL_TRACES_INDEX, OTEL_LOGS_INDEX],
    });

    let result: MobileSessionDetailResponse | null;
    try {
      result = await getMobileSession({
        client: elasticsearch.client.asCurrentUser,
        esClient,
        serviceName,
        sessionId,
        indices: targetIndices,
        getBackendIndices: () => getBackendTraceIndices(plugins.apmDataAccess, savedObjects.client),
        logger,
        isPartial,
      });
    } catch (error) {
      throw toReadError(error, logger, `mobile session [${sessionId}]`);
    }

    if (!result) {
      throw notFound(mobileSessionNotFoundMessage(sessionId));
    }
    return result;
  },
});

export const mobileSessionsRouteRepository = {
  ...mobileSessionsListRoute,
  ...mobileSessionsHistogramRoute,
  ...mobileSessionDetailRoute,
};
