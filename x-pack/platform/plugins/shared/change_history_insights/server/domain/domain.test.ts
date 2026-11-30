/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChangeHistoryDocument } from '@kbn/change-history';
import type { MetricDefinition, VersionWindow } from '../../common';
import { MS_PER_DAY } from '../../common';
import { buildVersionWindows } from './build_version_windows';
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
