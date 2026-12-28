/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  BaselineComparisonResult,
  BaselineExcludeWindow,
  BaselineReading,
  BaselineSignal,
} from '../../../../common/baseline_comparison';
import { getBandThreshold, getCountFloor } from '../../../utils/stats_utils';
import type { BaselineSettings } from './constants';
import { fillSparseHistory } from './fill_sparse_history';
import { getUnitProfile } from './unit_profiles';

const NUMBER_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const format = (value: number): string => NUMBER_FORMAT.format(value);

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const medianAbsoluteDeviation = (values: readonly number[], center: number): number =>
  median(values.map((value) => Math.abs(value - center)));

const isInsideWindows = (timestamp: number, windows: readonly BaselineExcludeWindow[]): boolean =>
  windows.some(({ from, to }) => timestamp >= from && (to === undefined || timestamp < to));

type MeasuredReading = BaselineReading & { value: number };

const hasFiniteValue = (reading: BaselineReading): reading is MeasuredReading =>
  typeof reading.value === 'number' && Number.isFinite(reading.value);

/** A result for a signal that has no band: the three band numbers are `null`. */
const withoutBand = ({
  comparison,
  samples = 0,
  excludedSamples = 0,
  unitKnown,
  reason,
}: {
  comparison: 'not_compared' | 'warming_up';
  samples?: number;
  excludedSamples?: number;
  unitKnown: boolean;
  reason: string;
}): BaselineComparisonResult => ({
  comparison,
  samples,
  excluded_samples: excludedSamples,
  median: null,
  mad: null,
  threshold: null,
  unit_known: unitKnown,
  reason,
});

/**
 * Compares a breached signal with the normal of its series: the median of the series' recent
 * history plus a band of scaled median absolute deviations, never closer than the unit's minimum
 * delta. How the history is read and the band drawn depends on the signal's unit (see
 * `getUnitProfile`). Pure: the caller reads the history and decides which spans were already in an
 * event (`excludeWindows`) and which minutes the strategy evaluated (`evaluatedMinutes`, used to
 * fill the gaps of a sparse count series). An empty `excludeWindows` or `evaluatedMinutes` means none.
 */
