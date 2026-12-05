/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChangeHistoryDocument } from '@kbn/change-history';
import type {
  MetricDefinition,
  MetricValue,
  VersionInsight,
  VersionWindow,
  VersionWindowState,
} from '../../common';
import { MS_PER_DAY } from '../../common';
import { buildVersionWindows } from './build_version_windows';
import { attachComparisons } from './compute_comparisons';
import { computeMetrics } from './compute_metrics';
import { formatFallbackSummary } from './format_fallback_summary';

const HOUR_MS = 60 * 60 * 1000;
const NOW = '2026-01-10T00:00:00.000Z';
const NOW_MS = Date.parse(NOW);

const createDocument = (
  id: string,
  timestamp: string,
  {
    type = 'change',
    action = 'rule_update',
    reason,
    metadata,
    snapshot = {},
  }: {
    type?: ChangeHistoryDocument['event']['type'];
    action?: string;
    reason?: string;
    metadata?: Record<string, unknown>;
    snapshot?: Record<string, unknown>;
  } = {}
): ChangeHistoryDocument => ({
  '@timestamp': timestamp,
  ecs: { version: '9.3.0' },
  user: { name: 'elastic' },
  event: { id, module: 'm', dataset: 'd', action, type, reason },
  object: { id: 'obj', type: 't', hash: 'h', fields: { hashed: [], redacted: [] }, snapshot },
  metadata,
  service: { type: 'kibana', version: '9.4.0' },
});

const createWindow = (overrides: Partial<VersionWindow> = {}): VersionWindow => ({
  versionId: 'v',
  from: '2026-01-01T00:00:00.000Z',
  to: '2026-01-03T00:00:00.000Z',
  durationMs: 2 * MS_PER_DAY,
  isCurrent: false,
  state: 'active',
  ...overrides,
});

