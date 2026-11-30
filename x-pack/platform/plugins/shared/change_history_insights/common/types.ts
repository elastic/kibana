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
}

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
  readonly isDeleted: boolean;
}

/** `null` means the value is missing or expired, which is distinct from zero. */
export interface MetricValue {
  readonly value: number | null;
  readonly perDay: number | null;
}

export interface VersionInsight {
  readonly window: VersionWindow;
  readonly action: string;
  readonly actor: { readonly username: string; readonly fullName?: string };
  readonly changeSummary?: string;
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

export interface ProviderSummary {
  readonly id: string;
  readonly label: string;
  readonly metrics: readonly MetricDefinition[];
  readonly supportsSearch: boolean;
}

export interface ListProvidersResponse {
  readonly providers: readonly ProviderSummary[];
}

export interface ProviderObjectSummary {
  readonly id: string;
  readonly title: string;
}

export interface SearchProviderObjectsResponse {
  readonly objects: readonly ProviderObjectSummary[];
}
