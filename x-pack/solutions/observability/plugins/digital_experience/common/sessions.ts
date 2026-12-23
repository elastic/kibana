/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonObject } from '@kbn/utility-types';
import type { ApdexThreshold } from './apdex';
import type { CoreWebVital } from './core_web_vitals';
import type { ExperienceRating } from './experience_rating';
import type { FrustrationCounts } from './frustration';
import { OTEL_LOGS_INDEX, OTEL_TRACES_INDEX } from './otel_data';

/**
 * Bump when the summary document or its mappings change: the summaries task then rebuilds every
 * session into a new index and deletes the older one.
 */
export const SESSIONS_VERSION = 1;
export const SESSIONS_MANAGED_BY = 'digital_experience';

export const SESSIONS_SOURCE_INDICES = [OTEL_TRACES_INDEX, OTEL_LOGS_INDEX] as const;
const SESSIONS_INDEX_PREFIX = 'digital-experience-sessions-';
/** Matches the session summaries of every platform; the documented index privileges name it. */
export const ALL_SESSIONS_INDEX_PATTERN = `${SESSIONS_INDEX_PREFIX}*`;
const BROWSER_SESSIONS_BASE_NAME = `${SESSIONS_INDEX_PREFIX}browser`;
/** The browser session summaries of this version: one index per week, named from its base. */
export const SESSIONS_INDEX_BASE = `${BROWSER_SESSIONS_BASE_NAME}-${SESSIONS_VERSION}`;
/** The browser session summaries of every version: what the readers and the template cover. */
export const SESSIONS_INDEX_PATTERN = `${BROWSER_SESSIONS_BASE_NAME}-*`;
/** The browser session summaries index template. */
export const SESSIONS_INDEX_TEMPLATE_NAME = BROWSER_SESSIONS_BASE_NAME;

export const SESSIONS_TASK_TYPE = 'digital_experience:sessions-summaries';
export const SESSIONS_TASK_ID = 'digital_experience:sessions-summaries';

/**
 * Bump when the mobile summary document or its mappings change, as `SESSIONS_VERSION`. Kept at 1
 * while mobile is behind the feature flag, bump only after release.
 */
export const MOBILE_SESSIONS_VERSION = 1;
const MOBILE_SESSIONS_BASE_NAME = `${SESSIONS_INDEX_PREFIX}mobile`;
/** The EDOT Android and EDOT iOS session summaries, React Native apps' included. */
export const MOBILE_SESSIONS_INDEX_BASE = `${MOBILE_SESSIONS_BASE_NAME}-${MOBILE_SESSIONS_VERSION}`;
export const MOBILE_SESSIONS_INDEX_PATTERN = `${MOBILE_SESSIONS_BASE_NAME}-*`;
/** The mobile session summaries of this version only, so a rebuild never shows a session twice. */
export const MOBILE_SESSIONS_READ_PATTERN = `${MOBILE_SESSIONS_INDEX_BASE}-*`;
export const MOBILE_SESSIONS_INDEX_TEMPLATE_NAME = MOBILE_SESSIONS_BASE_NAME;

const MOBILE_CRASH_GROUPS_BASE_NAME = `${SESSIONS_INDEX_PREFIX}crashes-mobile`;
/**
 * The crash and freeze groups of each mobile session, one index per week as the sessions'. They
 * match `ALL_SESSIONS_INDEX_PATTERN` but not `MOBILE_SESSIONS_INDEX_PATTERN`, so session readers
 * never read them.
 */
export const MOBILE_CRASH_GROUPS_INDEX_BASE = `${MOBILE_CRASH_GROUPS_BASE_NAME}-${MOBILE_SESSIONS_VERSION}`;
export const MOBILE_CRASH_GROUPS_INDEX_PATTERN = `${MOBILE_CRASH_GROUPS_BASE_NAME}-*`;
/** The crash groups of this version only, as `MOBILE_SESSIONS_READ_PATTERN`. */
export const MOBILE_CRASH_GROUPS_READ_PATTERN = `${MOBILE_CRASH_GROUPS_INDEX_BASE}-*`;
export const MOBILE_CRASH_GROUPS_INDEX_TEMPLATE_NAME = MOBILE_CRASH_GROUPS_BASE_NAME;

export const MOBILE_SESSIONS_TASK_TYPE = 'digital_experience:mobile-sessions-summaries';
export const MOBILE_SESSIONS_TASK_ID = 'digital_experience:mobile-sessions-summaries';