export const compareWithNormal = ({
  signal,
  history,
  excludeWindows,
  evaluatedMinutes,
  settings,
}: {
  signal: BaselineSignal;
  history: readonly BaselineReading[];
  excludeWindows: readonly BaselineExcludeWindow[];
  evaluatedMinutes: readonly number[];
  settings: BaselineSettings;
}): BaselineComparisonResult => {
  const { unit, bucket_start: signalStart } = signal;
  const profile = getUnitProfile(unit);
  const unitKnown = profile.known;

  const notCompared = (reason: string) =>
    withoutBand({ comparison: 'not_compared', unitKnown, reason });

  if (signal.status === 'recovered') {
    return notCompared('A recovered reading is not compared');
  }
  if (signal.status === 'no_data') {
    return notCompared('A reading without data is not compared');
  }
  if (!signal.compare_with_normal) {
    return notCompared('The strategy compares this signal itself');
  }
  if (!hasFiniteValue(signal)) {
    return notCompared('The value is not a number, so it is not compared');
  }
  const { value } = signal;

  // A minute with a reading of any kind is occupied, so the fill never adds a zero beside it.
  const occupiedMinutes = history.map(({ bucket_start: start }) => start);

  const earlier = history.filter(
    (reading): reading is MeasuredReading =>
      reading.bucket_start < signalStart && hasFiniteValue(reading)
  );
  const sameUnit = earlier.filter((reading) => reading.unit === unit);

  if (profile.zero_fill && evaluatedMinutes.length === 0) {
    return withoutBand({
      comparison: 'warming_up',
      unitKnown,
      reason: 'Count history has no evaluated minutes; not compared yet',
    });
  }

  const readings = sameUnit.map(({ bucket_start: start, value: sampleValue }) => ({
    bucket_start: start,
    value: sampleValue,
  }));
  const samples = profile.zero_fill
    ? fillSparseHistory({
        samples: readings,
        occupiedMinutes,
        evaluatedMinutes,
        before: signalStart,
      })
    : readings.map((reading) => ({ ...reading, filled: false }));

  const isOutsideWindows = ({ bucket_start: start }: { bucket_start: number }): boolean =>
    !isInsideWindows(start, excludeWindows);
  const outsideWindows = samples.filter(isOutsideWindows);
  // Real readings left out: other units, and real samples inside a window. A zero the fill added
  // inside a window is not a reading, so it is not counted.
  const excludedSamples =
    earlier.length -
    sameUnit.length +
    samples.filter((sample) => !sample.filled && !isOutsideWindows(sample)).length;

  const newest = outsideWindows
    .sort((a, b) => a.bucket_start - b.bucket_start)
    .slice(Math.max(0, outsideWindows.length - settings.history_buckets));
  const values = newest.map((sample) => sample.value);

  // No values has no median, whatever `min_samples` says.
  if (values.length === 0 || values.length < settings.min_samples) {
    return withoutBand({
      comparison: 'warming_up',
      samples: values.length,
      excludedSamples,
      unitKnown,
      reason: `Only ${format(values.length)} of ${format(settings.min_samples)} samples in the last ${format(settings.history_buckets)} buckets; not compared yet`,
    });
  }

  const center = median(values);
  const mad = medianAbsoluteDeviation(values, center);
  const minDelta = Object.hasOwn(settings.min_delta, unit)
    ? settings.min_delta[unit]
    : settings.min_delta.default;
  const { mad_k: madK } = settings;

  let countFloor: number | undefined;
  let dispersion: number | undefined;
  if (profile.count_floor) {
    const mean = values.reduce((sum, sample) => sum + sample, 0) / values.length;
    const variance = values.reduce((sum, sample) => sum + (sample - mean) ** 2, 0) / values.length;
    ({ floor: countFloor, dispersion } = getCountFloor({
      mean,
      variance,
      noiseK: settings.count_noise_k,
      maxDispersion: settings.max_dispersion,
    }));
  }

  // The band on the scale the profile says; the floor and the count floor are on the raw scale.
  let bandEdge: number;
  if (profile.scale === 'log') {
    // The log is taken on milliseconds, so `ms`, `us` and `s` give the same band for the same
    // series. `log1p` is undefined under -1, so a negative value counts as 0.
    const { to_ms: toMs = 1 } = profile;
    const logs = values.map((sample) => Math.log1p(Math.max(0, sample * toMs)));
    const logCenter = median(logs);
    bandEdge =
      Math.expm1(
        getBandThreshold({
          median: logCenter,
          mad: medianAbsoluteDeviation(logs, logCenter),
          madK,
          minDelta: 0,
        })
      ) / toMs;
  } else {
    bandEdge = getBandThreshold({ median: center, mad, madK, minDelta: 0 });
  }
  const floorEdge = center + minDelta;
  const threshold = Math.max(bandEdge, floorEdge, countFloor ?? Number.NEGATIVE_INFINITY);

  let decided = 'band';
  if (countFloor !== undefined && countFloor === threshold) {
    decided = 'count floor';
  } else if (floorEdge === threshold && floorEdge > bandEdge) {
    decided = 'floor';
  }

  const isAbove = value > threshold;
  const reason = `${format(value)} ${unit} is ${isAbove ? '' : 'not '}above ${format(threshold)} ${unit}; the median is ${format(center)} ${unit} and the ${decided} decided`;

  return {
    comparison: isAbove ? 'above_normal' : 'within_normal',
    samples: values.length,
    excluded_samples: excludedSamples,
    median: center,
    mad,
    threshold,
    ...(profile.scale === 'log' ? { transform: 'log' as const } : {}),
    ...(dispersion !== undefined ? { dispersion } : {}),
    unit_known: unitKnown,
    reason,
  };
};
