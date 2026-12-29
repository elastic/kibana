/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertEventStatus } from '@kbn/alerting-v2-schemas';
import type {
  BaselineExcludeWindow,
  BaselineReading,
  BaselineSignal,
} from '../../../../common/baseline_comparison';
import { MINUTE_MS } from '../../../../common/time';
import { MAD_SCALE } from '../../../utils/stats_utils';
import { BASELINE_SETTINGS } from './constants';
import { compareWithNormal } from './compare_with_normal';

const T0 = 1_700_000_040_000; // on a minute boundary
const minute = (n: number) => T0 + n * MINUTE_MS;

const reading = (
  n: number,
  value: number | undefined,
  { unit = 'widgets', status = 'breached' }: { unit?: string; status?: AlertEventStatus } = {}
): BaselineReading => ({ bucket_start: minute(n), value, unit, status });

/** One reading per minute from minute 0, with the given values. */
const series = (values: readonly number[], unit = 'widgets'): BaselineReading[] =>
  values.map((value, index) => reading(index, value, { unit }));

const flat = (count: number, value: number, unit = 'widgets') =>
  series(
    Array.from({ length: count }, () => value),
    unit
  );

const signalAt = (
  n: number,
  value: number | undefined,
  overrides: Partial<BaselineSignal> = {}
): BaselineSignal => ({
  bucket_start: minute(n),
  value,
  unit: 'widgets',
  status: 'breached',
  compare_with_normal: true,
  ...overrides,
});

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

const compare = ({
  signal,
  history = [],
  excludeWindows = [],
  evaluatedMinutes = [],
  settings = BASELINE_SETTINGS,
}: {
  signal: BaselineSignal;
  history?: BaselineReading[];
  excludeWindows?: BaselineExcludeWindow[];
  evaluatedMinutes?: number[];
  settings?: typeof BASELINE_SETTINGS;
}) => compareWithNormal({ signal, history, excludeWindows, evaluatedMinutes, settings });