describe('buildVersionWindows', () => {
  it('builds contiguous windows ending at the newer version, and at now for the newest', () => {
    const { entries, queryableWindows } = buildVersionWindows(
      [
        createDocument('v3', '2026-01-05T00:00:00.000Z'),
        createDocument('v2', '2026-01-03T00:00:00.000Z'),
        createDocument('v1', '2026-01-01T00:00:00.000Z', { type: 'creation' }),
      ],
      { limit: 10, nowMs: NOW_MS }
    );

    expect(entries.map(({ window }) => window)).toEqual([
      {
        versionId: 'v3',
        from: '2026-01-05T00:00:00.000Z',
        to: NOW,
        durationMs: 5 * MS_PER_DAY,
        isCurrent: true,
        state: 'active',
      },
      {
        versionId: 'v2',
        from: '2026-01-03T00:00:00.000Z',
        to: '2026-01-05T00:00:00.000Z',
        durationMs: 2 * MS_PER_DAY,
        isCurrent: false,
        state: 'active',
      },
      {
        versionId: 'v1',
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-01-03T00:00:00.000Z',
        durationMs: 2 * MS_PER_DAY,
        isCurrent: false,
        state: 'active',
      },
    ]);
    expect(queryableWindows.map(({ versionId }) => versionId)).toEqual(['v3', 'v2', 'v1']);
  });

  it('marks a deletion as a zero-length window that is neither current nor active', () => {
    const { entries, queryableWindows } = buildVersionWindows(
      [
        createDocument('v2', '2026-01-05T00:00:00.000Z', { type: 'deletion' }),
        createDocument('v1', '2026-01-01T00:00:00.000Z'),
      ],
      { limit: 10, nowMs: NOW_MS }
    );

    expect(entries[0].window).toMatchObject({
      from: '2026-01-05T00:00:00.000Z',
      to: '2026-01-05T00:00:00.000Z',
      durationMs: 0,
      isCurrent: false,
      state: 'deleted',
    });
    expect(entries[1].window).toMatchObject({
      to: '2026-01-05T00:00:00.000Z',
      durationMs: 4 * MS_PER_DAY,
      isCurrent: false,
    });
    expect(queryableWindows.map(({ versionId }) => versionId)).toEqual(['v1']);
  });

  it('keeps an inactive version live and queryable between active versions', () => {
    const isDisabled = (document: ChangeHistoryDocument) =>
      document.object.snapshot.enabled === false;
    const { entries, queryableWindows } = buildVersionWindows(
      [
        createDocument('v3', '2026-01-05T02:00:00.000Z', { snapshot: { enabled: true } }),
        createDocument('v2', '2026-01-05T00:00:00.000Z', { snapshot: { enabled: false } }),
        createDocument('v1', '2026-01-01T00:00:00.000Z', { snapshot: { enabled: true } }),
      ],
      { limit: 10, nowMs: NOW_MS, isInactiveVersion: isDisabled }
    );

    expect(entries.map(({ window }) => window)).toEqual([
      {
        versionId: 'v3',
        from: '2026-01-05T02:00:00.000Z',
        to: NOW,
        durationMs: 5 * MS_PER_DAY - 2 * HOUR_MS,
        isCurrent: true,
        state: 'active',
      },
      {
        versionId: 'v2',
        from: '2026-01-05T00:00:00.000Z',
        to: '2026-01-05T02:00:00.000Z',
        durationMs: 2 * HOUR_MS,
        isCurrent: false,
        state: 'inactive',
      },
      {
        versionId: 'v1',
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-01-05T00:00:00.000Z',
        durationMs: 4 * MS_PER_DAY,
        isCurrent: false,
        state: 'active',
      },
    ]);
    expect(queryableWindows.map(({ versionId }) => versionId)).toEqual(['v3', 'v2', 'v1']);
  });

  it('marks the newest version as current when it is inactive', () => {
    const { entries } = buildVersionWindows(
      [
        createDocument('v2', '2026-01-09T00:00:00.000Z'),
        createDocument('v1', '2026-01-01T00:00:00.000Z'),
      ],
      { limit: 10, nowMs: NOW_MS, isInactiveVersion: ({ event }) => event.id === 'v2' }
    );

    expect(entries[0].window).toMatchObject({
      to: NOW,
      durationMs: MS_PER_DAY,
      isCurrent: true,
      state: 'inactive',
    });
    expect(entries[1].window).toMatchObject({ isCurrent: false, state: 'active' });
  });

  it('keeps a deletion deleted even when the provider reports it inactive', () => {
    const { entries, queryableWindows } = buildVersionWindows(
      [createDocument('v1', '2026-01-05T00:00:00.000Z', { type: 'deletion' })],
      { limit: 10, nowMs: NOW_MS, isInactiveVersion: () => true }
    );

    expect(entries[0].window).toMatchObject({ durationMs: 0, isCurrent: false, state: 'deleted' });
    expect(queryableWindows).toEqual([]);
  });

  it('clamps a window whose newer version has an earlier timestamp to zero length', () => {
    const { entries } = buildVersionWindows(
      [
        createDocument('v2', '2026-01-01T00:00:00.000Z'),
        createDocument('v1', '2026-01-02T00:00:00.000Z'),
      ],
      { limit: 10, nowMs: NOW_MS }
    );

    expect(entries[1].window).toMatchObject({
      from: '2026-01-02T00:00:00.000Z',
      to: '2026-01-02T00:00:00.000Z',
      durationMs: 0,
    });
  });

  it('clamps the current window when now is before its timestamp', () => {
    const { entries } = buildVersionWindows([createDocument('v1', NOW)], {
      limit: 10,
      nowMs: NOW_MS - HOUR_MS,
    });

    expect(entries[0].window).toMatchObject({ from: NOW, to: NOW, durationMs: 0 });
  });

  it('reports more history and keeps the over-fetched document only for diffing', () => {
    const documents = [
      createDocument('v3', '2026-01-05T00:00:00.000Z'),
      createDocument('v2', '2026-01-03T00:00:00.000Z'),
      createDocument('v1', '2026-01-01T00:00:00.000Z'),
    ];
    const { entries, queryableWindows, hasMore } = buildVersionWindows(documents, {
      limit: 2,
      nowMs: NOW_MS,
    });

    expect(hasMore).toBe(true);
    expect(entries.map(({ document }) => document.event.id)).toEqual(['v3', 'v2']);
    expect(entries.map(({ previousDocument }) => previousDocument?.event.id)).toEqual(['v2', 'v1']);
    expect(queryableWindows.map(({ versionId }) => versionId)).toEqual(['v3', 'v2']);
  });

  it('reports no more history when every document fits', () => {
    const { entries, hasMore } = buildVersionWindows(
      [
        createDocument('v2', '2026-01-03T00:00:00.000Z'),
        createDocument('v1', '2026-01-01T00:00:00.000Z'),
      ],
      { limit: 2, nowMs: NOW_MS }
    );

    expect(hasMore).toBe(false);
    expect(entries[1].previousDocument).toBeUndefined();
  });

  it('returns nothing for an object without history', () => {
    expect(buildVersionWindows([], { limit: 10, nowMs: NOW_MS })).toEqual({
      entries: [],
      queryableWindows: [],
      hasMore: false,
    });
  });
});

