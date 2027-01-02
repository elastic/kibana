/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExperienceCounts } from '../experience_score';
import type { HangDurationBin } from '../mobile/freezes';
import type { MobileFilterName } from '../mobile/mobile_filters';
import type { FacetBucket, SessionTimelineEvent } from '../sessions';
import type {
  ComparedValue,
  HistogramBuckets,
  MobileFramework,
  MobilePlatform,
} from './applications';

/** A release's totals over the time range; `OTHER_RELEASE_KEY` for "Other". */
export interface MobileReleaseRow {
  release: string;
  isOther: boolean;
  sessions: number;
  users: number;
  /** Share of sessions with a crash, 0 to 1; `null` below the session floor. */
  crashRate: number | null;
  /** Exceptions per session; `null` below the session floor. */
  errorRate: number | null;
  /**
   * Whether the release has sessions on a platform whose SDK reported a freeze of its kind (an ANR
   * on Android, a hang on iOS) in the range or `FREEZE_REPORTS_LOOKBACK_MS` before its end; `null`
   * when that couldn't be read, so the rest of the release's health still shows.
   */
  freezesReported: boolean | null;
  /**
   * Share of the sessions on those platforms with an ANR or a hang, 0 to 1; `null` below the
   * session floor, or without `freezesReported`, as the SDKs may not detect freezes.
   */
  freezeRate: number | null;
  /** Average cold start in milliseconds; `null` without cold starts. */
  coldStart: number | null;
  coldStarts: number;
}

export interface MobileReleasePoint {
  /** Start of the bucket, in epoch milliseconds. */
  timestamp: number;
  sessions: number;
  /** Share of sessions with a crash in the bucket, 0 to 1; `null` below `MIN_BUCKET_SESSIONS`. */
  crashRate: number | null;
  /** Exceptions per session in the bucket; `null` below `MIN_BUCKET_SESSIONS`. */
  errorRate: number | null;
}

export interface MobileReleaseSeries {
  release: string;
  isOther: boolean;
  points: MobileReleasePoint[];
}

export interface MobileReleaseMarker {
  release: string;
  /** Epoch milliseconds. */
  firstSeen: number;
}

/** The release health of a mobile application. */
export interface MobileReleasesResponse {
  histogram: HistogramBuckets;
  /**
   * The included releases of the release filter; without any, the top releases by sessions, then
   * "Other" when more have data.
   */
  releases: MobileReleaseRow[];
  series: MobileReleaseSeries[];
  /** The top releases first seen in the time range. */
  markers: MobileReleaseMarker[];
}

/** The average duration of one start type and the starts it averages. */
export interface AppStartValue {
  /** Milliseconds; `null` without starts. */
  avg: number | null;
  count: number;
}

/** An average app start in milliseconds against the previous period, with the starts of each. */
export interface ComparedAppStart extends ComparedValue {
  count: number;
  previousCount: number;
}

export interface MobileAppStartPoint {
  /** Start of the bucket, in epoch milliseconds. */
  timestamp: number;
  cold: AppStartValue;
  warm: AppStartValue;
}

/** The cold and warm starts of a mobile application over the time range. */
export interface MobileAppStartsResponse {
  histogram: HistogramBuckets;
  /** One per bucket, with a `null` average where the bucket has no starts of that type. */
  points: MobileAppStartPoint[];
}

export interface MobileCrashRatePoint {
  /** Start of the bucket, in epoch milliseconds. */
  timestamp: number;
  sessions: number;
  crashedSessions: number;
  /** Share of sessions with a crash in the bucket, 0 to 1; `null` without sessions. */
  crashRate: number | null;
}

/** The crash rate of a mobile application over the time range, for the Stability section. */
export interface MobileCrashRateResponse {
  histogram: HistogramBuckets;
  /** One per bucket, with a `null` crash rate where the bucket has no sessions. */
  points: MobileCrashRatePoint[];
}

export interface MobileViewUsage {
  screen: string;
  loads: number;
  users: number;
}

export interface MobileViewErrors {
  screen: string;
  errors: number;
  loads: number;
  /** Errors ÷ loads of the screen; `null` when the screen has no loads. */
  errorRate: number | null;
}

export interface MobileViewLoadTime {
  screen: string;
  loads: number;
  averageLoadTimeMs: number;
}

export interface MobileViewCrashes {
  screen: string;
  crashes: number;
}

/** The tables of the Views section, each its top screens. */
/** A table of the Views section, by its key in `MobileViewsResponse`. */
export type MobileViewsTable = 'byUsage' | 'byErrors' | 'slowest' | 'crashes';

export interface MobileViewsResponse {
  byUsage: MobileViewUsage[];
  byErrors: MobileViewErrors[];
  slowest: MobileViewLoadTime[];
  crashes: MobileViewCrashes[];
  /** The tables whose query failed, empty above; the section fails only when all four do. */
  failedTables: MobileViewsTable[];
  /** Whether the user can read only some of the OTel logs and traces indices the tables read. */
  isPartial: boolean;
}

