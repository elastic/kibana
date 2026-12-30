/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VersionMetrics } from './types/versions';
import {
  MIN_VERSION_SESSIONS,
  compareByFirstSeen,
  compareVersionMetrics,
  summarizeVersionComparison,
  selectVersions,
  markBaselineVersions,
  sortByFirstSeen,
  versionsBefore,
} from './versions';

const DAY = 24 * 60 * 60 * 1000;

const metrics = (overrides: Partial<VersionMetrics> = {}): VersionMetrics => ({
  sessions: 1000,
  recordedSessions: 1000,
  pageLoads: 2000,
  lcp: 2000,
  inp: 200,
  cls: 0.1,
  jsErrors: 20,
  httpRequests: 10000,
  failedHttpRequests: 100,
  ...overrides,
});

const version = (name: string, firstSeen: number, sessions = 100) => ({
  version: name,
  firstSeen,
  sessions,
});

describe('ordering versions', () => {
  it('orders by first seen, not by the text of the version', () => {
    const versions = [
      version('10.0.0', 3 * DAY),
      version('9.0.0', 1 * DAY),
      version('9.1.0', 2 * DAY),
    ];

    expect(sortByFirstSeen(versions).map(({ version: name }) => name)).toEqual([
      '9.0.0',
      '9.1.0',
      '10.0.0',
    ]);
  });

  it('puts a rollback to an older number after the newer one first seen before it', () => {
    const versions = [version('2.0.0', DAY), version('1.9.9', 2 * DAY)];

    expect(sortByFirstSeen(versions).map(({ version: name }) => name)).toEqual(['2.0.0', '1.9.9']);
  });

  it('breaks a tie by the name, reading numbers as numbers, whatever the input order', () => {
    const a = version('1.10.0', DAY);
    const b = version('1.9.0', DAY);

    expect(compareByFirstSeen(a, b)).toBeGreaterThan(0);
    expect(sortByFirstSeen([a, b])).toEqual(sortByFirstSeen([b, a]));
    expect(sortByFirstSeen([a, b]).map(({ version: name }) => name)).toEqual(['1.9.0', '1.10.0']);
  });

  it('does not change the list it sorts', () => {
    const versions = [version('b', 2 * DAY), version('a', DAY)];

    sortByFirstSeen(versions);

    expect(versions.map(({ version: name }) => name)).toEqual(['b', 'a']);
  });
});

describe('markBaselineVersions', () => {
  // The data may reach back past the start of the window: its earliest sighting is right after it
  const WINDOW_START = 0;

  it('marks the versions first seen within a day of the earliest sighting as the baseline', () => {
    const versions = [
      version('1.9.0', 1 * 60 * 1000),
      version('1.10.0', 5 * 60 * 1000),
      version('2.0.0', 3 * DAY),
    ];

    expect(
      markBaselineVersions(versions, WINDOW_START).map(({ isBaseline }) => isBaseline)
    ).toEqual([true, true, false]);
  });

  it('marks none when the application started well after the window did: its first sightings are releases', () => {
    const versions = [version('1.0.0', 10 * DAY), version('1.1.0', 10 * DAY + 3 * 60 * 60 * 1000)];

    expect(
      markBaselineVersions(versions, WINDOW_START).map(({ isBaseline }) => isBaseline)
    ).toEqual([false, false]);
  });

  it('has nothing to mark without versions, and does not change the list it is given', () => {
    expect(markBaselineVersions([], WINDOW_START)).toEqual([]);
    const versions = [version('a', 0)];

    markBaselineVersions(versions, WINDOW_START);

    expect(versions[0]).not.toHaveProperty('isBaseline');
  });
});

