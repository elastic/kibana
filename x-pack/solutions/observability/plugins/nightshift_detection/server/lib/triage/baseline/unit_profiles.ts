/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** How a measure is compared with its normal. */
export interface UnitProfile {
  /** `log` takes `log1p` of the values before the band, for measures that skew right. */
  scale: 'linear' | 'log';
  /** Whether an evaluated minute with no reading counts as `0`. Right only for counts. */
  zero_fill: boolean;
  /** Whether the threshold is also held above the count noise of the series. */
  count_floor: boolean;
  /**
   * For a log-scale unit, the multiplier that takes a value to milliseconds. `log1p` is taken on
   * milliseconds, so the same series gives the same verdict whatever unit it is reported in.
   */
  to_ms?: number;
}

export interface ResolvedUnitProfile extends UnitProfile {
  /** `false` when the unit is not in the table and the generic profile applies. */
  known: boolean;
}

/** Latency skews right, so its band is on a log scale; a minute without a reading is unknown, not zero. */
const latencyProfile = (toMs: number): UnitProfile => ({
  scale: 'log',
  zero_fill: false,
  count_floor: false,
  to_ms: toMs,
});

/**
 * The profile of each unit a strategy reports. The floors are not here: they are in
 * `BASELINE_SETTINGS.min_delta`, so evals can override them.
 */
const UNIT_PROFILES: Readonly<Record<string, UnitProfile>> = {
  /** Milliseconds, as the latency check reports. */
  ms: latencyProfile(1),
  /** Microseconds, as APM stores durations (`transaction.duration.us`). */
  us: latencyProfile(0.001),
  /** Seconds, as OpenTelemetry reports request durations. */
  s: latencyProfile(1000),
  /** A ratio is bounded and does not skew like latency; a minute without a reading is unknown, not zero. */
  ratio: { scale: 'linear', zero_fill: false, count_floor: false },
  /** A count series with no row for a minute counted nothing, so the gap is a zero and a noise floor guards sparse counts. */
  count: { scale: 'linear', zero_fill: true, count_floor: true },
};

/** What an unknown unit gets: compared as it is, without assumptions about its shape. */
const GENERIC_PROFILE: UnitProfile = { scale: 'linear', zero_fill: false, count_floor: false };

/**
 * The profile for a unit. `unit` is a free string, so the lookup reads own properties only: a unit
 * such as `constructor` is unknown, not an inherited member.
 */
export const getUnitProfile = (unit: string): ResolvedUnitProfile =>
  Object.hasOwn(UNIT_PROFILES, unit)
    ? { ...UNIT_PROFILES[unit], known: true }
    : { ...GENERIC_PROFILE, known: false };

/** The units in the table, so a test can check each has a floor in the settings. */
export const KNOWN_UNITS: readonly string[] = Object.keys(UNIT_PROFILES);
