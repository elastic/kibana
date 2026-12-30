/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExperienceRating } from '../experience_rating';
import type { MobilePlatform } from '../types/applications';
import type { MobileFilterOptions } from '../types/mobile';
import type { MobileSessionEventKind, SessionGeo, SessionsHistogramResponse } from '../sessions';
import type { FreezeKind } from './fields';

export const MOBILE_SESSION_SORT_FIELDS = [
  'start_time',
  'duration_ms',
  'screen_view_count',
  'exception_count',
  'crash_count',
  'http_failed_request_count',
] as const;

export type MobileSessionSortField = (typeof MOBILE_SESSION_SORT_FIELDS)[number];

/** Maximum timeline events returned for a mobile session detail page. */
export const MOBILE_SESSION_TIMELINE_LIMIT = 1_000;

/** All event kinds rendered on the mobile session investigation timeline. */
export const MOBILE_SESSION_TIMELINE_KINDS = [
  'crash',
  'freeze',
  'error',
  'request',
  'screen',
  'tap',
  'log',
] as const;

export type MobileSessionTimelineKind = MobileSessionEventKind | 'crash' | 'freeze';

export type MobileSessionTimelineCounts = Record<MobileSessionTimelineKind, number>;

/** One mobile session summary returned by the mobile Sessions list and detail APIs. */
export interface MobileSessionSummary {
  /** The session's rating, by `mobileExperienceRating`, as the Overview counts its sessions. */
  experience: ExperienceRating;
  sessionId: string;
  serviceName: string;
  startTime: string;
  endTime: string;
  durationMs: number;
  eventCount: number;
  crashCount: number;
  nativeCrashCount: number;
  exceptionCount: number;
  anrCount: number;
  perceivedAnrCount: number;
  hangCount: number;
  coldStartAvgMs: number | null;
  warmStartAvgMs: number | null;
  /** Screen view spans recorded by the SDK (UIViewController or elastic.app.screen.load). */
  screenViewCount: number;
  /** Distinct `app.screen.name` values observed in the session. */
  screenNames: string[];
  tapCount: number;
  httpRequestCount: number;
  failedRequestCount: number;
  httpRequestAvgMs: number | null;
  /** True when the session only recorded background lifecycle or background-only ANR signals. */
  backgroundOnly: boolean;
  platform: MobilePlatform | null;
  environment: string | null;
  /** Remote cluster alias where the session lives, or null for the local cluster. */
  cluster: string | null;
  /** Public base URL of the Kibana that built the summary, when available. */
  kibanaUrl: string | null;
  /** Opt-in user identifier (`user.id` / `user.email` / `user.full_name`), null when unset. */
  user: string | null;
  /** Per-install identifier (`app.installation.id`), used for user counting. */
  installationId: string | null;
  release: string | null;
  buildId: string | null;
  deviceModel: string | null;
  deviceManufacturer: string | null;
  osName: string | null;
  osVersion: string | null;
  connectionType: string | null;
  geo: SessionGeo;
}

/** Counts shown on the mobile Sessions triage tiles. */
export interface MobileSessionListKpiCounts {
  totalSessions: number;
  /** Distinct `app.installation.id` across matching sessions. */
  totalUsers: number;
  sessionsWithCrashes: number;
  /** Sessions with at least one ANR or hang. */
  sessionsWithFreezes: number;
  sessionsWithErrors: number;
  sessionsWithFailedRequests: number;
}

export interface MobileSessionListKpis extends MobileSessionListKpiCounts {
  previous: MobileSessionListKpiCounts | null;
  /**
   * How many of the sessions counted above each rating has, by `mobileExperienceRating`, with the
   * list's duration and background settings but not its issue and rating selection.
   */
  experienceCounts: Record<ExperienceRating, number>;
  /** Background-only sessions hidden by the default filter in the current scope. */
  backgroundOnlyHidden: number;
}

export interface MobileSessionListResponse {
  sessions: MobileSessionSummary[];
  environments: string[];
  total: number;
  page: number;
  perPage: number;
  filterOptions: MobileFilterOptions;
  kpis: MobileSessionListKpis;
  isPartial: boolean;
}

export type MobileSessionsHistogramResponse = SessionsHistogramResponse;

/** One chronological event on a mobile session's investigation timeline. */
export interface MobileSessionTimelineEvent {
  kind: MobileSessionTimelineKind;
  name: string;
  /** Occurrence timestamp (ISO 8601); for delayed crashes, when the crash happened. */
  timestamp: string;
  /** When the SDK exported the event (ISO 8601), populated when later than occurrence time. */
  reportedAt: string | null;
  /** Milliseconds since the session's `startTime`. */
  offsetMs: number;
  /** Active screen (`app.screen.name`), when known. */
  page: string | null;
  detail: string | null;
  stacktrace: string | null;
  traceId: string | null;
  spanId: string | null;
  statusCode: number | null;
  durationMs: number | null;
  failed: boolean;
  severity: string | null;
  freezeKind: FreezeKind | null;
  thresholdMs: number | null;
  fatal: boolean | null;
  /** Backend spans in this request's distributed trace, when counted. */
  backendSpanCount?: number;
  /** Whether APM can open this trace directly. */
  openableInApm?: boolean;
  /** Span indices for Discover fallback when APM cannot open the trace. */
  traceIndices?: string | null;
}

export interface MobileSessionDetailResponse {
  session: MobileSessionSummary;
  events: MobileSessionTimelineEvent[];
  eventsTruncated: boolean;
  counts: MobileSessionTimelineCounts;
  delayedCrashCount: number;
  isPartial: boolean;
}