describe('ordering the baseline', () => {
  it('orders the versions that were already running by their names, not by their first sighting', () => {
    // Both ran before the lookback began, and 1.10.0 logged first in it though 1.9.0 is the older
    // release: their first documents say nothing about which came first
    const versions = markBaselineVersions(
      [
        version('1.10.0', 1 * 60 * 1000),
        version('1.9.0', 5 * 60 * 1000),
        version('2.0.0', 3 * DAY),
      ],
      0
    );

    expect(sortByFirstSeen(versions).map(({ version: name }) => name)).toEqual([
      '1.9.0',
      '1.10.0',
      '2.0.0',
    ]);
  });

  it('puts the baseline before a release even when its first sighting is later', () => {
    // 1.0.0 is a release first seen after the data starts, 0.9.0 was already running but logged later
    const versions = [
      { ...version('1.0.0', 1 * 60 * 1000), isBaseline: false },
      { ...version('0.9.0', 5 * 60 * 1000), isBaseline: true },
    ];

    expect(sortByFirstSeen(versions).map(({ version: name }) => name)).toEqual(['0.9.0', '1.0.0']);
  });

  it('puts the baseline before any version that came after it', () => {
    const versions = markBaselineVersions([version('1.0.0', 0), version('0.5.0', 40 * DAY)], 0);

    expect(sortByFirstSeen(versions).map(({ version: name }) => name)).toEqual(['1.0.0', '0.5.0']);
  });
});

describe('versionsBefore', () => {
  const versions = [version('3', 3 * DAY), version('1', DAY), version('2', 2 * DAY)];

  it('lists the versions first seen before one, oldest first', () => {
    expect(versionsBefore(versions, '3').map(({ version: name }) => name)).toEqual(['1', '2']);
  });

  it('has none before the first version', () => {
    expect(versionsBefore(versions, '1')).toEqual([]);
  });

  it('has none for a version that is not in the list', () => {
    expect(versionsBefore(versions, '9')).toEqual([]);
  });
});

describe('selectVersions', () => {
  it('keeps every version when there are few', () => {
    const versions = [version('1', DAY), version('2', 2 * DAY)];

    expect(selectVersions(versions).map(({ version: name }) => name)).toEqual(['2', '1']);
  });

  it('keeps the busiest and the newest, so a canary with little traffic shows', () => {
    const busy = Array.from({ length: 12 }, (_, index) =>
      version(`1.${index}.0`, (index + 1) * DAY, 10_000 - index)
    );
    const canary = version('2.0.0-canary', 20 * DAY, 3);

    const selected = selectVersions([...busy, canary]).map(({ version: name }) => name);

    // The 10 busiest (1.0 to 1.9) and the 3 newest (the canary, 1.11 and 1.10), newest first
    expect(selected).toEqual([
      '2.0.0-canary',
      '1.11.0',
      '1.10.0',
      ...Array.from({ length: 10 }, (_, index) => `1.${9 - index}.0`),
    ]);
  });

  it('lists the newest first seen first', () => {
    const versions = [version('1', DAY, 5), version('3', 3 * DAY, 1), version('2', 2 * DAY, 9)];

    expect(selectVersions(versions).map(({ version: name }) => name)).toEqual(['3', '2', '1']);
  });

  it('does not repeat a version that is both busy and new', () => {
    const versions = [version('1', DAY, 1), version('2', 2 * DAY, 100)];

    expect(selectVersions(versions, { busiest: 1, newest: 1 })).toHaveLength(1);
  });
});

