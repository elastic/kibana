/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { omit, pick } from 'lodash';
import qs from 'query-string';
import { DIGITAL_EXPERIENCE_FEATURE_ID } from '../../common/feature';
import { PAGE_FILTER_NAMES, type OverviewFilters } from '../../common/overview_filters';
import { encodeOverviewFilters, readOverviewFilters } from '../../common/overview_filters_param';
import { decodeSessionFacets } from '../../common/session_facets';
import { APPLICATION_TYPE } from '../../common/application_source';
import { MOBILE_FILTERS_URL_PARAM } from '../../common/mobile/mobile_filters';
import type { ApplicationSource } from '../../common/types/applications';
import { OVERVIEW_ONLY_FILTER_NAMES, SHARED_FILTER_NAMES } from '../utils/overview_filters_query';
import type { SessionDetailFocus } from '../utils/session_detail_focus';
import { sessionsListQueryRt, type SessionsListUrlQuery } from '../utils/sessions_list_query';
import { SCORECARD_TIME_RANGE } from '../pages/reports/report_templates';
import { useDigitalExperienceParams } from './use_digital_experience_params';
import { useSharedFilters } from './use_shared_filters';
import { useDigitalExperienceRouter } from './use_digital_experience_router';
import { useKibanaServices } from './use_kibana_services';
import { useListQuery } from './use_list_query';

/** The Overview's own params in the URL besides its filters: the KQL query and percentile. */
const OVERVIEW_QUERY_KEYS = ['kuery', 'percentile'] as const;

const sessionsFiltersOf = (search: string): OverviewFilters => {
  const query = pick(qs.parse(search), [...SHARED_FILTER_NAMES, 'facets']);
  return sessionsListQueryRt.is(query) ? pick(decodeSessionFacets(query), SHARED_FILTER_NAMES) : {};
};

export interface ApplicationLinks {
  overviewHref: string;
  /** The Overview's path in the app's router, for an in-app redirect. */
  overviewPath: string;
  errorsHref: string;
  networkHref: string;
  /** The Journeys tab, with the Overview's filters and query, which narrow its sessions. */
  journeysHref: string;
  reportsHref: string;
  /**
   * The frustration dashboard, in the selected time range and environment, with the Overview's
   * filters and query, which it doesn't apply but its back link restores.
   */
  frustrationHref: string;
  /** The versions dashboard, in the selected time range and environment. */
  versionsHref: string;
  /**
   * The Errors tab narrowed to one app version, in the selected time range and environment, with
   * the group open when `errorGroup` is given. The other filters stay; a selected app version
   * is replaced.
   */
  versionErrorsHref: (
    version: string,
    errorGroup?: string,
    options?: {
      /** False leaves out the Overview's filters and query, for a view that ignores them. */
      keepFilters?: boolean;
    }
  ) => string;
  /**
   * The Errors tab narrowed to one page of Top pages, as the page filter names it, in the selected
   * time range and environment. The other filters and the query stay; page filters are replaced.
   */
  pageErrorsHref: (page: string) => string;
  crashesHref: string;
  /** The Crashes tab with a specific crash/freeze group flyout open. */
  crashesGroupHref: (crashGroup: string) => string;
  alertsHref: string;
  scorecardReportHref: string;
  sessionsHref: (sessionsQuery?: SessionsListUrlQuery) => string;
  /** `focus` asks the session's page to bring that part into view. */
  sessionHref: (
    sessionId: string,
    sessionsQuery?: SessionsListUrlQuery,
    focus?: SessionDetailFocus,
    options?: { fromCrash?: string; cluster?: string }
  ) => string;
}