/** One task deletes what every platform has kept long enough, apart from the ones building it. */
export const SESSIONS_RETENTION_TASK_TYPE = 'digital_experience:sessions-retention';
export const SESSIONS_RETENTION_TASK_ID = 'digital_experience:sessions-retention';
/** Dropping a week is cheap and never urgent, and a week expires at the same hour for hours. */
export const SESSIONS_RETENTION_INTERVAL = '1h';

/**
 * Whether two retention settings behave the same, so neither the task nor Save reads a change
 * between them: with it off, how long sessions are kept has no say and the field is not shown.
 */
export const sameSessionsRetention = (one: SessionsRetention, other: SessionsRetention): boolean =>
  one.enabled === other.enabled && (!one.enabled || one.periodDays === other.periodDays);

/**
 * How often the mobile summaries are rebuilt for the last `MOBILE_SESSIONS_RECONCILE_HOURS`: the
 * SDKs buffer events on the device and send crashes on the next launch, so events can arrive long
 * after the regular pass summarized their time.
 */
export const MOBILE_SESSIONS_RECONCILE_INTERVAL_MINUTES = 60;
/** Events that arrive later than this after their time are not summarized. */
export const MOBILE_SESSIONS_RECONCILE_HOURS = 24;
/** How late a crash may be sent after it happened, as the next launch sends it. */
export const MOBILE_MAX_CRASH_DELAY_HOURS = 24;

/** How often the summaries task runs by default. */
export const SESSIONS_DEFAULT_FREQUENCY = '1m';
/** The longest frequency, in seconds, and the longest time value it is written as. */
export const SESSIONS_MAX_FREQUENCY_SECONDS = 3600;
export const SESSIONS_FREQUENCY_MAX_LENGTH = 8;
/**
 * Summary queries the task runs at once by default, and at most: each holds up to about 20 MB of
 * Kibana memory, so two keep the task an ordinary Task Manager task, and four a large one.
 */
export const SESSIONS_DEFAULT_CONCURRENCY = 2;
export const SESSIONS_MAX_CONCURRENCY = 4;
/** Events this recent are left for the next run, as they may still be arriving. */
export const SESSIONS_SYNC_DELAY_SECONDS = 60;
/** Sessions are built from, and kept for, this many days of events. */
/**
 * Searching for exactly this term also lists the sessions without a user, which the table labels
 * "Anonymous". The label is translated; the term is not, so the search behaves the same in every
 * locale.
 */
export const ANONYMOUS_SEARCH_TERM = 'anonymous';

export const SESSIONS_LOOKBACK_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * A week of summaries shares an index, so retention drops whole indices instead of deleting
 * documents. Wider buckets mean fewer indices and fewer sessions straddling a boundary; narrower
 * ones let retention drop data sooner, as a bucket only goes once all of its week is expired.
 */
export const SESSIONS_BUCKET_DAYS = 7;

/** Retention is off until someone turns it on, so no summary is deleted by surprise. */
export const SESSIONS_DEFAULT_RETENTION_ENABLED = false;
export const SESSIONS_DEFAULT_RETENTION_DAYS = SESSIONS_LOOKBACK_DAYS;
export const SESSIONS_MIN_RETENTION_DAYS = 1;
/** A year: longer than the events any deployment keeps, so summaries can always outlast them. */
export const SESSIONS_MAX_RETENTION_DAYS = 365;

/** Midnight UTC on the Monday of the week holding `time`. */
export const sessionsBucketStart = (time: number): number => {
  const date = new Date(time);
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  // getUTCDay() is 0 on Sunday, which is the last day of the week here, not the first.
  return midnight - ((date.getUTCDay() + 6) % 7) * DAY_MS;
};

const pad = (value: number): string => String(value).padStart(2, '0');

/**
 * The index a summary belongs in, from the session's start: `<base>-<bucket>`, such as
 * `digital-experience-sessions-browser-1-2026.11.30`. A session's start does not change as the
 * summaries task rewrites it, so every rewrite lands on the same document in the same index.
 */
export const sessionsIndexFor = (indexBase: string, startTime: string | number): string => {
  const start = new Date(sessionsBucketStart(new Date(startTime).getTime()));
  const bucket = `${start.getUTCFullYear()}.${pad(start.getUTCMonth() + 1)}.${pad(
    start.getUTCDate()
  )}`;
  return `${indexBase}-${bucket}`;
};

