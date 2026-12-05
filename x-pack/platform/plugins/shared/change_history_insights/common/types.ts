/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type MetricFormat = 'number' | 'percent' | 'duration_ms';

export interface MetricDefinition {
  readonly id: string;
  readonly label: string;
  readonly format?: MetricFormat;
  readonly computePerDayRate?: boolean;
  readonly lowerIsBetter?: boolean;
  /** Minimum combined raw count of both versions required before a comparison verdict is emitted. */
  readonly minSampleCount?: number;
}

/**
 * `active` versions were live and running, `inactive` versions were live but switched off
 * (for example a disabled rule), and `deleted` marks the zero-length deletion entry.
 */
export type VersionWindowState = 'active' | 'inactive' | 'deleted';

/** The `[from, to)` interval during which one version of an object was live. */
export interface VersionWindow {
  readonly versionId: string;
  readonly sequence?: number;
  /** ISO8601 timestamp, inclusive. */
  readonly from: string;
  /** ISO8601 timestamp, exclusive. For the current version this is the request time. */
  readonly to: string;
  readonly durationMs: number;
  readonly isCurrent: boolean;
  readonly state: VersionWindowState;
}

export type MetricComparisonDirection = 'up' | 'down' | 'flat';
export type MetricComparisonVerdict = 'improved' | 'regressed' | 'changed' | 'no_change';
export type InsufficientDataReason = 'window_too_short' | 'low_sample_count';

/** A metric compared with the same metric on the version's baseline. */
export type MetricComparison =
  | {
      readonly baselineVersionId: string;
      readonly verdict: 'insufficient_data';
      readonly reason: InsufficientDataReason;
    }
  | {
      readonly baselineVersionId: string;
      readonly verdict: MetricComparisonVerdict;
      readonly direction: MetricComparisonDirection;
      readonly percentChange: number;
    };

/** `null` means the value is missing or expired, which is distinct from zero. */
export interface MetricValue {
  readonly value: number | null;
  readonly perDay: number | null;
  readonly comparison?: MetricComparison;
}

export interface VersionFieldChange {
  readonly path: string;
  readonly before?: string;
  readonly after?: string;
}

export interface VersionInsight {
  readonly window: VersionWindow;
  /** The nearest older `active` version, set only on `active` versions that have one. */
  readonly baselineVersionId?: string;
  readonly action: string;
  readonly actor: { readonly username: string; readonly fullName?: string };
  readonly changeSummary?: string;
  /** Capped before/after field diffs between this version and its predecessor, excluding sensitive fields. */
  readonly changes?: readonly VersionFieldChange[];
  /** Keyed by `MetricDefinition.id`. */
  readonly metrics: Readonly<Record<string, MetricValue>>;
}

export interface ObjectInsightsResponse {
  readonly providerId: string;
  readonly objectId: string;
  readonly objectTitle?: string;
  readonly metricDefinitions: readonly MetricDefinition[];
  /** Newest first. */
  readonly versions: readonly VersionInsight[];
  readonly hasMore: boolean;
}
