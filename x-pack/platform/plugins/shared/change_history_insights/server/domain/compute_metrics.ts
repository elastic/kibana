/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MetricDefinition, MetricValue, VersionWindow } from '../../common';
import { MIN_DURATION_FOR_RATE_MS, MS_PER_DAY } from '../../common';

export const computeMetrics = (
  definitions: readonly MetricDefinition[],
  window: VersionWindow,
  rawValues: Readonly<Record<string, number | null>> | undefined,
  minDurationForRateMs: number = MIN_DURATION_FOR_RATE_MS
): Readonly<Record<string, MetricValue>> =>
  Object.fromEntries(
    definitions.map(({ id, computePerDayRate }) => {
      const raw = rawValues?.[id];
      const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
      const hasRate =
        computePerDayRate === true &&
        window.state === 'active' &&
        value !== null &&
        window.durationMs >= minDurationForRateMs;
      const perDay = hasRate ? value / (window.durationMs / MS_PER_DAY) : null;
      return [id, { value, perDay }];
    })
  );