// A range as long as the retention, e.g. `now-30d`, is resolved a moment before `now` is read.
const RETENTION_SLACK_MS = 60 * 1000;

/** Whether a time range starting at `rangeStart` is within the sessions kept. */
export const isWithinSessionsRetention = (
  rangeStart: number,
  retentionDays: number,
  now: number = Date.now()
): boolean => rangeStart >= now - retentionDays * DAY_MS - RETENTION_SLACK_MS;

/**
 * The earliest a time range may start for the summaries to hold all of it: the lookback the task
 * builds them from, or the start of the oldest week still kept, once retention has dropped the
 * ones before it. Taken from the weeks that exist rather than from the period that should have
 * left them, so raising the period or turning retention off reaches no further than the summaries
 * do, and the weeks come back a day at a time as they are written.
 */
export const sessionsSummariesFrom = (oldestWeekStart: number, now: number = Date.now()): number =>
  Math.max(
    // A range counts every session that ends in it, which can have started a session's length
    // before it, in the week behind this one. That week is gone, so the oldest one kept answers
    // for a range only once a session that long could no longer reach back past it.
    oldestWeekStart + SESSIONS_MAX_SESSION_MS,
    now - SESSIONS_LOOKBACK_DAYS * DAY_MS - RETENTION_SLACK_MS
  );

/**
 * The earliest a time range may start for the summaries to hold all of it, from where the task
 * started summarizing and the oldest week still kept. The oldest week's start alone overstates the
 * reach: a task first run, or rebuilt, later than that week's start has summarized nothing before
 * it, however far back the week begins. Unlike `sessionsSummariesFrom` it has no floor at the
 * lookback, since a task that has run for longer holds the older summaries too.
 */
export const sessionsSummarizedFrom = (oldestWeekStart: number, summarizedFrom: number): number =>
  Math.max(oldestWeekStart + SESSIONS_MAX_SESSION_MS, summarizedFrom);

/**
 * How many days of sessions are kept, for readers to compare a range against. Taken from the
 * oldest week that is there rather than from the period that should have left it, so a period
 * raised, or retention turned off, reaches no further than the weeks already dropped and grows
 * back as new ones are written. Rounded down, so it never claims a day the summaries lack.
 */
export const sessionsRetentionDays = (
  oldestWeekStart: number | null,
  now: number = Date.now()
): number =>
  oldestWeekStart === null
    ? SESSIONS_LOOKBACK_DAYS
    : Math.min(
        SESSIONS_LOOKBACK_DAYS,
        // Never below none: the only week a deployment has is the one running, and the summaries
        // answer for nothing until a session that long could no longer have started before it.
        Math.max(0, Math.floor((now - sessionsSummariesFrom(oldestWeekStart, now)) / DAY_MS))
      );

/**
 * The earliest event worth summarizing, on top of the lookback, or `null` while nothing is
 * deleted. Retention drops a week once the whole of it has expired, so summarizing stops at the
 * start of the oldest week it still keeps: every week left out is one that would be dropped as
 * soon as it was written, and no week that is kept is left half summarized.
 */
export const sessionsSummariesEarliest = (
  retention: SessionsRetention,
  marginMs: number,
  now: number = Date.now()
): number | null =>
  retention.enabled ? sessionsBucketStart(now - retention.periodDays * DAY_MS - marginMs) : null;

/**
 * Longest `session.id` that is summarized. The detail route takes ids up to this, so a longer one
 * would be listed and then fail to open; it also bounds what a summary query inlines.
 */
export const SESSIONS_MAX_ID_LENGTH = 256;
/**
 * The longest session: EDOT Browser ends one after 4 hours by default and 24 hours at most, so a
 * changed session is rebuilt from this far back.
 */
export const SESSIONS_MAX_SESSION_HOURS = 24;
export const SESSIONS_MAX_SESSION_MS = SESSIONS_MAX_SESSION_HOURS * 60 * 60 * 1000;
/** Max distinct pages kept, in order, for the session journey. */
export const SESSIONS_JOURNEY_SIZE = 25;
/**
 * Page URLs collected per session to build the journey. Higher than the journey size, as URLs
 * that differ only in their query or hash collapse into one page.
 */
export const SESSIONS_JOURNEY_URL_CANDIDATES = 3 * SESSIONS_JOURNEY_SIZE;
/**
 * The latest page visits kept per session to tell which page an issue happened on. Independent of
 * the journey size: each of the lists of visits reserves memory for this many values per session in
 * the summary query, so a longer journey does not make them longer.
 */