/** Links between application pages keep the list query and the filters the pages share. */
export const useApplicationLinks = (
  serviceName: string,
  source: ApplicationSource
): ApplicationLinks => {
  const { application } = useKibanaServices();
  const router = useDigitalExperienceRouter();
  const listQuery = useListQuery();
  const withSharedFilters = useSharedFilters();
  const { query: urlQuery } = useDigitalExperienceParams('/');
  // Every page using these links is an application's, so the route has validated these already.
  const {
    query: { mobileFilters, compare, crashKind, sessionsKuery, crashesKuery, networkKuery },
  } = useDigitalExperienceParams('/{serviceName}');
  const { search } = useLocation();

  return useMemo(() => {
    const toHref = (path: string) =>
      application.getUrlForApp(DIGITAL_EXPERIENCE_FEATURE_ID, { path });
    // The tabs of the Overview's family keep all of its filters and query, so they narrow the
    // errors, and they are still there on the way back.
    // On the Sessions pages the filters they share are their facets, and the page filters stay in
    // `filters`, which the list ignores, so they carry back.
    const overviewFilters = readOverviewFilters(urlQuery.filters);
    const filters = encodeOverviewFilters({ ...overviewFilters, ...sessionsFiltersOf(search) });
    const tabQuery = {
      ...listQuery,
      ...pick(urlQuery, OVERVIEW_QUERY_KEYS),
      ...(filters ? { filters } : {}),
      // Compare, so it is still on back on the Overview after another tab.
      compare,
      // The mobile page's filters, its crash kind and its Sessions, Crashes and Network tabs' queries; the list's
      // `applicationType` gives it the mobile page.
      ...(listQuery.applicationType === APPLICATION_TYPE.mobile
        ? {
            [MOBILE_FILTERS_URL_PARAM]: mobileFilters,
            crashKind,
            sessionsKuery,
            crashesKuery,
            networkKuery,
          }
        : {}),
      source,
    };
    const baseQuery = { ...listQuery, compare, source };
    // What a web application's Sessions pages carry of the Overview besides their facets: its query
    // and percentile, and the page filters they have no facet for, so a drilldown from Top pages
    // and the way back keep the page filter.
    const carriedFilters = encodeOverviewFilters(pick(overviewFilters, OVERVIEW_ONLY_FILTER_NAMES));
    const webSessionsQuery = {
      ...baseQuery,
      ...pick(urlQuery, OVERVIEW_QUERY_KEYS),
      ...(carriedFilters ? { filters: carriedFilters } : {}),
    };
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
      journeysHref: toHref(
        router.link('/{serviceName}/journeys', { path: { serviceName }, query: tabQuery })
      ),
      reportsHref: toHref(
        router.link('/{serviceName}/reports', { path: { serviceName }, query: baseQuery })
      ),
      frustrationHref: toHref(
        router.link('/{serviceName}/frustration', { path: { serviceName }, query: tabQuery })
      ),
      versionsHref: toHref(
        router.link('/{serviceName}/versions', { path: { serviceName }, query: tabQuery })
      ),
      versionErrorsHref: (version, errorGroup, { keepFilters = true } = {}) => {
        const { kuery, ...unfiltered } = tabQuery;
        return toHref(
          router.link('/{serviceName}/errors', {
            path: { serviceName },
            query: {
              ...(keepFilters ? tabQuery : unfiltered),
              filters: encodeOverviewFilters({
                ...(keepFilters ? readOverviewFilters(tabQuery.filters) : {}),
                appVersion: [{ value: version, exclude: false }],
              }),
              ...(errorGroup ? { errorGroup } : {}),
            },
          })
        );
      },
      pageErrorsHref: (page) =>
        toHref(
          router.link('/{serviceName}/errors', {
            path: { serviceName },
            query: {
              ...tabQuery,
              filters: encodeOverviewFilters({
                ...omit(readOverviewFilters(tabQuery.filters), PAGE_FILTER_NAMES),
                pageUrl: [{ value: page, exclude: false }],
              }),
            },
          })
        ),
      crashesHref: toHref(
        router.link('/{serviceName}/crashes', { path: { serviceName }, query: tabQuery })
      ),
      crashesGroupHref: (crashGroup) =>
        toHref(
          router.link('/{serviceName}/crashes', {
            path: { serviceName },
            query: { ...tabQuery, crashGroup },
          })
        ),
      alertsHref: toHref(
        router.link('/{serviceName}/alerts', { path: { serviceName }, query: tabQuery })
      ),
      scorecardReportHref: toHref(
        router.link('/{serviceName}/reports/scorecard', {
          path: { serviceName },
          // A week, not whatever the picker holds, usually the last 15 minutes.
          query: { ...baseQuery, ...SCORECARD_TIME_RANGE },
        })
      ),
      sessionsHref: (sessionsQuery) =>
        toHref(
          router.link('/{serviceName}/sessions', {
            path: { serviceName },
            query:
              listQuery.applicationType === APPLICATION_TYPE.mobile
                ? { ...tabQuery, ...sessionsQuery }
                : { ...webSessionsQuery, ...withSharedFilters(sessionsQuery) },
          })
        ),
      sessionHref: (sessionId, sessionsQuery, focus, options) =>
        toHref(
          router.link('/{serviceName}/sessions/{sessionId}', {
            path: { serviceName, sessionId },
            query: {
              ...(listQuery.applicationType === APPLICATION_TYPE.mobile
                ? { ...tabQuery, ...sessionsQuery }
                : { ...webSessionsQuery, ...withSharedFilters(sessionsQuery) }),
              ...(focus ? { focus } : {}),
              ...(options?.fromCrash ? { fromCrash: options.fromCrash } : {}),
              ...(options?.cluster ? { cluster: options.cluster } : {}),
            },
          })
        ),
    };
  }, [
    application,
    router,
    listQuery,
    withSharedFilters,
    urlQuery,
    search,
    serviceName,
    source,
    mobileFilters,
    compare,
    crashKind,
    sessionsKuery,
    crashesKuery,
    networkKuery,
  ]);
};