describe('compareWithNormal', () => {
  describe('signals that are not compared', () => {
    it.each([
      [
        'a recovered reading',
        { status: 'recovered' as const },
        'A recovered reading is not compared',
      ],
      [
        'a reading without data',
        { status: 'no_data' as const },
        'A reading without data is not compared',
      ],
      [
        'a signal the strategy compares itself',
        { compare_with_normal: false },
        'The strategy compares this signal itself',
      ],
      [
        'a value that is not a number',
        { value: Number.NaN },
        'The value is not a number, so it is not compared',
      ],
      [
        'a value that is missing',
        { value: undefined },
        'The value is not a number, so it is not compared',
      ],
    ])('does not compare %s', (_title, overrides, reason) => {
      const result = compare({ signal: signalAt(50, 99, overrides), history: flat(40, 10) });

      expect(result).toEqual({
        comparison: 'not_compared',
        samples: 0,
        excluded_samples: 0,
        median: null,
        mad: null,
        threshold: null,
        unit_known: false,
        reason,
      });
    });
  });

  describe('warming up', () => {
    it('reports how many samples there are out of how many it needs', () => {
      const result = compare({ signal: signalAt(50, 99), history: flat(12, 10) });

      expect(result).toEqual({
        comparison: 'warming_up',
        samples: 12,
        excluded_samples: 0,
        median: null,
        mad: null,
        threshold: null,
        unit_known: false,
        reason: 'Only 12 of 30 samples in the last 60 buckets; not compared yet',
      });
    });

    it('is warming up, not within normal, when min_samples is 0 and there is no history', () => {
      const result = compare({
        signal: signalAt(50, 99),
        settings: { ...BASELINE_SETTINGS, min_samples: 0 },
      });

      expect(result).toMatchObject({
        comparison: 'warming_up',
        samples: 0,
        median: null,
        threshold: null,
      });
    });

    it('compares once the history reaches the minimum', () => {
      const result = compare({ signal: signalAt(50, 99), history: flat(30, 10) });

      expect(result.comparison).toBe('above_normal');
      expect(result.samples).toBe(30);
    });
  });

  describe('the band', () => {
    const noisy = series(Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 10 : 12)));

    it('is above normal over the median plus the scaled deviations', () => {
      const result = compare({ signal: signalAt(50, 20), history: noisy });

      expect(result).toMatchObject({
        comparison: 'above_normal',
        samples: 40,
        median: 11,
        mad: 1,
        unit_known: false,
      });
      expect(result.threshold).toBeCloseTo(11 + 3 * MAD_SCALE * 1);
      expect(result.reason).toBe(
        '20 widgets is above 15.45 widgets; the median is 11 widgets and the band decided'
      );
    });

    it('is within normal under the threshold', () => {
      const result = compare({ signal: signalAt(50, 15), history: noisy });

      expect(result.comparison).toBe('within_normal');
      expect(result.reason).toBe(
        '15 widgets is not above 15.45 widgets; the median is 11 widgets and the band decided'
      );
    });

    it('decides a flat history by the minimum delta alone', () => {
      const result = compare({ signal: signalAt(50, 12), history: flat(40, 10) });

      expect(result).toMatchObject({
        comparison: 'above_normal',
        median: 10,
        mad: 0,
        threshold: 11,
      });
      expect(result.reason).toBe(
        '12 widgets is above 11 widgets; the median is 10 widgets and the floor decided'
      );
    });

    it('treats a value equal to the threshold as within normal', () => {
      const result = compare({ signal: signalAt(50, 11), history: flat(40, 10) });

      expect(result.threshold).toBe(11);
      expect(result.comparison).toBe('within_normal');
    });

    it('uses the floor of the unit from the settings, and the default for other units', () => {
      const settings = {
        ...BASELINE_SETTINGS,
        min_delta: { ...BASELINE_SETTINGS.min_delta, widgets: 5 },
      };

      expect(compare({ signal: signalAt(50, 99), history: flat(40, 10), settings }).threshold).toBe(
        15
      );
      expect(compare({ signal: signalAt(50, 99), history: flat(40, 10) }).threshold).toBe(11);
    });

    it('is not fooled by a unit named like an inherited property', () => {
      const result = compare({
        signal: signalAt(50, 99, { unit: 'constructor' }),
        history: flat(40, 10, 'constructor'),
      });

      expect(result.threshold).toBe(11);
      expect(result.unit_known).toBe(false);
    });

    it('applies the ratio floor', () => {
      const result = compare({
        signal: signalAt(50, 0.12, { unit: 'ratio' }),
        history: flat(40, 0.02, 'ratio'),
      });

      expect(result).toMatchObject({ comparison: 'above_normal', unit_known: true });
      expect(result.threshold).toBeCloseTo(0.05);
      expect(result.reason).toBe(
        '0.12 ratio is above 0.05 ratio; the median is 0.02 ratio and the floor decided'
      );
    });
  });

  describe('latency on a log scale', () => {
    const latencies = series(
      Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 100 : 400)),
      'ms'
    );

    it('draws the band on log1p values and reports the raw median and deviation', () => {
      const result = compare({ signal: signalAt(50, 1_000, { unit: 'ms' }), history: latencies });

      const logs = [Math.log1p(100), Math.log1p(400)];
      const logCenter = (logs[0] + logs[1]) / 2;
      const logMad = (logs[1] - logs[0]) / 2;
      expect(result).toMatchObject({
        comparison: 'within_normal',
        transform: 'log',
        median: 250,
        mad: 150,
        unit_known: true,
      });
      expect(result.threshold).toBeCloseTo(Math.expm1(logCenter + 3 * MAD_SCALE * logMad));

      // the same readings on a linear unit flag the value, so the log scale is what keeps it normal
      const linear = compare({
        signal: signalAt(50, 1_000, { unit: 'widgets' }),
        history: series(
          Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 100 : 400)),
          'widgets'
        ),
      });
      expect(linear.comparison).toBe('above_normal');
    });

    it('counts a negative value as 0 on the log scale instead of giving a NaN threshold', () => {
      const result = compare({
        signal: signalAt(50, 60, { unit: 'ms' }),
        history: flat(40, -5, 'ms'),
      });

      // the band collapses to 0, so the raw floor (median -5 plus 50) decides
      expect(result).toMatchObject({ comparison: 'above_normal', median: -5, threshold: 45 });
    });

    it.each([
      ['us', 1_000_000, 1_020_000, 1_051_000, '1,050,000 us'],
      ['s', 1, 1.02, 1.051, '1.05 s'],
    ])(
      'keeps the same 50 ms floor in %s and compares on a log scale',
      (unit, level, between, over, floorText) => {
        const history = flat(40, level, unit);

        const within = compare({ signal: signalAt(50, between, { unit }), history });
        const above = compare({ signal: signalAt(50, over, { unit }), history });

        expect(within).toMatchObject({
          comparison: 'within_normal',
          transform: 'log',
          unit_known: true,
        });
        expect(within.reason).toContain(`not above ${floorText}`);
        expect(above.comparison).toBe('above_normal');
      }
    );

    it('gives the same verdict and threshold for the same series in ms, us and s', () => {
      const inUnit = (unit: string, factor: number) => {
        const history = series(
          Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 100 : 400) * factor),
          unit
        );
        return {
          within: compare({ signal: signalAt(50, 2_000 * factor, { unit }), history }),
          above: compare({ signal: signalAt(50, 5_000 * factor, { unit }), history }),
        };
      };

      const ms = inUnit('ms', 1);
      const us = inUnit('us', 1_000);
      const s = inUnit('s', 0.001);

      expect(ms.within.comparison).toBe('within_normal');
      expect(ms.above.comparison).toBe('above_normal');
      [us, s].forEach(({ within, above }) => {
        expect(within.comparison).toBe(ms.within.comparison);
        expect(above.comparison).toBe(ms.above.comparison);
      });
      expect((us.within.threshold as number) / 1_000).toBeCloseTo(ms.within.threshold as number, 3);
      expect((s.within.threshold as number) * 1_000).toBeCloseTo(ms.within.threshold as number, 3);
    });

    it('keeps the floor on the raw scale', () => {
      const flatLatencies = flat(40, 1_000, 'ms');

      const between = compare({
        signal: signalAt(50, 1_020, { unit: 'ms' }),
        history: flatLatencies,
      });
      const over = compare({ signal: signalAt(50, 1_051, { unit: 'ms' }), history: flatLatencies });

      expect(between).toMatchObject({
        comparison: 'within_normal',
        median: 1_000,
        mad: 0,
        threshold: 1_050,
      });
      expect(between.reason).toBe(
        '1,020 ms is not above 1,050 ms; the median is 1,000 ms and the floor decided'
      );
      expect(over.comparison).toBe('above_normal');
    });
  });

  describe('counts', () => {
    const evaluated = range(0, 60).map(minute);

    it('fills the gaps of a sparse series with zeros and holds the count floor', () => {
      const history = [
        reading(10, 10, { unit: 'count' }),
        reading(20, 10, { unit: 'count' }),
        reading(30, 10, { unit: 'count' }),
      ];
      const mean = 0.5;
      const variance = (3 * 100) / 60 - mean ** 2;
      const dispersion = Math.min(25, Math.max(1, variance / mean));
      const countFloor = mean + 3 * Math.sqrt(dispersion * mean + 1);

      const above = compare({
        signal: signalAt(60, 8, { unit: 'count' }),
        history,
        evaluatedMinutes: evaluated,
      });
      const within = compare({
        signal: signalAt(60, 7, { unit: 'count' }),
        history,
        evaluatedMinutes: evaluated,
      });

      expect(above).toMatchObject({
        comparison: 'above_normal',
        samples: 60,
        median: 0,
        mad: 0,
        unit_known: true,
      });
      expect(above.threshold).toBeCloseTo(countFloor);
      expect(above.dispersion).toBeCloseTo(dispersion);
      expect(above.reason).toMatch(/the count floor decided$/);
      expect(within.comparison).toBe('within_normal');
    });

    it('caps the dispersion of a bursty series', () => {
      const history = [
        reading(10, 1_000, { unit: 'count' }),
        reading(20, 1_000, { unit: 'count' }),
      ];

      const result = compare({
        signal: signalAt(60, 5, { unit: 'count' }),
        history,
        evaluatedMinutes: evaluated,
      });

      expect(result.dispersion).toBe(25);
    });

    it('has a threshold of the count floor for an all-zero history', () => {
      const above = compare({
        signal: signalAt(60, 4, { unit: 'count' }),
        evaluatedMinutes: evaluated,
      });
      const within = compare({
        signal: signalAt(60, 3, { unit: 'count' }),
        evaluatedMinutes: evaluated,
      });

      expect(above).toMatchObject({
        comparison: 'above_normal',
        median: 0,
        mad: 0,
        threshold: 3,
        dispersion: 1,
      });
      expect(within.comparison).toBe('within_normal');
    });

    it('does not fill a minute that has a reading without data', () => {
      const history = [
        reading(5, 4, { unit: 'count' }),
        reading(6, undefined, { unit: 'count', status: 'no_data' }),
      ];

      const result = compare({
        signal: signalAt(40, 50, { unit: 'count' }),
        history,
        evaluatedMinutes: range(0, 40).map(minute),
      });

      // 40 evaluated minutes, two of them occupied: the real reading and the one without data
      expect(result.samples).toBe(39);
    });

    it('does not fill the minute of a reading in another unit', () => {
      const history = [reading(5, 4, { unit: 'ms' })];

      const result = compare({
        signal: signalAt(40, 50, { unit: 'count' }),
        history,
        evaluatedMinutes: range(0, 40).map(minute),
      });

      expect(result.samples).toBe(39);
      expect(result.excluded_samples).toBe(1);
    });

    it('is warming up, not compared, when a count series has no evaluated minutes', () => {
      const result = compare({
        signal: signalAt(60, 50, { unit: 'count' }),
        history: flat(40, 10, 'count'),
      });

      expect(result).toEqual({
        comparison: 'warming_up',
        samples: 0,
        excluded_samples: 0,
        median: null,
        mad: null,
        threshold: null,
        unit_known: true,
        reason: 'Count history has no evaluated minutes; not compared yet',
      });
    });

    it('never fills a unit that does not zero-fill', () => {
      const result = compare({
        signal: signalAt(60, 5),
        history: [reading(10, 10)],
        evaluatedMinutes: evaluated,
      });

      expect(result).toMatchObject({ comparison: 'warming_up', samples: 1 });
    });
  });

  describe('which readings are history', () => {
    it('leaves out readings at or after the signal and does not count them', () => {
      const history = [...flat(40, 10), reading(50, 1_000), reading(51, 1_000)];

      const result = compare({ signal: signalAt(50, 99), history });

      expect(result).toMatchObject({ samples: 40, excluded_samples: 0, median: 10 });
    });

    it('leaves out readings in another unit, counts them once, and would flip a verdict if used', () => {
      const history = [
        ...flat(35, 100, 'ms'),
        ...range(35, 75).map((n) => reading(n, 100_000, { unit: 'count' })),
      ];

      const result = compare({ signal: signalAt(75, 200, { unit: 'ms' }), history });

      expect(result).toMatchObject({
        comparison: 'above_normal',
        samples: 35,
        excluded_samples: 40,
      });
    });

    it('never reads a reading without data as zero', () => {
      const history = [
        ...flat(35, 10),
        ...range(35, 45).map((n) => reading(n, undefined, { status: 'no_data' })),
      ];

      const result = compare({ signal: signalAt(50, 99), history });

      expect(result).toMatchObject({ samples: 35, excluded_samples: 0 });
    });

    it('uses recovered readings as samples', () => {
      const history = [
        ...flat(25, 10),
        ...range(25, 35).map((n) => reading(n, 10, { status: 'recovered' })),
      ];

      expect(compare({ signal: signalAt(50, 99), history }).samples).toBe(35);
    });

    it('leaves out samples that are not finite numbers', () => {
      const history = [
        ...flat(35, 10),
        ...range(35, 40).map((n) => reading(n, Number.NaN)),
        ...range(40, 45).map((n) => reading(n, Number.POSITIVE_INFINITY)),
      ];

      const result = compare({ signal: signalAt(50, 99), history });

      expect(result).toMatchObject({
        comparison: 'above_normal',
        samples: 35,
        median: 10,
        threshold: 11,
      });
    });

    it('takes the newest readings whatever order the history arrives in', () => {
      const values = Array.from({ length: 80 }, (_, i) => (i < 20 ? 500 : 10 + (i % 3)));
      const history = series(values);

      const sorted = compare({ signal: signalAt(90, 99), history });
      const reversed = compare({ signal: signalAt(90, 99), history: [...history].reverse() });

      expect(sorted.samples).toBe(60);
      expect(sorted.median).toBeLessThan(13);
      expect(reversed).toEqual(sorted);
    });
  });

  describe('open event minutes', () => {
    it('leaves them out before taking the newest readings', () => {
      // 100 readings; the newest 60 are inside an event, so the older 40 are what is normal
      const result = compare({
        signal: signalAt(100, 99),
        history: flat(100, 10),
        excludeWindows: [{ from: minute(40) }],
      });

      expect(result).toMatchObject({
        comparison: 'above_normal',
        samples: 40,
        excluded_samples: 60,
        median: 10,
      });
    });

    it('closes a window at its `to`', () => {
      const result = compare({
        signal: signalAt(100, 99),
        history: flat(100, 10),
        excludeWindows: [{ from: minute(40), to: minute(60) }],
      });

      expect(result).toMatchObject({ samples: 60, excluded_samples: 20 });
    });

    it('counts only real readings of a sparse series, not the zeros added inside the window', () => {
      const history = [reading(10, 5, { unit: 'count' }), reading(20, 5, { unit: 'count' })];

      const result = compare({
        signal: signalAt(60, 50, { unit: 'count' }),
        history,
        evaluatedMinutes: range(0, 60).map(minute),
        excludeWindows: [{ from: minute(5), to: minute(25) }],
      });

      // minutes 5 to 24 are out: two real readings and 18 zeros; 40 zeros remain
      expect(result).toMatchObject({ samples: 40, excluded_samples: 2, median: 0 });
    });
  });
});
