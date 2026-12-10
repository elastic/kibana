/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Every number of the comparison with normal, in one place until a settings store exists. The
 * comparison takes this object as a parameter, so an eval overrides a value by passing a merged
 * copy. The defaults are starting points, not measured values.
 */
export interface BaselineSettings {
  /** Usable readings needed before a series has a normal. Fewer is `warming_up`. */
  min_samples: number;
  /** Newest buckets the normal is computed from, so it follows the series instead of its whole past. */
  history_buckets: number;
  /** MADs above the median a value must be to be above normal. */
  mad_k: number;
  /** Standard deviations of count noise above the mean that the count floor allows. */
  count_noise_k: number;
  /** Cap on the variance-to-mean ratio of the count floor, so one burst cannot hide every later one. */
  max_dispersion: number;
  /**
   * Smallest distance above the median that counts as above normal, per unit, so a flat series
   * with a MAD of zero does not flag a change nobody would notice. Units not listed use `default`.
   */
  min_delta: { default: number } & Record<string, number>;
}

export const BASELINE_SETTINGS: BaselineSettings = {
  /** Fewer samples make the median and MAD too noisy: the false-alarm rate climbs steeply below this. */
  min_samples: 30,
  /** One hour of one-minute buckets. */
  history_buckets: 60,
  /** About a 3-sigma band once scaled by `MAD_SCALE`. */
  mad_k: 3,
  /** Same width as the band, applied to Poisson-like count noise. */
  count_noise_k: 3,
  /** A dispersion above this is treated as a burst, not as the series' normal. */
  max_dispersion: 25,
  min_delta: {
    /** Latency: a change under 50 ms is not noticed by anyone. The same 50 ms in each latency unit. */
    ms: 50,
    us: 50_000,
    s: 0.05,
    /** Counts: a change of fewer than 3 events is noise on a sparse series. */
    count: 3,
    /** Ratios are 0 to 1: 3 percentage points. */
    ratio: 0.03,
    /** A unit with no floor of its own: one unit of whatever it measures. */
    default: 1,
  },
};
