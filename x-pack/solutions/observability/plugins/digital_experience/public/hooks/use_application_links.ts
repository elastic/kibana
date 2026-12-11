/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { pick } from 'lodash';
import qs from 'query-string';
import { DIGITAL_EXPERIENCE_FEATURE_ID } from '../../common/feature';
import type { OverviewFilters } from '../../common/overview_filters';
import { encodeOverviewFilters } from '../../common/overview_filters_param';
import { APPLICATION_TYPE } from '../../common/application_source';
import type { ApplicationSource } from '../../common/types/applications';
import { SHARED_FILTER_NAMES } from '../utils/overview_filters_query';
import type { SessionDetailFocus } from '../utils/session_detail_focus';
import type { SessionsListUrlQuery } from '../utils/sessions_list_query';
import { SCORECARD_TIME_RANGE } from '../pages/reports/report_templates';
import { useDigitalExperienceParams } from './use_digital_experience_params';
import { SESSIONS_FILTER_RTS, useSharedFilters } from './use_shared_filters';
import { useDigitalExperienceRouter } from './use_digital_experience_router';
import { useKibanaServices } from './use_kibana_services';
import { useListQuery } from './use_list_query';

/** The Overview's own params in the URL besides its filters: the KQL query and percentile. */
const OVERVIEW_QUERY_KEYS = ['kuery', 'percentile'] as const;

/**
 * What the Sessions list selects of the filters it shares with the Overview (`browser`, `os` and
 * `country`, one value each), as the Overview's filters; none unless the URL is a Sessions one.
 */
const sessionsFiltersOf = (search: string): OverviewFilters => {
  const query = qs.parse(search);
  const filters: OverviewFilters = {};
  for (const name of SHARED_FILTER_NAMES) {
    const value = query[name];
    if (typeof value === 'string' && SESSIONS_FILTER_RTS[name].is(value)) {
      filters[name] = [{ value, exclude: false }];
    }
  }
  return filters;
};

export interface ApplicationLinks {
  overviewHref: string;
  /** The Overview's path in the app's router, for an in-app redirect. */
  overviewPath: string;
  errorsHref: string;
  networkHref: string;
  clickMapHref: string;
  funnelsHref: string;
  journeysHref: string;
  reportsHref: string;
  /**
   * The frustration dashboard, in the selected time range and environment, with the Overview's
   * filters and query, which it doesn't apply but its back link restores.
   */
  frustrationHref: string;
  crashesHref: string;
  scorecardReportHref: string;
  sessionsHref: (sessionsQuery?: SessionsListUrlQuery) => string;
  /** `focus` asks the session's page to bring that part into view. */
  sessionHref: (
    sessionId: string,
    sessionsQuery?: SessionsListUrlQuery,
    focus?: SessionDetailFocus
  ) => string;
}

/**
 * Links to an application's pages. They keep the applications list's query, so its breadcrumb
 * leads back to the same list, and the Overview's filters and KQL query, which the Sessions keep
 * only for the ones it has too (browser, OS and country, with one included value), and the
 * sessions list's state where given. The reports' links keep none of the filters.
 */
export const useApplicationLinks = (
  serviceName: string,
  source: ApplicationSource
): ApplicationLinks => {
  const { application } = useKibanaServices();
  const router = useDigitalExperienceRouter();
  const listQuery = useListQuery();
  const sharedFilters = useSharedFilters();
  const { query: urlQuery } = useDigitalExperienceParams('/');
  // Every page using these links is an application's, so the route has validated these already.
  const {
    query: { osName, release, compare, crashKind },
  } = useDigitalExperienceParams('/{serviceName}');
  const { search } = useLocation();

  return useMemo(() => {
    const toHref = (path: string) =>
      application.getUrlForApp(DIGITAL_EXPERIENCE_FEATURE_ID, { path });
    // The tabs of the Overview's family keep all of its filters and query, so they narrow the
    // errors, and they are still there on the way back.
    // On the Sessions tab there are no Overview filters, but the ones it shares carry back.
    const filters = urlQuery.filters ?? encodeOverviewFilters(sessionsFiltersOf(search));
    const tabQuery = {
      ...listQuery,
      ...pick(urlQuery, OVERVIEW_QUERY_KEYS),
      ...(filters ? { filters } : {}),
      // Compare, so it is still on back on the Overview after another tab.
      compare,
      // The mobile page's filters and crash kind; the list's `applicationType` gives it the mobile
      // page.
      ...(listQuery.applicationType === APPLICATION_TYPE.mobile
        ? { osName: osName || undefined, release: release || undefined, crashKind }
        : {}),
      source,
    };
    const query = { ...listQuery, ...sharedFilters, compare, source };
    // The reports cover the whole application, so the Overview's filters and query don't carry over.
    const reportsQuery = { ...listQuery, compare, source };
    const overviewPath = router.link('/{serviceName}', {
      path: { serviceName },
      query: tabQuery,
    });
    return {
      overviewHref: toHref(overviewPath),
      overviewPath,
      errorsHref: toHref(
        router.link('/{serviceName}/errors', { path: { serviceName }, query: tabQuery })
      ),
      networkHref: toHref(
        router.link('/{serviceName}/network', { path: { serviceName }, query: tabQuery })
      ),
      clickMapHref: toHref(
        router.link('/{serviceName}/click_map', { path: { serviceName }, query: tabQuery })
      ),
      funnelsHref: toHref(
        router.link('/{serviceName}/funnels', { path: { serviceName }, query: tabQuery })
      ),
      journeysHref: toHref(
        router.link('/{serviceName}/journeys', { path: { serviceName }, query: tabQuery })
      ),
      reportsHref: toHref(
        router.link('/{serviceName}/reports', { path: { serviceName }, query: reportsQuery })
      ),
      frustrationHref: toHref(
        router.link('/{serviceName}/frustration', { path: { serviceName }, query: tabQuery })
      ),
      crashesHref: toHref(
        router.link('/{serviceName}/crashes', { path: { serviceName }, query: tabQuery })
      ),
      scorecardReportHref: toHref(
        router.link('/{serviceName}/reports/scorecard', {
          path: { serviceName },
          // A week, not whatever the picker holds, usually the last 15 minutes.
          query: { ...reportsQuery, ...SCORECARD_TIME_RANGE },
        })
      ),
      sessionsHref: (sessionsQuery = {}) =>
        toHref(
          router.link('/{serviceName}/sessions', {
            path: { serviceName },
            query: { ...query, ...sessionsQuery },
          })
        ),
      sessionHref: (sessionId, sessionsQuery = {}, focus) =>
        toHref(
          router.link('/{serviceName}/sessions/{sessionId}', {
            path: { serviceName, sessionId },
            query: { ...query, ...sessionsQuery, ...(focus ? { focus } : {}) },
          })
        ),
    };
  }, [
    application,
    router,
    listQuery,
    sharedFilters,
    urlQuery,
    search,
    serviceName,
    source,
    osName,
    release,
    compare,
    crashKind,
  ]);
};
