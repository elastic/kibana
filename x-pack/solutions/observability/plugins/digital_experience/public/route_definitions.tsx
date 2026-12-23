/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { type ReactElement } from 'react';
import * as t from 'io-ts';
import type { RouteMap } from '@kbn/typed-react-router-config';
import { createRouter } from '@kbn/typed-react-router-config';
import {
  applicationSourceRt,
  applicationTypeRt,
  DEFAULT_APPLICATION_SOURCE,
  mobilePlatformRt,
} from './utils/application_source';
import { MAX_CRASH_FINGERPRINT_LENGTH } from '../common/mobile/crash_fingerprint';
import { REMOTE_CLUSTER_NAME_MAX_LENGTH, REMOTE_CLUSTER_NAME_PATTERN } from '../common/indices';
import { MAX_SCHEDULE_ID_LENGTH } from '../common/types/scheduled_reports';
import { decodeTabFacets, type FilterTab } from '../common/tab_facets';
import { mobileFiltersParam } from '../common/mobile/mobile_filters';
import { filtersParamRt } from './utils/filters_param_rt';
import { journeyUrlQueryProps } from './utils/journey_url_query';
import { overviewQueryProps } from './utils/overview_filters_query';
import { sessionDetailFocusRt } from './utils/session_detail_focus';
import { boundedParamRt, sessionsListQueryRt } from './utils/sessions_list_query';
import { MAX_ENVIRONMENT_LENGTH } from '../common/filter_lengths';

const tabFacetsParam = (tab: FilterTab) =>
  t.refinement(t.string, (value) => decodeTabFacets(tab, value) !== undefined);

/**
 * A remote cluster alias as the routes accept it, so the router drops a value that would add
 * sources to an index expression, such as `a,some-index`, before a page reads it.
 */
const remoteClusterNameRt = t.refinement(
  boundedParamRt(REMOTE_CLUSTER_NAME_MAX_LENGTH),
  (name) => REMOTE_CLUSTER_NAME_PATTERN.test(name),
  'RemoteClusterName'
);

export interface DigitalExperienceRouteElements {
  layout: ReactElement;
  applicationOutlet: ReactElement;
  sessionDetail: ReactElement;
  frustration: ReactElement;
  versions: ReactElement;
  sessions: ReactElement;
  journeys: ReactElement;
  errors: ReactElement;
  network: ReactElement;
  reportsScorecard: ReactElement;
  reports: ReactElement;
  crashes: ReactElement;
  alerts: ReactElement;
  overview: ReactElement;
  applicationsList: ReactElement;
}

const emptyElement = <></>;
const emptyElements: DigitalExperienceRouteElements = {
  layout: emptyElement,
  applicationOutlet: emptyElement,
  sessionDetail: emptyElement,
  frustration: emptyElement,
  versions: emptyElement,
  sessions: emptyElement,
  journeys: emptyElement,
  errors: emptyElement,
  network: emptyElement,
  reportsScorecard: emptyElement,
  reports: emptyElement,
  crashes: emptyElement,
  alerts: emptyElement,
  overview: emptyElement,
  applicationsList: emptyElement,
};

export const SESSIONS_ROUTE = '/{serviceName}/sessions';
export const SESSION_DETAIL_ROUTE = '/{serviceName}/sessions/{sessionId}';

/**
 * Builds the Digital Experience route tree with caller-supplied page elements.
 * Keeping route schemas separate from page components lets tests and link builders import
 * `digitalExperienceLinkRouter` without loading every page bundle.
 */