export const SESSIONS_VISIT_CANDIDATES = 30;
/** Latest timestamps per issue type retained for attribution to page visits. */
export const SESSIONS_ISSUE_TIMES = 20;
/** Frustrated element selectors and page paths kept per session, the ones with the most signals. */
export const SESSIONS_FRUSTRATION_VALUES = 20;
/** Frustrated URLs collected per session, as URLs that differ in their query or hash share a page. */
export const SESSIONS_FRUSTRATION_URL_CANDIDATES = 3 * SESSIONS_FRUSTRATION_VALUES;
/**
 * Load times and web vital samples kept per session for its histograms, the latest ones. A session
 * with more keeps its latest, scaled up to all its samples so it weighs as much as it should
 * across sessions. ES|QL `TOP` reserves memory for this many values per session and metric: with 50 a
 * summary query of 5,000 sessions peaks at about 55 MB instead of 28 MB, with 1,000 one of 2,500
 * sessions at about 195 MB.
 */
export const SESSIONS_HISTOGRAM_MAX_SAMPLES = 50;
/**
 * The ratio between two buckets of a session's histograms: a sample is stored as the bucket it
 * falls in, at most 1% off, so a long session stays a few dozen buckets.
 */
export const SESSIONS_HISTOGRAM_BUCKET_RATIO = 1.02;
/** The longest value the summaries index as a keyword (`ignore_above`). */
export const SESSIONS_MAX_KEYWORD_LENGTH = 1024;

export const SESSION_SORT_FIELDS = [
  'start_time',
  'duration_ms',
  'page_view_count',
  'click_count',
  'js_error_count',
  'http_failed_request_count',
  'frustration_count',
] as const;
export type SessionSortField = (typeof SESSION_SORT_FIELDS)[number];

// The sessions list API's limits, which the app also keeps its URL and inputs to.
export const SESSIONS_LIST_DEFAULT_PER_PAGE = 25;
export const SESSIONS_LIST_MAX_PER_PAGE = 100;
/** The last page, counted from 0. */
export const SESSIONS_LIST_MAX_PAGE = 1000;
/** A week; longer sessions only match a lower bound. */
export const SESSIONS_LIST_MAX_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSIONS_LIST_MAX_SEARCH_LENGTH = 256;
/** The longest value of each facet filter. */
export const SESSIONS_LIST_MAX_FACET_LENGTHS = {
  browser: 256,
  os: 256,
  device: 256,
  country: 16,
  appVersion: 256,
  entryPage: 1024,
} as const;
/** The longest frustrated element selector or page path the list filters by: the summaries' keyword `ignore_above`. */
export const SESSIONS_LIST_MAX_FRUSTRATION_FILTER_LENGTH = SESSIONS_MAX_KEYWORD_LENGTH;
/** The most sessions the list filters by id, e.g. those of a step of a journey. */
export const SESSIONS_LIST_MAX_SESSION_IDS = 100;

/**
 * Session ids as one param, comma separated, or `undefined` for a list that is empty, too long or
 * has an id that is empty, too long or holds a comma.
 */
export const encodeSessionIds = (ids: readonly string[]): string | undefined =>
  ids.length > 0 &&
  ids.length <= SESSIONS_LIST_MAX_SESSION_IDS &&
  ids.every((id) => id !== '' && id.length <= SESSIONS_MAX_ID_LENGTH && !id.includes(','))
    ? ids.join(',')
    : undefined;

/** The ids of a param of `encodeSessionIds`, or `undefined` for one it would not write. */
export const decodeSessionIds = (value: string): string[] | undefined => {
  const ids = value.split(',');
  return encodeSessionIds(ids) === value ? ids : undefined;
};

export type SessionWebVitals = Record<CoreWebVital, number | null>;

export type SessionsHealth = 'missing' | 'disabled' | 'healthy' | 'lagging' | 'degraded';

/** The settings the summaries task runs with. */
/**
 * How long the summaries are kept. Off by default, so nothing is deleted until someone turns it
 * on: a deployment that wants the summaries to outlive the events keeps them for as long as it
 * likes, and one that wants the index bounded says so.
 */
export interface SessionsRetention {
  enabled: boolean;
  /** Summaries of sessions that ended more than this many days ago are deleted, once enabled. */
  periodDays: number;
}