export interface MobileRenderingPoint {
  /** Start of the bucket, in epoch milliseconds. */
  timestamp: number;
  /** Screen visits that sent frame data. */
  visits: number;
  /** Share of those visits with a frozen frame, 0 to 1; `null` without visits. */
  frozenVisitRate: number | null;
  /** Share of their frames that were slow, 0 to 1; `null` without frames. */
  slowFrameRate: number | null;
}

/** The rendering quality of screen visits over the time range. */
export interface MobileRenderingResponse {
  histogram: HistogramBuckets;
  /** One per bucket, with `null` rates where the bucket has no frame data. */
  points: MobileRenderingPoint[];
  /** Whether the user can read only some of the OTel logs indices the rendering events are in. */
  isPartial: boolean;
}

/** The freezes of one bucket, by kind: ANRs come from EDOT Android, hangs from EDOT iOS. */
export interface MobileFreezesPoint {
  /** Start of the bucket, in epoch milliseconds. */
  timestamp: number;
  anr: number;
  hang: number;
}

/** The ANRs and hangs of a mobile application over the time range. */
export interface MobileFreezesResponse {
  histogram: HistogramBuckets;
  /** One per bucket, empty buckets included; none without freezes. */
  points: MobileFreezesPoint[];
  /** The freezes of the whole range, the sum of the points. */
  totals: { anr: number; hang: number };
}

/** A day's Android users and those with a user-perceived ANR. */
export interface MobileAnrRatePoint {
  /** Start of the day, in epoch milliseconds. */
  timestamp: number;
  users: number;
  anrUsers: number;
  /** `anrUsers` over `users`, null without users. */
  rate: number | null;
}

/**
 * The ANR rate of an Android device model: per day and averaged when the ANR rate is daily, over
 * the range otherwise.
 */
export interface MobileDeviceAnrRate {
  model: string;
  /** The average daily users when daily, rounded. */
  users: number;
  /** The average daily users with a user-perceived ANR when daily, rounded. */
  anrUsers: number;
  /** When daily, the average of the days with `MIN_DAY_USERS`; else null below `MIN_RANGE_USERS`. */
  rate: number | null;
}

/** The freeze rates of a mobile application over the time range, each platform on its own. */
export interface MobileFreezeRatesResponse {
  /** The Android user-perceived ANR rate, as Google Play computes it. */
  anr: {
    /** Whether the application has Android users in the range. */
    hasUsers: boolean;
    /**
     * Whether the application reported an ANR in the range or `FREEZE_REPORTS_LOOKBACK_MS` before
     * its end; without one, the rate and the points are left out, as its SDK may not detect ANRs.
     */
    isReported: boolean;
    /** Per day, as Google Play's rate, for ranges of at least `MIN_DAILY_ANR_RANGE_MS`. */
    isDaily: boolean;
    histogram: HistogramBuckets;
    /** One per day with `MIN_DAY_USERS`; none for a range under `MIN_DAILY_ANR_RANGE_MS`. */
    points: MobileAnrRatePoint[];
    /**
     * The average of the points of the days whole in the range, or the range's when not daily; null
     * without users or a report.
     */
    rate: number | null;
  };
  /** The iOS users and sessions, and the shares of them with a hang. */
  hang: {
    /** As `anr.isReported`, of a hang; without one, the rates are null. */
    isReported: boolean;
    users: number;
    sessions: number;
    /** Share of the iOS users with a hang, null without users or a report. */
    userRate: number | null;
    /** Share of the iOS sessions with a hang, null without sessions or a report. */
    sessionRate: number | null;
  };
  /** The Android device models with the most users, the most first; none without a report. */
  devices: MobileDeviceAnrRate[];
  /** The hangs that report their duration, per `HANG_DURATION_BINS` bin, every bin included. */
  hangDurations: Array<{ bin: HangDurationBin; hangs: number }>;
  /** The hang thresholds the SDKs reported, in milliseconds, lowest first. */
  hangThresholds: number[];
}

/**
 * The values of each mobile filter in the time range with their count, narrowed by the other
 * filters but not by its own, so its other values stay selectable. Releases newest first, the
 * others most counted first.
 */
export type MobileFilterOptions = Record<MobileFilterName, FacetBucket[]>;

/** The filter options of a mobile application's page, counted in sessions. */
export interface MobileFilterOptionsResponse {
  options: MobileFilterOptions;
}

