/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema } from '@kbn/zod/v4';
import { OTEL_LOGS_INDEX, OTEL_TRACES_INDEX } from '../../../../common/otel_data';
import {
  MOBILE_CRASH_GROUPS_READ_PATTERN,
  MOBILE_SESSIONS_READ_PATTERN,
} from '../../../../common/sessions';
import type {
  MobileCrashGroupDetailResponse,
  MobileCrashGroupsResponse,
} from '../../../../common/types/mobile';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  toApplicationSearch,
} from '../../application_tab_route';
import { createDigitalExperienceServerRoute } from '../../create_digital_experience_server_route';
import { mobileCrashGroupParams, mobileCrashGroupsParams } from '../mobile_params';
import { isMobilePartialRead } from '../partial_read';
import { getMobileComparisonFrom } from '../../../services/sessions/summaries_reach';
import { getCrashGroup } from './get_crash_group';
import { getCrashFilterOptions, getCrashGroups, getCrashReleases } from './get_crash_groups';

export const MOBILE_CRASH_GROUPS_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/crash_groups';
export const MOBILE_CRASH_GROUP_ENDPOINT =
  'GET /internal/digital_experience/mobile_applications/{serviceName}/crash_groups/{fingerprint}';

const listRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_CRASH_GROUPS_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(mobileCrashGroupsParams),
  handler: async ({
    params,
    context,
    request,
    logger,
    getSessionsServices,
  }): Promise<MobileCrashGroupsResponse> => {
    const { osName, release, kind } = params.query;
    const [{ esClient, indices, serviceName, start, end, environment }, { taskManager }] =
      await Promise.all([
        toApplicationSearch({ params, context, request, logger }),
        getSessionsServices(),
      ]);
    // A lagging or rebuilding task may not have the newest release's sessions yet.
    const summariesFrom = await getMobileComparisonFrom(taskManager, logger, end, indices);
    const search = {
      esClient,
      indices,
      filters: { serviceName, osName, release },
      start,
      end,
      environment,
      kind,
    };
    const isPartialRead = (patterns: string[]) =>
      isMobilePartialRead({ context, request, logger, indices: patterns });
    const [crashGroups, releases, { osNames, environments }, isSummariesPartial, isLogsPartial] =
      await Promise.all([
        getCrashGroups({ ...search, summariesFrom }),
        getCrashReleases(search),
        getCrashFilterOptions(search),
        // The check covers this cluster's patterns only: the internal user can't resolve remote ones.
        isPartialRead([MOBILE_SESSIONS_READ_PATTERN, MOBILE_CRASH_GROUPS_READ_PATTERN]),
        // The groups' messages and frames are read from the logs.
        isPartialRead([OTEL_LOGS_INDEX]),
      ]);
    // An unreadable summaries index could hide an older release's crashes of a group, so none is new.
    return {
      crashGroups: isSummariesPartial
        ? crashGroups.map((group) => ({ ...group, newInRelease: null }))
        : crashGroups,
      releases,
      osNames,
      environments,
      isPartial: isSummariesPartial || isLogsPartial,
    };
  },
});

const detailRoute = createDigitalExperienceServerRoute({
  endpoint: MOBILE_CRASH_GROUP_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(mobileCrashGroupParams),
  handler: async ({
    params,
    context,
    request,
    logger,
  }): Promise<MobileCrashGroupDetailResponse> => {
    const { osName, release, kind } = params.query;
    const { esClient, indices, serviceName, start, end, environment } = await toApplicationSearch({
      params,
      context,
      request,
      logger,
    });
    const [detail, isPartial] = await Promise.all([
      getCrashGroup({
        esClient,
        indices,
        filters: { serviceName, osName, release },
        fingerprint: params.path.fingerprint,
        start,
        end,
        environment,
        kind,
      }),
      isMobilePartialRead({
        context,
        request,
        logger,
        indices: [MOBILE_CRASH_GROUPS_READ_PATTERN, OTEL_LOGS_INDEX, OTEL_TRACES_INDEX],
      }),
    ]);
    return { ...detail, isPartial };
  },
});

/**
 * The Crashes tab of the mobile application page: its groups of crashes or freezes, read from the
 * session and crash group summaries, and a group's detail, which reads the logs and the traces: the
 * latest crash is a log record, and the session before it also comes from spans.
 */
export const mobileCrashesRouteRepository = { ...listRoute, ...detailRoute };