export interface SessionsSettings {
  /** How often the summaries task runs, as a time value such as `1m`. */
  frequency: string;
  /** How many summary queries of up to 5,000 sessions a run sends at once. */
  concurrency: number;
  retention: SessionsRetention;
}

/** The summaries task's settings, as the settings routes answer them. */
export interface SessionsSettingsResponse {
  /** What the task runs with: the settings saved in the app, and kibana.yml's for the rest. */
  settings: SessionsSettings;
  /** The `xpack.digital_experience.sessions` settings of kibana.yml. */
  defaults: SessionsSettings;
}

export interface SessionsRunError {
  /**
   * What Elasticsearch or the task reported, for users who may see those details; `null` for
   * everyone else, who are told a run failed without being told why.
   */
  message: string | null;
  at: string;
}

export interface SessionsStatus {
  /** True once sessions are enabled: the summaries task is scheduled. */
  installed: boolean;
  /**
   * True when a user with the manage sessions privilege turned sessions off: the task no longer
   * runs, the summaries built so far are kept, and only such a user can turn them back on.
   */
  disabled: boolean;
  health: SessionsHealth;
  /** Version of the summaries the task writes, and of this Kibana's. */
  installedVersion: number | null;
  currentVersion: number;
  /**
   * True until the task has caught up since sessions were enabled or their version changed: the
   * sessions index is being built, from up to `SESSIONS_LOOKBACK_DAYS` of data, oldest first.
   */
  rebuilding: boolean;
  /**
   * True when the task's API key was invalidated or expired: it can't run until a user who can set
   * sessions up enables them again, which the app does by itself.
   */
  apiKeyInvalid: boolean;
  /** How far the summaries are behind, in seconds: every event before `summarizedUntil` is in. */
  lagSeconds: number | null;
  summarizedUntil: string | null;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  /**
   * When a run last wrote a session summary, or `null` before any did. The app lists the sessions
   * again when it changes, rather than on every run, most of which write none.
   */
  lastWriteAt: string | null;
  /** The last run's failure, until a run succeeds. */
  lastError: SessionsRunError | null;
  /**
   * Why the expired summaries were last left undeleted, until a deletion works. Apart from
   * `lastError`, as the summaries are built and read as usual; only retention is not being met.
   */
  retentionError: SessionsRunError | null;
  /** Who last enabled sessions: the task runs with an API key granted on their behalf. */
  enabledBy: string | null;
  /**
   * Sessions are kept for this many days, so older time ranges have none. From the weeks the task
   * found, not from the retention period, so it never promises summaries that have been dropped.
   */
  retentionDays: number;
  /**
   * True when sessions aren't set up, or their API key no longer works, and the current user has
   * every privilege enabling checks, so they can set them up. Never once they were turned off.
   */
  canEnable: boolean;
  /**
   * True when the current user can set sessions up, there are EDOT Browser or mobile events to
   * summarize, and setting them up hasn't failed on this Kibana in the last hour: the app then sets
   * them up without asking.
   */
  autoEnable: boolean;
  /**
   * True when the current user manages sessions in all spaces: they can turn sessions off and back
   * on, and are told who enabled them and why a run failed.
   */
  canManage: boolean;
  /**
   * Why nobody can set sessions up, when they need setting up: Kibana has no Task Manager to run
   * the summaries task, or no encryption key to store its API key.
   */
  setUpBlocker: SessionsSetUpBlocker | null;
}

export type SessionsSetUpBlocker = 'taskManager' | 'encryptionKey';

/** The browser sessions status, and that of the mobile sessions, which their own task builds. */
export interface SessionsStatusResponse extends SessionsStatus {
  mobile: SessionsStatus;
  /**
   * Whether the user can read mobile events to build summaries from, only while the mobile
   * summaries aren't ready: the applications list then opens on Mobile for an app without web data.
   */
  mobileHasEvents?: boolean;
}

const TIME_VALUE = /^([1-9][0-9]*)(s|m|h)$/;
const SECONDS_PER_UNIT: Record<string, number> = { s: 1, m: 60, h: 3600 };

/** Seconds in an Elasticsearch time value such as `90s`, `5m` or `1h`, or null if invalid. */
export const timeValueSeconds = (value: string | null | undefined): number | null => {
  const match = value ? TIME_VALUE.exec(value) : null;
  return match ? Number(match[1]) * SECONDS_PER_UNIT[match[2]] : null;
};

