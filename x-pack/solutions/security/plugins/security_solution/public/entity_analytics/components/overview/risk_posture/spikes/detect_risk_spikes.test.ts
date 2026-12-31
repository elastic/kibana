/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { detectRiskSpikes } from './detect_risk_spikes';
import type { RiskSpike } from './detect_risk_spikes';

type Series = Array<number | null>;

const detect = (values: Series): RiskSpike[] =>
  detectRiskSpikes(values.map((value, index) => ({ x: index * 1000, value })));

/** The marker index of each spike found, and whether it is settled. */
const summarize = (spikes: RiskSpike[]) => spikes.map(({ endIndex, isSettled }) => [endIndex, isSettled]);

describe('detectRiskSpikes', () => {
  // The expected spikes are [marker index, isSettled]: settled once the peak has fallen back.
  it.each<[string, Series, Array<[number, boolean]>]>([
    ['a bump that falls back', [4, 4, 5, 4, 9, 6, 5, 5, 4], [[4, true]]],
    ['a bump that lasts two points', [4, 4, 4, 4, 9, 9, 5, 5, 5], [[4, true]]],
    ['a rise that holds', [4, 4, 4, 4, 9, 9, 9, 9, 9], []],
    ['a rise that keeps climbing', [4, 4, 4, 4, 9, 12, 15, 15, 15], []],
    ['a jump followed by a small creep', [4, 4, 4, 9, 10, 10, 11, 11, 11], []],
    ['a slow ramp that holds', [4, 6, 8, 10, 12, 14, 16, 18, 20, 20, 20], []],
    ['a slow ramp that falls back', [4, 6, 8, 10, 12, 10, 6, 4, 4], [[4, true]]],
    ['a ramp still climbing on the newest point', [4, 6, 8, 10, 12, 14, 16, 18, 20], [[8, false]]],
    ['a peak reached in small steps', [5, 5, 5, 8, 9, 11, 9, 7, 6, 6], [[5, true]]],
    ['only falls', [9, 9, 9, 4, 4, 4, 4, 4, 4], []],
    ['a flat series', [5, 5, 5, 5, 5, 5], []],
    ['a rise on the newest point, which may not hold', [4, 4, 5, 4, 4, 5, 4, 5, 12], [[8, false]]],
    ['a rise with one point after it that has not fallen yet', [4, 4, 4, 4, 4, 4, 12, 11], [[6, false]]],
    ['a rise that has already fallen back on the one point after it', [4, 4, 4, 4, 4, 4, 12, 5], [[6, true]]],
    ['a real spike after a gap', [5, 5, 5, null, 5, 12, 6, 6, 6], [[5, true]]],
    ['a rise across a gap', [5, 5, 5, null, 12, 12, 6, 6, 6], []],
    ['a rise followed by a gap', [5, 5, 5, 5, 12, null, 5, 5], [[4, false]]],
    ['too few points with a value', [4, null, 12, null, 4], []],
    ['tiny numbers', [0, 0, 1, 0, 0, 3, 1, 0, 0], [[5, true]]],
  ])('%s', (_scenario, values, expected) => {
    expect(summarize(detect(values))).toEqual(expected);
  });

  it('reports the rise as the value before the rise, the value at the marker and when it happened', () => {
    const [spike] = detect([4, 4, 5, 4, 9, 6, 5, 5, 4]);

    expect(spike).toMatchObject({ countBefore: 4, countAfter: 9, startTime: 3000, endTime: 4000 });
  });

  it('reads a climb over several points as one spike, marked at the peak', () => {
    const [spike] = detect([4, 4, 4, 8, 14, 5, 4, 4]);

    expect(spike).toMatchObject({ isSettled: true, countBefore: 4, countAfter: 14, endIndex: 4 });
  });

  it('keeps the three biggest peaks and returns them in time order', () => {
    // Peaks of +4, +6, +7 and +5 over the lows before them: the smallest is dropped.
    const spikes = detect([8, 12, 7, 13, 8, 14, 9, 13, 8]);

    expect(summarize(spikes)).toEqual([
      [3, true],
      [5, true],
      [7, true],
    ]);
  });

  it('drops the oldest peaks first when several are equally big', () => {
    const spikes = detect([4, 10, 4, 4, 10, 4, 4, 10, 4, 4, 10, 4]);

    expect(summarize(spikes)).toEqual([
      [4, true],
      [7, true],
      [10, true],
    ]);
  });

  it('does not let a lasting step use up one of the places', () => {
    const spikes = detect([4, 4, 20, 20, 20, 20, 8, 4, 12, 4, 10, 4, 9, 4, 4]);

    // The step to 20 is the biggest rise, yet it is not a spike and must not push one out.
    expect(summarize(spikes)).toEqual([
      [8, true],
      [10, true],
      [12, true],
    ]);
  });

  it('flags a rise of a tenth of the usual level, and ignores a smaller one', () => {
    expect(summarize(detect([2000, 2020, 2010, 2300, 2040, 2030, 2020]))).toEqual([[3, true]]);
    expect(detect([2000, 2020, 2010, 2150, 2040, 2030, 2020])).toEqual([]);
  });
});
