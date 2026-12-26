/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import dateMath from '@kbn/datemath';
import { ENTITY_ANALYTICS_DEFAULT_TIMERANGE_TO } from '../components/home/constants';
import { TIME_RANGE_OPTIONS, type TimeRange } from '../components/home/queries/time_range';

/** Each time range has its own scope, so flyouts from the table read alerts over the range it shows. */
export const getEntityAnalyticsNewHomeScopeId = (timeRange: TimeRange): string =>
  `entity-analytics-new-entities-table-${timeRange}`;

/** The Overview page's own scopes, one per time range, so its flyouts read the range it shows. */
export const getEntityAnalyticsOverviewScopeId = (timeRange: TimeRange): string =>
  `entity-analytics-overview-${timeRange}`;

/** A relative or absolute `{ from, to }` window, in datemath strings. */
export interface ScopeTimeRange {
  from: string;
  to: string;
}

/** {@link ScopeTimeRange} resolved to epoch milliseconds, for APIs that take numeric bounds. */
export interface ScopeTimeRangeMs {
  from: number;
  to: number;
}

/**
 * Scopes whose opener pins the WHOLE entity flyout (observed data, anomalies, highlights, graph,
 * alerts) to a window: the new Entity Analytics home and Overview page selections. Flyout sections look their
 * `scopeId` up here with {@link getScopeFlyoutTimeRange} and fall back to their own default
 * (Kibana global time, `now-30d`, ...) when it is not pinned.
 */
export const SCOPE_FLYOUT_TIME_RANGES: Readonly<Record<string, ScopeTimeRange>> =
  Object.fromEntries(
    TIME_RANGE_OPTIONS.flatMap((timeRange) => {
      const range = { from: `now-${timeRange}`, to: ENTITY_ANALYTICS_DEFAULT_TIMERANGE_TO };
      return [
        [getEntityAnalyticsNewHomeScopeId(timeRange), range],
        [getEntityAnalyticsOverviewScopeId(timeRange), range],
      ];
    })
  );

/** Returns the flyout-level time range pinned by `scopeId`, if any. */
export const getScopeFlyoutTimeRange = (scopeId?: string): ScopeTimeRange | undefined =>
  scopeId ? SCOPE_FLYOUT_TIME_RANGES[scopeId] : undefined;

/**
 * {@link getScopeFlyoutTimeRange} resolved to epoch milliseconds (`to` rounded up). Resolves "now"
 * at call time, so memoise the result where it feeds a query key.
 */
export const getScopeFlyoutTimeRangeMs = (scopeId?: string): ScopeTimeRangeMs | undefined => {
  const timeRange = getScopeFlyoutTimeRange(scopeId);
  if (!timeRange) return undefined;
  const from = dateMath.parse(timeRange.from);
  const to = dateMath.parse(timeRange.to, { roundUp: true });
  if (!from?.isValid() || !to?.isValid()) return undefined;
  return { from: from.valueOf(), to: to.valueOf() };
};

/** A look-back length parsed from a relative `from`, e.g. `now-7d` is `{ amount: 7, unit: 'days' }`. */
export interface ScopeLookback {
  amount: number;
  unit: 'hours' | 'days';
}

const RELATIVE_LOOKBACK_REGEX = /^now-(\d+)([hd])$/;

/** Returns the look-back length pinned by `scopeId`, if its range starts at `now-<n>h` or `now-<n>d`. */
export const getScopeFlyoutLookback = (scopeId?: string): ScopeLookback | undefined => {
  const match = RELATIVE_LOOKBACK_REGEX.exec(getScopeFlyoutTimeRange(scopeId)?.from ?? '');
  if (!match) return undefined;
  const [, amount, unit] = match;
  return { amount: Number(amount), unit: unit === 'h' ? 'hours' : 'days' };
};
