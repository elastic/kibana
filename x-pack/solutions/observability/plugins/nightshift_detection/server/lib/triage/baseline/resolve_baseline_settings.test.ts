/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BASELINE_SETTINGS } from './constants';
import { resolveBaselineSettings } from './resolve_baseline_settings';

describe('resolveBaselineSettings', () => {
  it('returns the defaults when nothing is overridden', () => {
    expect(resolveBaselineSettings()).toEqual(BASELINE_SETTINGS);
    expect(resolveBaselineSettings({})).toEqual(BASELINE_SETTINGS);
  });

  it('overrides a number and keeps the rest', () => {
    const settings = resolveBaselineSettings({ mad_k: 4, min_samples: 20 });

    expect(settings).toEqual({ ...BASELINE_SETTINGS, mad_k: 4, min_samples: 20 });
  });

  it('overrides the floor of one unit and leaves the other floors', () => {
    const settings = resolveBaselineSettings({ min_delta: { ms: 100, widgets: 7 } });

    expect(settings.min_delta).toEqual({ ...BASELINE_SETTINGS.min_delta, ms: 100, widgets: 7 });
  });

  it('does not change the defaults', () => {
    const before = structuredClone(BASELINE_SETTINGS);

    resolveBaselineSettings({ mad_k: 9, min_delta: { ms: 1 } });

    expect(BASELINE_SETTINGS).toEqual(before);
  });

  it.each([
    ['a min_samples of 0', { min_samples: 0 }],
    ['a fractional min_samples', { min_samples: 2.5 }],
    ['a history shorter than min_samples', { history_buckets: 10 }],
    ['a NaN mad_k', { mad_k: Number.NaN }],
    ['a negative mad_k', { mad_k: -1 }],
    ['an infinite count_noise_k', { count_noise_k: Number.POSITIVE_INFINITY }],
    ['a max_dispersion under 1', { max_dispersion: 0.5 }],
    ['a negative floor', { min_delta: { ms: -1 } }],
    ['a NaN floor', { min_delta: { ms: Number.NaN } }],
  ])('throws for %s', (_title, overrides) => {
    expect(() => resolveBaselineSettings(overrides)).toThrow(/Baseline setting/);
  });
});
