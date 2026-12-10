/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BASELINE_SETTINGS, type BaselineSettings } from './constants';

/** What a space, or an eval, changes: any of the numbers, and the floor of any unit. */
export type BaselineSettingsOverrides = Partial<Omit<BaselineSettings, 'min_delta'>> & {
  min_delta?: Readonly<Record<string, number>>;
};

const assertFinite = (name: string, value: number, { min }: { min: number }): void => {
  if (!Number.isFinite(value) || value < min) {
    throw new Error(`Baseline setting ${name} must be a number of at least ${min}, got ${value}`);
  }
};

/**
 * The settings for one space or one eval run: the defaults with the overrides on top. Anything an
 * override leaves out keeps its default, and a floor for one unit leaves the other floors alone.
 * A value that cannot work, such as a negative floor or a `min_samples` of 0, throws, so a bad
 * override is never read as a verdict.
 */
export const resolveBaselineSettings = (
  overrides: BaselineSettingsOverrides = {}
): BaselineSettings => {
  const { min_delta: minDeltaOverrides = {}, ...numbers } = overrides;
  const settings: BaselineSettings = {
    ...BASELINE_SETTINGS,
    ...numbers,
    min_delta: { ...BASELINE_SETTINGS.min_delta, ...minDeltaOverrides },
  };

  const { min_samples: minSamples, history_buckets: historyBuckets } = settings;
  assertFinite('min_samples', minSamples, { min: 1 });
  assertFinite('history_buckets', historyBuckets, { min: 1 });
  if (!Number.isInteger(minSamples) || !Number.isInteger(historyBuckets)) {
    throw new Error('Baseline settings min_samples and history_buckets must be whole numbers');
  }
  if (historyBuckets < minSamples) {
    throw new Error(
      `Baseline setting history_buckets (${historyBuckets}) must be at least min_samples (${minSamples}), or no series could ever be compared`
    );
  }
  assertFinite('mad_k', settings.mad_k, { min: 0 });
  assertFinite('count_noise_k', settings.count_noise_k, { min: 0 });
  assertFinite('max_dispersion', settings.max_dispersion, { min: 1 });
  Object.entries(settings.min_delta).forEach(([unit, floor]) =>
    assertFinite(`min_delta.${unit}`, floor, { min: 0 })
  );

  return settings;
};
