/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TIME_RANGE } from '../../common/fixtures/constants';

export * from '../../common/fixtures/constants';

export const COMMON_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'x-elastic-internal-origin': 'kibana',
} as const;

export const APPLICATIONS_PATH = 'internal/digital_experience/applications';

/**
 * A route of one application's tab in `TIME_RANGE`, e.g. `usage`, optionally of one
 * environment.
 */
export const applicationTabPath = (
  serviceName: string,
  tabPath: 'usage' | 'errors' | 'network' | 'network/coverage',
  environment?: string,
  /** Params of the route besides the range and the environment, e.g. the usage's `withSegments`. */
  extraQuery: Record<string, string> = {}
): string => {
  const query = new URLSearchParams({
    start: TIME_RANGE.rangeFrom,
    end: TIME_RANGE.rangeTo,
    ...(environment ? { environment } : {}),
    ...extraQuery,
  });
  return `${APPLICATIONS_PATH}/${encodeURIComponent(serviceName)}/${tabPath}?${query}`;
};

export const MOBILE_APPLICATIONS_PATH = 'internal/digital_experience/mobile_applications';

const mobileRoutePath = (
  serviceName: string,
  route: string,
  query: Record<string, string>
): string => {
  const search = new URLSearchParams({
    start: TIME_RANGE.rangeFrom,
    end: TIME_RANGE.rangeTo,
    ...query,
  });
  return `${MOBILE_APPLICATIONS_PATH}/${encodeURIComponent(serviceName)}/${route}?${search}`;
};

/** The KPI route of a mobile application in `TIME_RANGE`; `query` adds params or overrides them. */
export const mobileKpisPath = (serviceName: string, query: Record<string, string> = {}): string =>
  mobileRoutePath(serviceName, 'kpis', query);

/** The filter options route of a mobile application in `TIME_RANGE`. */
export const mobileFilterOptionsPath = (
  serviceName: string,
  query: Record<string, string> = {}
): string => mobileRoutePath(serviceName, 'filter_options', query);

/** The release health route of a mobile application in `TIME_RANGE`. */
export const mobileReleasesPath = (
  serviceName: string,
  query: Record<string, string> = {}
): string => mobileRoutePath(serviceName, 'releases', query);

/** The crash groups route of a mobile application in `TIME_RANGE`, or one group's with `fingerprint`. */
export const mobileCrashGroupsPath = (
  serviceName: string,
  { fingerprint, ...query }: Record<string, string> = {}
): string =>
  mobileRoutePath(
    serviceName,
    fingerprint ? `crash_groups/${encodeURIComponent(fingerprint)}` : 'crash_groups',
    query
  );

/** The crash rate over time route of a mobile application in `TIME_RANGE`. */
export const mobileCrashRatePath = (
  serviceName: string,
  query: Record<string, string> = {}
): string => mobileRoutePath(serviceName, 'crash_rate', query);

/** The app starts route of a mobile application in `TIME_RANGE`. */
export const mobileAppStartsPath = (
  serviceName: string,
  query: Record<string, string> = {}
): string => mobileRoutePath(serviceName, 'app_starts', query);

/** The Network route of a mobile application in `TIME_RANGE`. */
export const mobileNetworkPath = (
  serviceName: string,
  query: Record<string, string> = {}
): string => mobileRoutePath(serviceName, 'network', query);

/** The Network tab's traces by request host route of a mobile application in `TIME_RANGE`. */
export const mobileNetworkCoveragePath = (
  serviceName: string,
  query: Record<string, string> = {}
): string => mobileRoutePath(serviceName, 'network/coverage', query);

/** The Network tab's filter options route of a mobile application in `TIME_RANGE`. */
export const mobileNetworkFilterOptionsPath = (
  serviceName: string,
  query: Record<string, string> = {}
): string => mobileRoutePath(serviceName, 'network/filter_options', query);

/** The Network tab's environments route of a mobile application in `TIME_RANGE`. */
export const mobileNetworkEnvironmentsPath = (
  serviceName: string,
  query: Record<string, string> = {}
): string => mobileRoutePath(serviceName, 'network/environments', query);

/** The Views section's route of a mobile application in `TIME_RANGE`. */
export const mobileViewsPath = (serviceName: string, query: Record<string, string> = {}): string =>
  mobileRoutePath(serviceName, 'views', query);

/** The rendering charts' route of a mobile application in `TIME_RANGE`. */
export const mobileRenderingPath = (
  serviceName: string,
  query: Record<string, string> = {}
): string => mobileRoutePath(serviceName, 'rendering', query);

/** The freezes route of a mobile application in `TIME_RANGE`. */
export const mobileFreezesPath = (
  serviceName: string,
  query: Record<string, string> = {}
): string => mobileRoutePath(serviceName, 'freezes', query);

/** The freeze rates route of a mobile application in `TIME_RANGE`. */
export const mobileFreezeRatesPath = (
  serviceName: string,
  query: Record<string, string> = {}
): string => mobileRoutePath(serviceName, 'freeze_rates', query);

export const mobileSessionsPath = (
  serviceName: string,
  query: Record<string, string> = {}
): string => mobileRoutePath(serviceName, 'sessions', query);

export const mobileSessionsHistogramPath = (
  serviceName: string,
  query: Record<string, string> = {}
): string => mobileRoutePath(serviceName, 'sessions_histogram', query);

export const mobileSessionDetailPath = (serviceName: string, sessionId: string): string =>
  `${MOBILE_APPLICATIONS_PATH}/${encodeURIComponent(serviceName)}/sessions/${encodeURIComponent(
    sessionId
  )}`;

export const APPLICATIONS_IN_TIME_RANGE_PATH = `${APPLICATIONS_PATH}?start=${TIME_RANGE.rangeFrom}&end=${TIME_RANGE.rangeTo}`;

export const SESSIONS_ENABLE_PATH = 'internal/digital_experience/sessions/enable';
export const SESSIONS_DISABLE_PATH = 'internal/digital_experience/sessions/disable';
export const SESSIONS_STATUS_PATH = 'internal/digital_experience/sessions/status';

export {
  TIME_ZONE as NEW_YORK_TIME_ZONE,
  TIME_ZONE_APP,
  TIME_ZONE_ENVIRONMENT,
} from '../../common/fixtures/time_zone_data';

/** 30 days, which get 12-hour buckets; New York is UTC-5 in January. */
export const THIRTY_DAYS = { start: '2021-01-01T05:00:00.000Z', end: '2021-01-31T05:00:00.000Z' };

/** About 3 months, which get daily buckets, across the 2021-03-14 New York daylight saving change. */
export const ACROSS_DAYLIGHT_SAVING = {
  start: '2021-02-01T05:00:00.000Z',
  end: '2021-05-01T04:00:00.000Z',
};

/** The path of a route over a range, with its query. */
export const withQuery = (
  path: string,
  query: { start: string; end: string; timeZone?: string; environment?: string }
): string => {
  return `${path}?${new URLSearchParams(query)}`;
};

/** The Overview route of `OTEL_APPS.shop`. */
export const OVERVIEW_PATH = `${APPLICATIONS_PATH}/otel-shop/overview`;

export const SESSIONS_SETTINGS_PATH = 'internal/digital_experience/sessions/settings';