describe('computeMetrics', () => {
  const definitions: MetricDefinition[] = [
    { id: 'executions', label: 'Executions', computePerDayRate: true },
    { id: 'latency', label: 'Latency', format: 'duration_ms' },
  ];

  it('computes per-day rates only for metrics that opt in', () => {
    expect(computeMetrics(definitions, createWindow(), { executions: 10, latency: 250 })).toEqual({
      executions: { value: 10, perDay: 5 },
      latency: { value: 250, perDay: null },
    });
  });

  it('keeps zero distinct from missing data', () => {
    expect(computeMetrics(definitions, createWindow(), { executions: 0 })).toEqual({
      executions: { value: 0, perDay: 0 },
      latency: { value: null, perDay: null },
    });
  });

  it('treats null and non-finite values as missing', () => {
    const metrics = computeMetrics(
      [...definitions, { id: 'errors', label: 'Errors', computePerDayRate: true }],
      createWindow(),
      { executions: null, latency: Number.NaN, errors: Number.POSITIVE_INFINITY }
    );

    expect(metrics).toEqual({
      executions: { value: null, perDay: null },
      latency: { value: null, perDay: null },
      errors: { value: null, perDay: null },
    });
  });

  it('returns missing values for every metric when the provider returned none for the window', () => {
    expect(computeMetrics(definitions, createWindow(), undefined)).toEqual({
      executions: { value: null, perDay: null },
      latency: { value: null, perDay: null },
    });
  });

  it('suppresses the rate for windows shorter than the minimum duration', () => {
    const shortWindow = createWindow({ durationMs: HOUR_MS - 1 });
    expect(computeMetrics(definitions, shortWindow, { executions: 3 }).executions).toEqual({
      value: 3,
      perDay: null,
    });

    const minimumWindow = createWindow({ durationMs: HOUR_MS });
    expect(computeMetrics(definitions, minimumWindow, { executions: 3 }).executions).toEqual({
      value: 3,
      perDay: 72,
    });
  });

  it('honors a custom minimum duration', () => {
    const window = createWindow({ durationMs: 10 * 60 * 1000 });
    expect(computeMetrics(definitions, window, { executions: 1 }, 0).executions.perDay).toBe(144);
  });

  it.each(['inactive', 'deleted'] as const)(
    'keeps the raw value but suppresses the rate for %s windows',
    (state) => {
      const window = createWindow({ state });
      expect(computeMetrics(definitions, window, { executions: 4 }).executions).toEqual({
        value: 4,
        perDay: null,
      });
      expect(computeMetrics(definitions, window, { executions: 0 }).executions).toEqual({
        value: 0,
        perDay: null,
      });
    }
  );
});