/** The KPI row of a mobile application's page, each value against the previous period. */
export interface MobileKpisResponse {
  /** Whether the application has mobile data in the time range and filters. */
  hasData: boolean;
  /** Whether the user can't read every OTel index, so the values may be missing some data. */
  isPartial: boolean;
  sessions: ComparedValue;
  users: ComparedValue;
  /** Share of sessions with a crash, 0 to 1; `null` without sessions. */
  crashRate: ComparedValue;
  /** Share of sessions without a crash, 0 to 1; `null` without sessions. */
  crashFreeSessions: ComparedValue;
  /** Share of installations without a crash, 0 to 1; `null` without installations. */
  crashFreeUsers: ComparedValue;
  /** The Session Apdex of the sessions, 0 to 1; `null` without sessions. */
  experienceScore: ComparedValue;
  /** The sessions of each rating in the time range. */
  experienceCounts: ExperienceCounts;
  /** Exceptions per session. */
  errorRate: ComparedValue;
  /** Share of HTTP requests with a known outcome that failed, 0 to 1; `null` without requests. */
  failedHttpRequests: ComparedValue;
  /** Mean HTTP request duration in milliseconds; `null` without timed requests. */
  requestLatency: ComparedValue;
  coldStart: ComparedAppStart;
  warmStart: ComparedAppStart;
  /** The platforms in the time range, whatever the filters, sorted. */
  platforms: MobilePlatform[];
  /** Whatever the filters; `null` for a native app. */
  framework: MobileFramework | null;
  /** Environments in the time range, whatever the environment filter. */
  environments: string[];
}

/** When a crash group first or last crashed, and on which release. */
export interface CrashGroupSeen {
  /** ISO 8601. */
  time: string;
  release: string | null;
}

/** Crashes that share a fingerprint: the same crash, whatever build or launch reported it. */
export interface MobileCrashGroup {
  fingerprint: string;
  type: string | null;
  /** The latest crash's. */
  message: string | null;
  /** A freeze group's first frame, which its message, only a duration, can't tell; `null` for crashes. */
  topFrame: string | null;
  /** Installations that crashed, so a device stuck in a crash loop counts once. */
  users: number;
  events: number;
  sessions: number;
  /** The first crash in the lookback, of the environment and OS filter alone, which reaches back past a shorter range. */
  firstSeen: CrashGroupSeen;
  /** The last crash in the range and filters. */
  lastSeen: CrashGroupSeen;
  /** The newest release, when no older release crashed this way in the lookback; `null` otherwise. */
  newInRelease: string | null;
  /** Whether it's a React Native JavaScript error rather than a native crash. */
  isJavascript: boolean;
}

export interface MobileCrashGroupsResponse {
  /** Most affected users first. */
  crashGroups: MobileCrashGroup[];
  /**
   * The values of each filter that crashed in the range, with their crashes: the release and OS
   * those that crashed, as the tab's filters read them.
   */
  filterOptions: MobileFilterOptions;
  /** The environments that crashed in the range, whatever the environment filter. */
  environments: string[];
  /**
   * Whether the user can't read every OTel logs and traces index, so crashes may be missing and
   * the newest release, which marks groups new, may be wrong.
   */
  isPartial: boolean;
}

/** The most frequent values, and how many crashes had any other or none. */
export interface CrashBreakdown {
  top: FacetBucket[];
  other: number;
}

export interface MobileCrash {
  /** ISO 8601, when it happened rather than when the next launch sent it. */
  time: string;
  /** ISO 8601, when the SDK sent it: EDOT iOS sends a crash on the next launch. */
  reportedAt: string;
  type: string | null;
  message: string | null;
  stacktrace: string | null;
  /** The release that crashed, an EDOT iOS report's own. */
  release: string | null;
  osVersion: string | null;
  deviceModel: string | null;
  sessionId: string | null;
  /** Remote cluster alias when the crash summary came from cross-cluster search; omitted for local. */
  cluster?: string | null;
  /** Of a freeze, in milliseconds: how long the main thread was blocked. */
  durationMs: number | null;
  /** Of a freeze, in milliseconds: how long a block takes for the SDK to report it. */
  thresholdMs: number | null;
  /** Of a freeze: whether the app was killed during it. */
  fatal: boolean | null;
}

/** Where the latest crash sits in its session's replay recording, when one exists. */
export interface MobileCrashReplay {
  /** Milliseconds from the start of the recording to the crash. */
  offsetMs: number;
  /** Remote cluster alias when the recording lives on a remote cluster. */
  cluster?: string;
}

export interface MobileCrashGroupDetailResponse {
  /** `null` when the group has no crash in the range and filters. */
  latestCrash: MobileCrash | null;
  releases: CrashBreakdown;
  osVersions: CrashBreakdown;
  deviceModels: CrashBreakdown;
  /** The latest crash's session up to the crash, oldest first; empty without a session. */
  beforeCrash: SessionTimelineEvent[];
  /** Replay context of the latest crash's session, when a recording exists. */
  replay?: MobileCrashReplay;
  /** Whether the user can't read every OTel logs and traces index, so events may be missing. */
  isPartial: boolean;
}