/** Why a summaries task frequency is invalid, or `undefined`: it runs every second to hour. */
export const validateSessionsFrequency = (value: string): string | undefined => {
  const seconds = timeValueSeconds(value);
  if (seconds == null) {
    return 'must be a time value such as 30s, 1m or 5m';
  }
  return seconds <= SESSIONS_MAX_FREQUENCY_SECONDS ? undefined : 'must be between 1s and 1h';
};

/** Why a summary query concurrency is invalid, or `undefined`: a whole number of queries. */
export const validateSessionsRetentionDays = (value: number): string | undefined =>
  Number.isInteger(value) &&
  value >= SESSIONS_MIN_RETENTION_DAYS &&
  value <= SESSIONS_MAX_RETENTION_DAYS
    ? undefined
    : `must be a whole number of days between ${SESSIONS_MIN_RETENTION_DAYS} and ${SESSIONS_MAX_RETENTION_DAYS}`;

export const validateSessionsConcurrency = (value: number): string | undefined =>
  Number.isInteger(value) && value >= 1 && value <= SESSIONS_MAX_CONCURRENCY
    ? undefined
    : `must be a whole number between 1 and ${SESSIONS_MAX_CONCURRENCY}`;

/**
 * Lag after which the summaries count as lagging: three missed runs plus how far behind the task
 * may wait for events (the sync delay, or longer for a lagging ingest pipeline), and never less
 * than five minutes.
 */
export const sessionsLagThresholdSeconds = (
  frequency: string | null | undefined,
  waitSeconds: number = SESSIONS_SYNC_DELAY_SECONDS
): number => Math.max(300, 3 * (timeValueSeconds(frequency) ?? 60) + waitSeconds);

export interface SessionUserAgent {
  browser: string | null;
  browserVersion: string | null;
  os: string | null;
  device: string | null;
}

export interface SessionGeo {
  countryIso: string | null;
  region: string | null;
  city: string | null;
}

export interface SessionSummary {
  sessionId: string;
  serviceName: string;
  startTime: string;
  endTime: string;
  durationMs: number;
  eventCount: number;
  pageViewCount: number;
  /** Full page loads, as the applications list counts them; page views add in-app navigations. */
  pageLoadCount: number;
  clickCount: number;
  jsErrorCount: number;
  httpRequestCount: number;
  failedRequestCount: number;
  frustration: FrustrationCounts;
  bounced: boolean;
  /** Whether the session has a recorded replay; null when the summary doesn't say i.e. not determined */
  hasReplay: boolean | null;
  entryPage: string | null;
  exitPage: string | null;
  journey: string[];
  /**
   * The journey pages where a problem happened, for the markers. Empty for a summary written
   * before they were kept, which says nothing about whether there were problems.
   */
  jsErrorPages: string[];
  failedRequestPages: string[];
  frustrationPages: string[];
  environment: string | null;
  /** The application's version, e.g. its release. */
  release: string | null;
  /**
   * The alias of the remote cluster the session lives on, or null for this cluster's own. Its
   * events and replay are read from there.
   */
  cluster: string | null;
  /** The public base URL of the Kibana that built the summary, when it has one. */
  kibanaUrl: string | null;
  user: string | null;
  userAgent: SessionUserAgent;
  geo: SessionGeo;
  webVitals: SessionWebVitals;
  /** The rating with the application's Apdex threshold, computed when read. */
  experience: ExperienceRating;
}

export interface FacetBucket {
  key: string;
  count: number;
}

export interface SessionListFacets {
  browsers: FacetBucket[];
  os: FacetBucket[];
  devices: FacetBucket[];
  countries: FacetBucket[];
  appVersions: FacetBucket[];
  entryPages: FacetBucket[];
}

/** The sessions the KPI tiles count: all of them, and those with each kind of issue. */
export interface SessionListKpiCounts {
  totalSessions: number;
  sessionsWithJsErrors: number;
  sessionsWithFailedRequests: number;
  sessionsWithFrustration: number;
}

export interface SessionListKpis extends SessionListKpiCounts {
  /** The same counts for the period before the range, as long as it. */
  previous: SessionListKpiCounts | null;
}

export interface SessionsHistogramBucket {
  /** Start of the bucket, in milliseconds since the epoch. */
  timestamp: number;
  sessions: number;
  /** Sessions matching all selected issues, or JS errors or failed requests by default. */
  withIssues: number;
}