describe('attachComparisons', () => {
  const metric = (value: number | null, perDay: number | null = null): MetricValue => ({
    value,
    perDay,
  });

  const insight = (
    versionId: string,
    metrics: Record<string, MetricValue>,
    state: VersionWindowState = 'active'
  ): VersionInsight => ({
    window: createWindow({ versionId, state }),
    action: 'rule_update',
    actor: { username: 'elastic' },
    metrics,
  });

  const compare = (
    definition: MetricDefinition,
    current: MetricValue,
    baseline: MetricValue
  ): MetricValue['comparison'] =>
    attachComparisons(
      [insight('v2', { [definition.id]: current }), insight('v1', { [definition.id]: baseline })],
      [definition]
    )[0].metrics[definition.id].comparison;

  const breaches: MetricDefinition = {
    id: 'breaches',
    label: 'Breaches',
    computePerDayRate: true,
    lowerIsBetter: true,
    minSampleCount: 5,
  };

  it('compares each active version with the next older active version', () => {
    const versions = attachComparisons(
      [
        insight('v3', { breaches: metric(10, 5) }),
        insight('v2', { breaches: metric(20, 10) }),
        insight('v1', { breaches: metric(40, 20) }),
      ],
      [breaches]
    );

    expect(versions.map(({ baselineVersionId }) => baselineVersionId)).toEqual([
      'v2',
      'v1',
      undefined,
    ]);
    expect(versions.map(({ metrics }) => metrics.breaches)).toEqual([
      {
        value: 10,
        perDay: 5,
        comparison: {
          baselineVersionId: 'v2',
          verdict: 'improved',
          direction: 'down',
          percentChange: -50,
        },
      },
      {
        value: 20,
        perDay: 10,
        comparison: {
          baselineVersionId: 'v1',
          verdict: 'improved',
          direction: 'down',
          percentChange: -50,
        },
      },
      { value: 40, perDay: 20 },
    ]);
  });

  it.each(['inactive', 'deleted'] as const)(
    'skips an %s version as a baseline and leaves it without a comparison',
    (state) => {
      const [current, skipped, oldest] = attachComparisons(
        [
          insight('v3', { breaches: metric(10, 10) }),
          insight('v2', { breaches: metric(0) }, state),
          insight('v1', { breaches: metric(40, 10) }),
        ],
        [breaches]
      );

      expect(current.baselineVersionId).toBe('v1');
      expect(current.metrics.breaches.comparison).toEqual({
        baselineVersionId: 'v1',
        verdict: 'no_change',
        direction: 'flat',
        percentChange: 0,
      });
      expect(skipped.baselineVersionId).toBeUndefined();
      expect(skipped.metrics.breaches.comparison).toBeUndefined();
      expect(oldest.baselineVersionId).toBeUndefined();
    }
  );

  it('reports a window too short for a rate on either side', () => {
    expect(compare(breaches, metric(30, null), metric(40, 10))).toEqual({
      baselineVersionId: 'v1',
      verdict: 'insufficient_data',
      reason: 'window_too_short',
    });
    expect(compare(breaches, metric(30, 10), metric(1, null))).toEqual({
      baselineVersionId: 'v1',
      verdict: 'insufficient_data',
      reason: 'window_too_short',
    });
  });

  it('reports a low sample count instead of a 0-to-1 jump, but keeps a 10-to-0 drop', () => {
    expect(compare(breaches, metric(1, 1), metric(0, 0))).toEqual({
      baselineVersionId: 'v1',
      verdict: 'insufficient_data',
      reason: 'low_sample_count',
    });
    expect(compare(breaches, metric(0, 0), metric(10, 10))).toEqual({
      baselineVersionId: 'v1',
      verdict: 'improved',
      direction: 'down',
      percentChange: -100,
    });
  });

  it('counts the combined raw values toward the minimum sample count', () => {
    expect(compare(breaches, metric(2, 2), metric(2, 1))?.verdict).toBe('insufficient_data');
    expect(compare(breaches, metric(3, 3), metric(2, 1))).toEqual({
      baselineVersionId: 'v1',
      verdict: 'regressed',
      direction: 'up',
      percentChange: 200,
    });
  });

  it.each([
    [true, 'improved', 'regressed'],
    [false, 'regressed', 'improved'],
    [undefined, 'changed', 'changed'],
  ] as const)(
    'with lowerIsBetter %s reports %s for a drop and %s for a rise',
    (lowerIsBetter, down, up) => {
      const definition: MetricDefinition = { id: 'm', label: 'M', lowerIsBetter };
      expect(compare(definition, metric(75), metric(100))).toEqual({
        baselineVersionId: 'v1',
        verdict: down,
        direction: 'down',
        percentChange: -25,
      });
      expect(compare(definition, metric(150), metric(100))).toEqual({
        baselineVersionId: 'v1',
        verdict: up,
        direction: 'up',
        percentChange: 50,
      });
    }
  );

  it('reports 0 vs 0 as low sample count below the floor and no change without one', () => {
    expect(compare(breaches, metric(0, 0), metric(0, 0))).toEqual({
      baselineVersionId: 'v1',
      verdict: 'insufficient_data',
      reason: 'low_sample_count',
    });
    expect(compare({ ...breaches, minSampleCount: 0 }, metric(0, 0), metric(0, 0))).toEqual({
      baselineVersionId: 'v1',
      verdict: 'no_change',
      direction: 'flat',
      percentChange: 0,
    });
  });

  it('compares non-rate metrics by raw value and reports a rise from zero as +100%', () => {
    const latency: MetricDefinition = { id: 'latency', label: 'Latency', format: 'duration_ms' };
    expect(compare(latency, metric(200, 1), metric(100, 1))).toEqual({
      baselineVersionId: 'v1',
      verdict: 'changed',
      direction: 'up',
      percentChange: 100,
    });
    expect(compare(latency, metric(12), metric(0))).toEqual({
      baselineVersionId: 'v1',
      verdict: 'changed',
      direction: 'up',
      percentChange: 100,
    });
  });

  it('treats changes that round to 0.0% as no change rather than improved or regressed', () => {
    expect(compare(breaches, metric(1000, 100.03), metric(1000, 100))).toEqual({
      baselineVersionId: 'v1',
      verdict: 'no_change',
      direction: 'flat',
      percentChange: 0,
    });
    expect(compare(breaches, metric(1000, 99.97), metric(1000, 100))).toEqual({
      baselineVersionId: 'v1',
      verdict: 'no_change',
      direction: 'flat',
      percentChange: 0,
    });
  });

  it('omits the comparison when either value is missing but still names the baseline', () => {
    const [current] = attachComparisons(
      [insight('v2', { breaches: metric(null) }), insight('v1', { breaches: metric(40, 10) })],
      [breaches]
    );
    expect(current.baselineVersionId).toBe('v1');
    expect(current.metrics.breaches).toEqual({ value: null, perDay: null });
    expect(compare(breaches, metric(40, 10), metric(null))).toBeUndefined();
  });
});

describe('formatFallbackSummary', () => {
  const timestamp = '2026-01-01T00:00:00.000Z';

  it('prefers the user-provided reason', () => {
    const document = createDocument('v', timestamp, {
      reason: 'Tuned threshold',
      metadata: { restoredFrom: 2, changeCount: 3 },
    });
    expect(formatFallbackSummary(document)).toBe('Tuned threshold');
  });

  it('describes a restore', () => {
    const document = createDocument('v', timestamp, { metadata: { restoredFrom: 2 } });
    expect(formatFallbackSummary(document)).toBe('Restored from version 2');
  });

  it('counts changes', () => {
    expect(
      formatFallbackSummary(createDocument('v', timestamp, { metadata: { changeCount: 1 } }))
    ).toBe('1 change');
    expect(
      formatFallbackSummary(createDocument('v', timestamp, { metadata: { changeCount: 4 } }))
    ).toBe('4 changes');
  });

  it('falls back to the humanized action', () => {
    expect(formatFallbackSummary(createDocument('v', timestamp, { action: 'rule_update' }))).toBe(
      'Rule update'
    );
  });
});
