/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertEventStatus } from '@kbn/alerting-v2-schemas';
import type { z } from '@kbn/zod/v4';
import type { detectionSignalReadingSchema } from './detection_signal';

/**
 * How a signal compares with the normal of its series:
 * - `warming_up`: too little history to say what is normal.
 * - `above_normal`: the value is over the series' threshold.
 * - `within_normal`: the value is at or under the threshold.
 * - `not_compared`: the signal is not a candidate for a comparison, such as a recovered one.
 */
export const BASELINE_COMPARISONS = [
  'warming_up',
  'above_normal',
  'within_normal',
  'not_compared',
] as const;

export type BaselineComparison = (typeof BASELINE_COMPARISONS)[number];

/**
 * What the comparison reads from one history reading: when it was, what was measured, in which
 * unit, and its status. Picked from the reading schema, so a change there reaches this type.
 */
export type BaselineReading = Pick<
  z.infer<typeof detectionSignalReadingSchema>,
  'bucket_start' | 'value' | 'unit'
> & {
  status: AlertEventStatus;
};

/** The signal being compared: a history reading that also says whether it is to be compared. */
export type BaselineSignal = BaselineReading &
  Pick<z.infer<typeof detectionSignalReadingSchema>, 'compare_with_normal'>;

/**
 * A span in which the series was already in an event, in epoch milliseconds, `from` included and
 * `to` excluded; open-ended without `to`. Readings inside it are left out of the normal, so an
 * incident does not become what is normal.
 */
export interface BaselineExcludeWindow {
  from: number;
  to?: number;
}

/** The verdict of `compareWithNormal` and the numbers behind it. */
export interface BaselineComparisonResult {
  comparison: BaselineComparison;
  /** History readings the band was computed from, after exclusions and the history limit. */
  samples: number;
  /** Real readings left out because of their unit or an excluded window, each counted once. */
  excluded_samples: number;
  /** Raw median of the samples; `null` when no band was computed. */
  median: number | null;
  /** Raw median absolute deviation of the samples; `null` when no band was computed. */
  mad: number | null;
  /** The value a reading must exceed to be above normal, on the raw scale; `null` as above. */
  threshold: number | null;
  /** Set when the band was computed on a transformed scale. */
  transform?: 'log';
  /** Variance-to-mean ratio used by the count floor; set only for units that have one. */
  dispersion?: number;
  /** Whether the signal's unit is in the unit table, or fell back to the generic profile. */
  unit_known: boolean;
  /** Plain-text explanation, shown in the activity log. */
  reason: string;
}