export interface SessionsHistogramResponse {
  intervalMs: number;
  buckets: SessionsHistogramBucket[];
}

export interface SessionListResponse {
  sessions: SessionSummary[];
  environments: string[];
  total: number;
  page: number;
  perPage: number;
  facets: SessionListFacets;
  kpis: SessionListKpis;
  /** The application's Apdex target T, which the sessions' experience is rated with. */
  apdexThreshold: ApdexThreshold;
}

/** The kinds of events a mobile session's timeline lists. */
export type MobileSessionEventKind = 'screen' | 'tap' | 'request' | 'error' | 'log';

/**
 * The events the journey lists; the API leaves out all others, which Discover shows. Mobile
 * sessions list screens, taps, requests and logs too.
 */
export type SessionTimelineEventKind =
  | 'page_view'
  | 'click'
  | 'error'
  | 'web_vital'
  | 'frustration'
  | MobileSessionEventKind;

export interface SessionTimelineEvent {
  kind: SessionTimelineEventKind;
  name: string;
  timestamp: string;
  offsetMs: number;
  /** The page, or a mobile app's screen, the event happened on. */
  page: string | null;
  detail: string | null;
  /** The clicks a rage click summarizes; `null` for every other event. */
  clickCount: number | null;
  /** The stack trace of an error, when the browser reported one. */
  stacktrace: string | null;
  backendSpanCount?: number;
  openableInApm?: boolean;
  traceIndices?: string | null;
  traceId: string | null;
  spanId: string | null;
  /** The uncaught exception behind an error click; unset for every other event. */
  exception?: SessionTimelineException;
  /** A mobile request's response status; the browser's requests are listed apart. */
  statusCode?: number | null;
  /** A mobile request's duration. */
  durationMs?: number | null;
}

/** The uncaught exception a frustration signal names, as an error click does. */
export interface SessionTimelineException {
  type: string | null;
  message: string | null;
  stacktrace: string | null;
}

/** How long each network phase of a request took, in milliseconds; 0 when it didn't happen. */
export interface SessionRequestPhases {
  /** Queued before the DNS lookup or the connection started. */
  queued: number;
  dns: number;
  /** TCP connection, TLS included. */
  connect: number;
  tls: number;
  /** From sending the request to the first byte of the response. */
  waiting: number;
  download: number;
}

/** A network request of the session: the page document, a resource, or a fetch/XHR call. */
export interface SessionRequest {
  url: string;
  /** The W3C `initiatorType`, e.g. `script` or `fetch`; `navigation` for the page document. */
  initiatorType: string;
  method: string | null;
  statusCode: number | null;
  failed: boolean;
  /** When the request started, placed from the timings relative to its page's time origin. */
  startTime: string;
  durationMs: number;
  /**
   * The phases, unless the browser withheld them: a cross-origin resource whose server doesn't
   * send `Timing-Allow-Origin` only reports when it started and ended.
   */
  phases: SessionRequestPhases | null;
  /** The browser withheld the phases and sizes: `Timing-Allow-Origin` is missing. */
  timingWithheld: boolean;
  /** Served from the browser cache, without network transfer. */
  cached: boolean;
  /** Bytes over the network, headers included. */
  transferSize: number | null;
  /** Bytes of the response body after decompression. */
  decodedBodySize: number | null;
  renderBlocking: boolean;
  protocol: string | null;
  traceId: string | null;
  spanId: string | null;
  /**
   * The spans of other services in the request's trace, counted for the requests of the visits
   * loaded: `0` when no backend service reported one, for example because it is not instrumented,
   * did not get the trace context, or its spans were sampled out or have expired. Unset when they
   * were not counted: the request has no trace, or the count could not be made.
   */
  backendSpanCount?: number;
  /**
   * Whether APM can open the trace: a backend service reported a transaction for it. `false` for the
   * spans of an OpenTelemetry SDK alone, which APM has no trace for. Unset with the count.
   */
  openableInApm?: boolean;
  /**
   * The indices the spans of the trace were counted in, which APM's settings name, to read them in
   * Discover when APM can't open the trace. `null` when it can, or when no service wrote a span.
   */
  traceIndices?: string | null;
  /** The index of the page visit the request belongs to, in `pageVisits`. */
  visitIndex: number;
}

/** The milestones of a full page load, in milliseconds from the start of its navigation. */
export interface SessionPageLoad {
  navigationStart: string;
  /** Time to first byte. */
  responseStartMs: number | null;
  domContentLoadedMs: number | null;
  loadMs: number | null;
}

