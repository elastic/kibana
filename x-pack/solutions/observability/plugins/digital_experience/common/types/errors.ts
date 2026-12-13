/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** How many buckets the time range is split into for each group's histogram. */
export const JS_ERROR_HISTOGRAM_BUCKETS = 24;

export interface JsErrorMetrics {
  total: number;
  groups: number;
  sessions: number;
  pageViews: number;
}

export interface JsErrorSummary {
  current: JsErrorMetrics;
  previous: JsErrorMetrics;
  /** Includes groups outside the table's row limit. */
  histogram: number[];
}

export interface JsErrorDetails {
  browsers: Array<{ name: string; count: number }>;
  sampleSessions: Array<{
    sessionId: string;
    browser: string | null;
    lastSeen: string;
    count: number;
  }>;
}

/**
 * The JS errors of one type and stack trace, as a fingerprint reads them: the same bug thrown from
 * another build or browser is one group, whose line numbers, bundle hashes or trace format differ.
 */
export interface JsErrorGroup {
  /** The group's key (`jsErrorFingerprint`), stable across builds and browsers. */
  fingerprint: string;
  /** The latest error's type, `null` when the errors have none. */
  type: string | null;
  /** The latest error's stack trace, as it was thrown; `null` when the errors have none. */
  stacktrace: string | null;
  /** The message of the latest error, `null` without one. */
  message: string | null;
  count: number;
  /** Impact metrics are omitted on the compact Overview panel. */
  sessions?: number;
  previousCount?: number;
  /** ISO time of the latest error, `null` without one. */
  lastSeen: string | null;
  /**
   * The errors per bucket over `histogramRange`, `JS_ERROR_HISTOGRAM_BUCKETS` equal ones from its
   * start to its end.
   */
  histogram: number[];
}

/** The Errors tab of one EDOT Browser application over the time range and environment. */
export interface ApplicationErrorsResponse {
  serviceName: string;
  summary?: JsErrorSummary;
  /** Grouped by fingerprint (type and stack trace frames), by count, descending; up to `ERROR_GROUPS_ROWS`. */
  errors: JsErrorGroup[];
  /** Whether less frequent groups were left out of `errors`. */
  hasMoreErrors: boolean;
  /** The environments of the application, whatever the `environment` filter, for the picker. */
  environments: string[];
  /** The ISO time range that each group's `histogram` is split into buckets of. */
  histogramRange: { start: string; end: string };
}