describe('compareVersionMetrics', () => {
  const byMetric = (comparisons: ReturnType<typeof compareVersionMetrics>) =>
    Object.fromEntries(comparisons.map((comparison) => [comparison.metric, comparison]));

  it('calls a higher load time and error rate worse and a lower one better', () => {
    const comparisons = byMetric(
      compareVersionMetrics(
        metrics({ lcp: 3000, inp: 100, jsErrors: 100 }),
        metrics({ lcp: 2000, inp: 200, jsErrors: 20 })
      )
    );

    expect(comparisons.lcp).toMatchObject({
      value: 3000,
      baseline: 2000,
      delta: 1000,
      verdict: 'worse',
    });
    expect(comparisons.inp).toMatchObject({
      value: 100,
      baseline: 200,
      delta: -100,
      verdict: 'better',
    });
    expect(comparisons.jsErrorsPerLoad).toMatchObject({
      value: 0.05,
      baseline: 0.01,
      verdict: 'worse',
    });
  });

  it('reads the failed request share in percentage points', () => {
    const comparisons = byMetric(
      compareVersionMetrics(
        metrics({ failedHttpRequests: 130 }),
        metrics({ failedHttpRequests: 100 })
      )
    );

    // 1.3% against 1.0%: 0.3 points is noise, though 30% more
    expect(comparisons.failedHttpRatio.verdict).toBe('unchanged');
    expect(
      byMetric(
        compareVersionMetrics(
          metrics({ failedHttpRequests: 200 }),
          metrics({ failedHttpRequests: 100 })
        )
      ).failedHttpRatio.verdict
    ).toBe('worse');
  });

  it('marks a change under 5% (1 point for shares) as slight, but not a rise from zero', () => {
    const comparisons = byMetric(
      compareVersionMetrics(
        metrics({ lcp: 2080, inp: 220, jsErrors: 5, failedHttpRequests: 160 }),
        metrics({ lcp: 2000, inp: 200, jsErrors: 0, failedHttpRequests: 100 })
      )
    );

    // 4% more is worse, past the 2% noise, but slight
    expect(comparisons.lcp).toMatchObject({ verdict: 'worse', isSlight: true });
    // 10% more is not slight
    expect(comparisons.inp).toMatchObject({ verdict: 'worse', isSlight: false });
    // 1.6% against 1.0%: 0.6 points is past the noise, but slight
    expect(comparisons.failedHttpRatio).toMatchObject({ verdict: 'worse', isSlight: true });
    // Errors that an error-free baseline did not have are never slight
    expect(comparisons.jsErrorsPerLoad).toMatchObject({ verdict: 'worse', isSlight: false });
  });

  it('calls a change within the noise the same', () => {
    const comparisons = byMetric(
      compareVersionMetrics(metrics({ lcp: 2010 }), metrics({ lcp: 2000 }))
    );

    expect(comparisons.lcp.verdict).toBe('unchanged');
  });

  it('gives no verdict while either version has too few sessions, but still the values', () => {
    const young = metrics({
      sessions: MIN_VERSION_SESSIONS - 1,
      recordedSessions: MIN_VERSION_SESSIONS - 1,
      lcp: 9000,
    });

    const comparisons = byMetric(compareVersionMetrics(young, metrics()));

    expect(comparisons.lcp).toMatchObject({ value: 9000, delta: 7000, verdict: 'unknown' });
    expect(byMetric(compareVersionMetrics(metrics(), young)).lcp.verdict).toBe('unknown');
  });

  it('counts the sessions that were recorded, not the ones they stand for, so a sampled canary gets no verdict', () => {
    // One recorded session at a 1% sampling rate stands for 100
    const sampled = metrics({ sessions: 5000, recordedSessions: 3, lcp: 9000 });

    const comparisons = byMetric(compareVersionMetrics(sampled, metrics()));

    expect(comparisons.lcp).toMatchObject({ value: 9000, verdict: 'unknown' });
  });

  it('has no value, delta or verdict where there was no sample', () => {
    const comparisons = byMetric(
      compareVersionMetrics(metrics({ cls: null, pageLoads: 0 }), metrics())
    );

    expect(comparisons.cls).toMatchObject({ value: null, delta: null, verdict: 'unknown' });
    expect(comparisons.jsErrorsPerLoad).toMatchObject({
      value: null,
      delta: null,
      verdict: 'unknown',
    });
  });

  it('compares a rise from zero errors as worse', () => {
    const comparisons = byMetric(
      compareVersionMetrics(metrics({ jsErrors: 40 }), metrics({ jsErrors: 0 }))
    );

    expect(comparisons.jsErrorsPerLoad.verdict).toBe('worse');
  });
});

describe('summarizeVersionComparison', () => {
  it('lists the metrics that got clearly worse or better, and the slight changes apart', () => {
    expect(
      summarizeVersionComparison(
        compareVersionMetrics(
          metrics({ lcp: 3000, inp: 180, cls: 0.104 }),
          metrics({ lcp: 2000, inp: 200, cls: 0.1 })
        )
      )
    ).toEqual({
      worse: ['lcp'],
      better: ['inp'],
      slight: ['cls'],
      hasVerdict: true,
    });
  });

  it('has no verdict while a version has too few sessions', () => {
    expect(
      summarizeVersionComparison(
        compareVersionMetrics(metrics({ recordedSessions: 5, lcp: 9000 }), metrics())
      )
    ).toEqual({ worse: [], better: [], slight: [], hasVerdict: false });
  });
});