export interface SessionPageVisit {
  /** `null` when the page view carried no URL, so the page it was on is unknown. */
  page: string | null;
  url: string | null;
  startTime: string;
  endTime: string;
  durationMs: number;
  clickCount: number;
  errorCount: number;
  frustrationCount: number;
  webVitals: SessionWebVitals;
  /** Set on a visit that loaded the page document, rather than an in-app navigation. */
  load: SessionPageLoad | null;
  /**
   * The requests, the failed ones and the bytes over the network the visit made, counted by when
   * they were reported, so before its details load: those place a request by when it started.
   */
  requestCount: number;
  failedRequestCount: number;
  transferSize: number;
}

/** The kinds of activity the journey of a session lists and filters by. */
export const SESSION_ACTIVITY_KINDS = [
  'request',
  'click',
  'error',
  'frustration',
  'web_vital',
] as const;
export type SessionActivityKind = (typeof SESSION_ACTIVITY_KINDS)[number];

/** How many of each kind of activity the whole session has. */
export type SessionActivityCounts = Record<SessionActivityKind, number>;

/**
 * A session without the activity of its visits: every page visit with its counts, and the errors
 * and frustration signals for the markers of the waterfall. What a visit did is loaded when it is
 * opened (`SessionVisitsResponse`), so a long session is shown whole, however many events it has.
 */
export interface SessionDetailResponse {
  session: SessionSummary;
  pageVisits: SessionPageVisit[];
  /** The page views are cut off at the size the page loads them to: the visits end early. */
  pageVisitsTruncated: boolean;
  /** The errors and frustration signals of the session, in time order. */
  markers: SessionTimelineEvent[];
  markersTruncated: boolean;
  /**
   * The clicks of a session with a replay, in time order, for the markers of its timeline; empty
   * for a session without one. Apart from `markers`, which the waterfall draws.
   */
  clickMarkers: SessionTimelineEvent[];
  clickMarkersTruncated: boolean;
  counts: SessionActivityCounts;
}

/** What happened in one page visit: its journey events and its requests. */
export interface SessionVisitDetail {
  /** The visit's `startTime`, which names it. */
  startTime: string;
  events: SessionTimelineEvent[];
  eventsTruncated: boolean;
  requests: SessionRequest[];
  requestsTruncated: boolean;
}

/**
 * One page of the recording of a session, as the rrweb events it is made of, in recording order.
 * The events are the parsed JSON of what the browser recorded.
 */
export interface SessionReplayEventsResponse {
  events: JsonObject[];
  /** Passed back to read the page after this one; absent after the last page. */
  nextCursor?: string;
}

export interface SessionVisitsResponse {
  visits: SessionVisitDetail[];
}

/** The page visits of a session that hold activity matching a search, named by their `startTime`. */
export interface SessionVisitMatchesResponse {
  startTimes: string[];
}

/** The most page visits one request loads the details of. */
export const SESSION_VISITS_MAX_PER_REQUEST = 25;

export const emptyWebVitals = (): SessionWebVitals => ({
  lcp: null,
  inp: null,
  cls: null,
  fcp: null,
  ttfb: null,
});

/**
 * Page label used for journeys: the hash route when present, else the URL path, without query
 * or fragment. The summaries and the detail both label a URL with it, checked against
 * `PAGE_PATH_CASES`.
 */
export const toPagePath = (raw: string | null | undefined): string | null => {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed === 'null') {
    return null;
  }
  let path = trimmed;
  const hash = path.indexOf('#');
  if (hash >= 0) {
    const route = path.substring(hash + 1);
    if (route.startsWith('/')) {
      const routeQuery = route.indexOf('?');
      return routeQuery >= 0 ? route.substring(0, routeQuery) : route;
    }
    path = path.substring(0, hash);
  }
  const query = path.indexOf('?');
  if (query >= 0) {
    path = path.substring(0, query);
  }
  const scheme = path.indexOf('://');
  if (scheme >= 0) {
    const slash = path.indexOf('/', scheme + 3);
    path = slash >= 0 ? path.substring(slash) : '/';
  }
  return path === '' ? '/' : path;
};

/**
 * A page of Top pages as the session summaries name it: a route as it is, a URL by its path, as the
 * summaries name a page without a route.
 */
export const summaryPageOf = (page: string): string =>
  page.includes('://') ? (toPagePath(page) ?? page) : page;
