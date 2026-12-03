/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MetricDefinition } from '@kbn/significant-events-schema';
import { SYMPTOM_METRICS_SETTINGS as S } from './constants';
import { binomialUpperTail, mad, median, poissonLowerTail } from './stats';

const MINUTE = 60_000;

/** One minute of a series: the rule's value, or null when the rule ran and wrote no row for it. */
export interface Point {
  minute: number;
  value: number | null;
}

export type Check = 'error_ratio' | 'latency' | 'silence' | 'band';

export interface Judgement {
  minute: number;
  status: 'breached' | 'recovered' | 'no_data';
  value?: number;
  check: Check;
  details: Record<string, number | string | boolean | null>;
}

export interface SeriesToJudge {
  definition: MetricDefinition;
  /** Ascending, one point per minute the rule ran, covering the normal period and the window. */
  points: Point[];
  /** The request series that pairs with an error or latency series, on the same minutes. */
  pair?: Point[];
  /** Minutes to judge, `[from, to)`. */
  window: { from: number; to: number };
}

/** Which check a definition gets: the health check specs where they apply, else the band. */
export const checkFor = (definition: MetricDefinition, hasPair: boolean): Check => {
  if (definition.symptom_class === 'errors' && definition.ratio_of && hasPair) return 'error_ratio';
  if (definition.symptom_class === 'latency' && definition.read.recipe === 'percentile' && hasPair)
    return 'latency';
  if (definition.symptom_class === 'traffic' && definition.unit_class === 'count') return 'silence';
  return 'band';
};

const perMinuteCount = (definition: MetricDefinition, value: number): number =>
  definition.unit === 'count_per_s' ? value * 60 : value;

const valueAt = (
  points: Map<number, number | null>,
  minute: number,
  zeroFill: boolean
): number | null | undefined => {
  if (!points.has(minute)) return undefined;
  const value = points.get(minute) ?? null;
  return value === null && zeroFill ? 0 : value;
};

const history = (
  points: Map<number, number | null>,
  minute: number,
  zeroFill: boolean
): number[] => {
  const values: number[] = [];
  for (let at = minute - S.normal_minutes * MINUTE; at < minute; at += MINUTE) {
    const value = valueAt(points, at, zeroFill);
    if (typeof value === 'number' && Number.isFinite(value)) values.push(value);
  }
  return values;
};

/** Held: the test passed in at least `hold_needed` of the last `hold_minutes` minutes. */
const held = (passed: Map<number, boolean>, minute: number): boolean => {
  let count = 0;
  for (let i = 0; i < S.hold_minutes; i++) if (passed.get(minute - i * MINUTE)) count += 1;
  return count >= S.hold_needed;
};

const errorTest = (errors: number, requests: number, normal: number) => {
  const ratio = requests > 0 ? errors / requests : 0;
  const pValue = binomialUpperTail(errors, requests, normal);
  return {
    ratio,
    pValue,
    passes:
      pValue < S.error_p_value && errors >= S.min_errors && ratio - normal >= S.min_error_effect,
  };
};

const judgeErrors = (series: SeriesToJudge): Judgement[] => {
  const { definition } = series;
  const errors = new Map(series.points.map(({ minute, value }) => [minute, value]));
  const requests = new Map((series.pair ?? []).map(({ minute, value }) => [minute, value]));
  const counts = (minute: number) => {
    const e = valueAt(errors, minute, true);
    const n = valueAt(requests, minute, false);
    if (n === undefined || n === null) return undefined;
    return { e: perMinuteCount(definition, e ?? 0), n: perMinuteCount(definition, n) };
  };
  const passed = new Map<number, boolean>();
  const out: Judgement[] = [];
  const first = series.window.from - (S.hold_minutes - 1) * MINUTE;
  for (let minute = first; minute < series.window.to; minute += MINUTE) {
    const now = counts(minute);
    if (!now) {
      if (minute >= series.window.from)
        out.push({
          minute,
          status: 'no_data',
          check: 'error_ratio',
          details: { reason: 'no request row' },
        });
      continue;
    }
    let sumE = 0;
    let sumN = 0;
    for (let at = minute - S.normal_minutes * MINUTE; at < minute; at += MINUTE) {
      const past = counts(at);
      if (past) {
        sumE += past.e;
        sumN += past.n;
      }
    }
    const normal = Math.max(S.normal_error_floor, sumN > 0 ? sumE / sumN : 0);
    const oneMinute = errorTest(now.e, now.n, normal);
    let poolE = 0;
    let poolN = 0;
    for (let i = 0; i < S.error_pool_minutes; i++) {
      const past = counts(minute - i * MINUTE);
      if (past) {
        poolE += past.e;
        poolN += past.n;
      }
    }
    const pooled = errorTest(poolE, poolN, normal);
    passed.set(minute, oneMinute.passes || pooled.passes);
    if (minute < series.window.from) continue;
    out.push({
      minute,
      status: held(passed, minute) ? 'breached' : 'recovered',
      value: oneMinute.ratio,
      check: 'error_ratio',
      details: {
        errors: Math.round(now.e),
        requests: Math.round(now.n),
        normal_rate: normal,
        p_value: Math.min(oneMinute.pValue, pooled.pValue),
        fired_window: oneMinute.passes ? '1m' : pooled.passes ? `${S.error_pool_minutes}m` : 'none',
      },
    });
  }
  return out;
};