// The router validates the query: an invalid value is replaced in the URL by the route's default,
// or removed when it has none (`RouteSelfHealErrorBoundary`, part of `RouterProvider`).
export const createDigitalExperienceRoutes = (
  elements: DigitalExperienceRouteElements = emptyElements
) =>
  ({
    '/': {
      element: elements.layout,
      // Kept in the URL by `useSyncTimeRange`; the list's filters by `useQueryParam` (all when unset).
      params: t.type({
        query: t.partial({
          rangeFrom: t.string,
          rangeTo: t.string,
          // Bounded as the routes' validation, so the router drops a value they would reject.
          environment: boundedParamRt(MAX_ENVIRONMENT_LENGTH),
          sourceFilter: applicationSourceRt,
          platformFilter: mobilePlatformRt,
          // The list's tab, and the page of the application a link opens: the mobile one or not.
          applicationType: applicationTypeRt,
          // The Overview's filters, percentile and KQL.
          ...overviewQueryProps,
        }),
      }),
      children: {
        '/{serviceName}': {
          element: elements.applicationOutlet,
          params: t.type({
            path: t.type({ serviceName: t.string }),
            query: t.intersection([
              t.type({ source: applicationSourceRt }),
              t.partial({
                // The mobile page's filters, as the mobile routes take them.
                mobileFilters: filtersParamRt('MobileFiltersParam', mobileFiltersParam),
                // Its Compare toggle: on when `true`, off when unset, so a reload or Share keeps it.
                compare: t.literal('true'),
                // What the Crashes tab groups: freezes, or crashes when unset. Here rather than on
                // the tab, so the page's Discover link lists what the tab does.
                crashKind: t.literal('freezes'),
                // The Sessions tab's KQL query, apart from the Overview's: a term with no field
                // matches a part of a session's ID, user, install ID or device there.
                sessionsKuery: overviewQueryProps.kuery,
                // The Crashes tab's KQL query, apart from the Overview's: other fields.
                crashesKuery: overviewQueryProps.kuery,
                // The Network tab's KQL query, apart from the Overview's: the request spans' fields.
                networkKuery: overviewQueryProps.kuery,
              }),
            ]),
          }),
          // Links without a source open the Classic Overview.
          defaults: { query: { source: DEFAULT_APPLICATION_SOURCE } },
          children: {
            [SESSION_DETAIL_ROUTE]: {
              element: elements.sessionDetail,
              // The list's state too, so the Sessions breadcrumb leads back to the same list.
              params: t.type({
                path: t.type({ sessionId: t.string }),
                query: t.intersection([
                  sessionsListQueryRt,
                  t.partial({
                    focus: sessionDetailFocusRt,
                    // Crash group fingerprint when opened from the mobile Crashes flyout.
                    fromCrash: boundedParamRt(MAX_CRASH_FINGERPRINT_LENGTH),
                    cluster: remoteClusterNameRt,
                  }),
                ]),
              }),
            },
            '/{serviceName}/frustration': {
              element: elements.frustration,
            },
            '/{serviceName}/versions': {
              element: elements.versions,
            },
            [SESSIONS_ROUTE]: {
              element: elements.sessions,
              // Kept in the URL by `useSessionsListQuery`, so a link or reload shows the same list.
              params: t.type({ query: sessionsListQueryRt }),
            },
            '/{serviceName}/journeys': {
              element: elements.journeys,
              // Kept in the URL by `useJourneySettings`, so a link or reload shows the same journey.
              params: t.type({ query: t.partial(journeyUrlQueryProps) }),
            },
            '/{serviceName}/errors': {
              element: elements.errors,
              params: t.type({
                query: t.partial({
                  errorGroup: boundedParamRt(64),
                  errorFacets: tabFacetsParam('errors'),
                }),
              }),
            },
            '/{serviceName}/network': {
              element: elements.network,
              params: t.type({ query: t.partial({ networkFacets: tabFacetsParam('network') }) }),
            },
            '/{serviceName}/reports/scorecard': {
              element: elements.reportsScorecard,
            },
            '/{serviceName}/reports': {
              element: elements.reports,
              // The scheduled report whose flyout is open, so the link of a report opens it.
              params: t.type({
                query: t.partial({ schedule: boundedParamRt(MAX_SCHEDULE_ID_LENGTH) }),
              }),
            },
            '/{serviceName}/crashes': {
              element: elements.crashes,
              // The crash group whose flyout is open, so a reload or a shared link reopens it.
              params: t.type({
                query: t.partial({ crashGroup: boundedParamRt(MAX_CRASH_FINGERPRINT_LENGTH) }),
              }),
            },
            '/{serviceName}/alerts': {
              element: elements.alerts,
            },
            '/{serviceName}': {
              element: elements.overview,
            },
          },
        },
        '/': {
          element: elements.applicationsList,
        },
      },
    },
  }) satisfies RouteMap;

export type DigitalExperienceRoutes = ReturnType<typeof createDigitalExperienceRoutes>;

/** Element-free router for link generation, URL parsing, and tests that do not render route pages. */
export const digitalExperienceLinkRouter = createRouter(createDigitalExperienceRoutes());