const judgeLatency = (series: SeriesToJudge): Judgement[] => {
  const { definition } = series;
  const stat = new Map(series.points.map(({ minute, value }) => [minute, value]));
  const samples = new Map((series.pair ?? []).map(({ minute, value }) => [minute, value]));
  const usable = (minute: number): number | undefined => {
    const n = valueAt(samples, minute, false);
    const v = valueAt(stat, minute, false);
    if (typeof n !== 'number' || typeof v !== 'number') return undefined;
    return perMinuteCount({ ...definition, unit: 'count_per_s' }, n) >= S.min_p95_samples
      ? v
      : undefined;
  };
  const passed = new Map<number, boolean>();
  const out: Judgement[] = [];
  for (
    let minute = series.window.from - (S.hold_minutes - 1) * MINUTE;
    minute < series.window.to;
    minute += MINUTE
  ) {
    const value = usable(minute);
    const past: number[] = [];
    for (let at = minute - S.normal_minutes * MINUTE; at < minute; at += MINUTE) {
      const v = usable(at);
      if (v !== undefined) past.push(v);
    }
    const trigger = past.length > 0 ? S.latency_trigger_factor * median(past) : NaN;
    passed.set(minute, value !== undefined && Number.isFinite(trigger) && value > trigger);
    if (minute < series.window.from) continue;
    if (value === undefined) {
      out.push({
        minute,
        status: 'no_data',
        check: 'latency',
        details: { reason: `fewer than ${S.min_p95_samples} samples or no row` },
      });
      continue;
    }
    out.push({
      minute,
      status: held(passed, minute) ? 'breached' : 'recovered',
      value,
      check: 'latency',
      details: {
        statistic: `p${definition.read.percentile ?? 95}`,
        trigger: Number.isFinite(trigger) ? trigger : null,
      },
    });
  }
  return out;
};

const judgeSilence = (series: SeriesToJudge): Judgement[] => {
  const { definition } = series;
  const points = new Map(series.points.map(({ minute, value }) => [minute, value]));
  const out: Judgement[] = [];
  for (let minute = series.window.from; minute < series.window.to; minute += MINUTE) {
    const current = valueAt(points, minute, false);
    if (current === undefined) {
      out.push({
        minute,
        status: 'no_data',
        check: 'silence',
        details: { reason: 'the rule did not run' },
      });
      continue;
    }
    let present = 0;
    let observed = 0;
    let total = 0;
    for (let at = minute - S.normal_minutes * MINUTE; at < minute; at += MINUTE) {
      const value = valueAt(points, at, false);
      if (value === undefined) continue;
      observed += 1;
      if (typeof value === 'number' && value > 0) {
        present += 1;
        total += perMinuteCount(definition, value);
      }
    }
    const steady =
      observed >= S.silence_min_history_minutes &&
      present / Math.max(1, observed) >= S.silence_min_presence;
    const lambda = present > 0 ? total / present : 0;
    let silent = false;
    let pValue = 1;
    // A row with 0 is silence at once; a minute without a row counts only after a full window of them,
    // since one missing minute is often a rate with too few samples, not a stop (#2101: a gap is no failure).
    const absentFor = (width: number) =>
      Array.from({ length: width }, (_, i) => valueAt(points, minute - i * MINUTE, false)).every(
        (value) => value === null
      );
    const fullAbsence = absentFor(S.silence_max_window_minutes);
    for (let width = 1; steady && width <= S.silence_max_window_minutes; width++) {
      let k = 0;
      let measured = 0;
      for (let i = 0; i < width; i++) {
        const value = valueAt(points, minute - i * MINUTE, false);
        if (typeof value === 'number') {
          k += perMinuteCount(definition, value);
          measured += 1;
        }
      }
      if (measured < width && !(fullAbsence && width === S.silence_max_window_minutes)) continue;
      const p = poissonLowerTail(k, lambda * width);
      pValue = Math.min(pValue, p);
      if (k <= (1 - S.silence_drop) * lambda * width && p < S.silence_p_value) silent = true;
    }
    if (current === null && !silent) {
      out.push({
        minute,
        status: 'no_data',
        check: 'silence',
        details: { reason: 'no row for this series' },
      });
      continue;
    }
    out.push({
      minute,
      status: silent ? 'breached' : 'recovered',
      value: perMinuteCount(definition, current ?? 0),
      check: 'silence',
      details: {
        expected_per_minute: lambda,
        history_minutes: observed,
        presence: observed ? present / observed : 0,
        p_value: pValue,
        steady,
      },
    });
  }
  return out;
};

const bandFloor = (definition: MetricDefinition, center: number): number => {
  switch (definition.unit_class) {
    case 'count':
      return Math.max(3, Math.sqrt(Math.abs(center) + 1));
    case 'ratio':
      return definition.unit === 'percent' ? S.band_ratio_floor * 100 : S.band_ratio_floor;
    default:
      return S.band_relative_floor * Math.abs(center);
  }
};

const judgeBand = (series: SeriesToJudge): Judgement[] => {
  const { definition } = series;
  const points = new Map(series.points.map(({ minute, value }) => [minute, value]));
  const unusual = new Map<number, boolean>();
  const strong = new Map<number, boolean>();
  const out: Judgement[] = [];
  for (
    let minute = series.window.from - (S.hold_minutes - 1) * MINUTE;
    minute < series.window.to;
    minute += MINUTE
  ) {
    const value = valueAt(points, minute, definition.zero_fill);
    const past = history(points, minute, definition.zero_fill);
    let z = 0;
    let center = NaN;
    if (typeof value === 'number' && past.length >= S.band_min_history_minutes) {
      center = median(past);
      const spread = 1.4826 * mad(past);
      const delta = value - center;
      const floor = bandFloor(definition, center);
      const scaled = spread > 0 ? delta / spread : delta === 0 ? 0 : Math.sign(delta) * Infinity;
      const big = Math.abs(delta) >= floor;
      const up = definition.direction !== 'lower_is_worse' && scaled > S.band_z && big;
      const down = definition.direction !== 'higher_is_worse' && scaled < -S.band_z && big;
      z = scaled;
      unusual.set(minute, up || down);
      strong.set(
        minute,
        (up || down) && Math.abs(scaled) > 2 * S.band_z && Math.abs(delta) >= 2 * floor
      );
    }
    if (minute < series.window.from) continue;
    if (typeof value !== 'number') {
      out.push({
        minute,
        status: 'no_data',
        check: 'band',
        details: { reason: value === null ? 'no row for this series' : 'the rule did not run' },
      });
      continue;
    }
    if (!Number.isFinite(center)) {
      out.push({
        minute,
        status: 'recovered',
        value,
        check: 'band',
        details: { reason: 'not enough history', history_minutes: past.length },
      });
      continue;
    }
    out.push({
      minute,
      status: held(unusual, minute) || strong.get(minute) ? 'breached' : 'recovered',
      value,
      check: 'band',
      details: {
        normal: center,
        z: Number.isFinite(z) ? z : Math.sign(z) * 999,
        history_minutes: past.length,
      },
    });
  }
  return out;
};

/** Judges one series minute by minute over the window. */
export const judgeSeries = (series: SeriesToJudge): Judgement[] => {
  switch (checkFor(series.definition, Boolean(series.pair))) {
    case 'error_ratio':
      return judgeErrors(series);
    case 'latency':
      return judgeLatency(series);
    case 'silence':
      return judgeSilence(series);
    default:
      return judgeBand(series);
  }
};

/**
 * Source silence (#2101): with at least `min_source_services` services judged, a minute in which half
 * or more are silent is one source-level breach, and their service silences become supporting.
 */
export const findSourceSilence = (
  silences: Array<{ entity: string; judgements: Judgement[] }>
): Set<number> => {
  const byMinute = new Map<number, { silent: number; judged: number }>();
  for (const { judgements } of silences) {
    for (const { minute, status } of judgements) {
      if (status === 'no_data') continue;
      const entry = byMinute.get(minute) ?? { silent: 0, judged: 0 };
      entry.judged += 1;
      if (status === 'breached') entry.silent += 1;
      byMinute.set(minute, entry);
    }
  }
  return new Set(
    [...byMinute]
      .filter(
        ([, { silent, judged }]) =>
          judged >= S.min_source_services && silent / judged >= S.source_silence_share
      )
      .map(([minute]) => minute)
  );
};
