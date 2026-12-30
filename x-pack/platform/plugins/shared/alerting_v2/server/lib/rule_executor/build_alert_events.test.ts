/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsqlQueryResponse } from '@elastic/elasticsearch/lib/api/types';
import {
  createAlertEventsBatchBuilder,
  buildGroupHash,
  buildRecoveryAlertEvents,
  buildQueryRecoveryAlertEvents,
  buildContinuedBreachAlertEvents,
  buildNoDataAlertEvents,
  resolveAlertEventType,
  resolveRuleEventId,
  buildRuleEventId,
  UNGROUPED_GROUP_HASH,
} from './build_alert_events';
import type { BuildAlertEventsBaseOpts } from './build_alert_events';
import { createAlertEvent } from './test_utils';

type BuildFromResponseOpts = Omit<BuildAlertEventsBaseOpts, 'maxGroupsPerExecution'> & {
  esqlResponse: EsqlQueryResponse;
  maxGroupsPerExecution?: number;
};

const toRows = (esqlResponse: EsqlQueryResponse): Array<Record<string, unknown>> =>
  (esqlResponse.values ?? []).map((row) => {
    const record: Record<string, unknown> = {};
    (esqlResponse.columns ?? []).forEach((col, i) => {
      record[col.name] = row[i];
    });
    return record;
  });

function buildAlertEventsFromEsqlResponse({
  esqlResponse,
  maxGroupsPerExecution = 10000,
  ...baseOpts
}: BuildFromResponseOpts) {
  const builder = createAlertEventsBatchBuilder({ ...baseOpts, maxGroupsPerExecution });
  return builder.buildBatch(toRows(esqlResponse));
}

describe('resolveAlertEventType', () => {
  it('maps rule.kind "alert" to event type "alert" (stateful rules)', () => {
    expect(resolveAlertEventType({ kind: 'alert' })).toBe('alert');
  });

  it('maps rule.kind "signal" to event type "signal" (stateless rules)', () => {
    expect(resolveAlertEventType({ kind: 'signal' })).toBe('signal');
  });

  it('is exhaustive: throws on an unhandled rule.kind at runtime', () => {
    const unknownRule = { kind: 'not-a-rule-kind' };

    // @ts-expect-error: unknown rule.kind
    expect(() => resolveAlertEventType(unknownRule)).toThrow(
      'Unhandled rule.kind: not-a-rule-kind'
    );
  });
});

describe('createAlertEventsBatchBuilder', () => {
  beforeAll(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2025-01-01T00:00:00.000Z'));
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it('transforms ES|QL rows into alert documents', () => {
    const rows = [
      { 'host.name': 'host-a', region: 'us-east', count: 10 },
      { 'host.name': 'host-b', region: 'eu-west', count: 5 },
    ];

    const builder = createAlertEventsBatchBuilder({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name', 'region'] } },
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
      maxGroupsPerExecution: 10000,
    });

    const docs = builder.buildBatch(rows);

    expect(docs).toHaveLength(2);

    const doc1 = docs[0];
    const doc2 = docs[1];

    expect(doc1).not.toHaveProperty('@timestamp');
    expect(doc1.scheduled_timestamp).toBe('2024-12-31T23:59:00.000Z');
    expect(doc1.rule).toEqual({ id: 'rule-123', version: 1 });
    expect(doc1.group_hash).toEqual(expect.any(String));
    expect(doc1.data).toEqual({ 'host.name': 'host-a', region: 'us-east', count: 10 });
    expect(doc1.status).toBe('breached');
    expect(doc1.source).toBe('internal');
    expect(doc1.type).toBe('signal');
    expect(doc1.space_id).toBe('default');

    expect(doc2.group_hash).toEqual(expect.any(String));
    expect(doc2.data).toEqual({ 'host.name': 'host-b', region: 'eu-west', count: 5 });

    // Different grouping should produce different group_hash
    expect(doc1.group_hash).not.toEqual(doc2.group_hash);
  });

  it('leaves @timestamp unset so the ingest pipeline sets it at index time', () => {
    const { buildBatch } = createAlertEventsBatchBuilder({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
      maxGroupsPerExecution: 10000,
    });

    const [firstBatchDoc] = buildBatch([{ 'host.name': 'host-a' }]);

    jest.advanceTimersByTime(30_000);

    const [secondBatchDoc] = buildBatch([{ 'host.name': 'host-b' }]);

    expect(firstBatchDoc).not.toHaveProperty('@timestamp');
    expect(secondBatchDoc).not.toHaveProperty('@timestamp');
  });

  it('sets space_id on breached alert events from the provided spaceId', () => {
    const builder = createAlertEventsBatchBuilder({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'custom-space',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
      maxGroupsPerExecution: 10000,
    });

    const docs = builder.buildBatch([{ 'host.name': 'host-a' }]);

    expect(docs).toHaveLength(1);
    expect(docs[0].space_id).toBe('custom-space');
  });

  describe('severity', () => {
    const buildBatchOnce = (rows: Array<Record<string, unknown>>) =>
      createAlertEventsBatchBuilder({
        ruleId: 'rule-123',
        ruleVersion: 1,
        spaceId: 'default',
        ruleAttributes: { grouping: { fields: ['host.name'] } },
        scheduledTimestamp: '2024-12-31T23:59:00.000Z',
        type: 'signal',
        maxGroupsPerExecution: 10000,
      }).buildBatch(rows);

    it.each(['info', 'low', 'medium', 'high', 'critical'] as const)(
      'sets severity to %s when the row has a matching severity column',
      (severity) => {
        const [doc] = buildBatchOnce([{ 'host.name': 'host-a', severity }]);

        expect(doc.severity).toBe(severity);
      }
    );

    it('lowercases the severity value before matching', () => {
      const [doc] = buildBatchOnce([{ 'host.name': 'host-a', severity: 'CRITICAL' }]);

      expect(doc.severity).toBe('critical');
    });

    it('lowercases mixed-case severity values', () => {
      const [doc] = buildBatchOnce([{ 'host.name': 'host-a', severity: 'HiGh' }]);

      expect(doc.severity).toBe('high');
    });

    it('does not set severity when the value is not in the supported set', () => {
      const [doc] = buildBatchOnce([{ 'host.name': 'host-a', severity: 'SEV1' }]);

      expect(doc.severity).toBeUndefined();
    });

    it('does not set severity when the value is not a string', () => {
      const [doc] = buildBatchOnce([{ 'host.name': 'host-a', severity: 5 }]);

      expect(doc.severity).toBeUndefined();
    });

    it('does not set severity when the value is null', () => {
      const [doc] = buildBatchOnce([{ 'host.name': 'host-a', severity: null }]);

      expect(doc.severity).toBeUndefined();
    });

    it('does not set severity when the row has no severity column', () => {
      const [doc] = buildBatchOnce([{ 'host.name': 'host-a' }]);

      expect(doc.severity).toBeUndefined();
    });

    it('keeps the original severity value in the data attribute', () => {
      const [doc] = buildBatchOnce([{ 'host.name': 'host-a', severity: 'CRITICAL' }]);

      expect(doc.data).toEqual({ 'host.name': 'host-a', severity: 'CRITICAL' });
    });

    it('keeps the unsupported severity value in the data attribute', () => {
      const [doc] = buildBatchOnce([{ 'host.name': 'host-a', severity: 'SEV1' }]);

      expect(doc.data).toEqual({ 'host.name': 'host-a', severity: 'SEV1' });
    });
  });

  describe('events without a query row', () => {
    it('does not give a reason to continued-breach, recovered or no-data events', () => {
      const base = {
        ruleId: 'rule-123',
        ruleVersion: 1,
        spaceId: 'default',
        scheduledTimestamp: '2024-12-31T23:59:00.000Z',
        type: 'alert' as const,
      };

      const docs = [
        ...buildContinuedBreachAlertEvents({ ...base, groupHashes: ['g1'] }),
        ...buildNoDataAlertEvents({ ...base, groupHashes: ['g1'] }),
        ...buildRecoveryAlertEvents({
          ...base,
          activeGroupHashes: [{ group_hash: 'g1' }] as never,
          breachedGroupHashes: new Set<string>(),
        }),
      ];

      expect(docs.length).toBeGreaterThan(0);
      docs.forEach((doc) => expect(doc).not.toHaveProperty('reason'));
    });
  });

  describe('maxGroupsPerExecution', () => {
    const createBuilder = (maxGroupsPerExecution: number) =>
      createAlertEventsBatchBuilder({
        ruleId: 'rule-123',
        ruleVersion: 1,
        spaceId: 'default',
        ruleAttributes: { grouping: { fields: ['host.name'] } },
        scheduledTimestamp: '2024-12-31T23:59:00.000Z',
        type: 'alert',
        maxGroupsPerExecution,
      });

    it('drops rows that would introduce a new group past the limit', () => {
      const builder = createBuilder(2);

      const docs = builder.buildBatch([
        { 'host.name': 'host-a' },
        { 'host.name': 'host-b' },
        { 'host.name': 'host-c' },
      ]);

      // Kept the first 2 distinct groups; the 3rd is dropped (rows in - events out).
      expect(docs).toHaveLength(2);
    });

    it('keeps emitting rows for groups already seen even past the limit', () => {
      const builder = createAlertEventsBatchBuilder({
        ruleId: 'rule-123',
        ruleVersion: 1,
        spaceId: 'default',
        ruleAttributes: { grouping: { fields: ['host.name'] } },
        scheduledTimestamp: '2024-12-31T23:59:00.000Z',
        type: 'alert',
        maxGroupsPerExecution: 2,
      });

      const docs = builder.buildBatch([
        { 'host.name': 'host-a' },
        { 'host.name': 'host-b' },
        // Repeats of already-seen groups still pass despite being at the cap.
        { 'host.name': 'host-a' },
        { 'host.name': 'host-b' },
        // A brand-new group is dropped.
        { 'host.name': 'host-c' },
      ]);

      // 4 rows for the 2 seen groups pass; the brand-new 5th group is dropped.
      expect(docs).toHaveLength(4);
    });

    it('never drops an active group, even once the cap is full', () => {
      const groupKeyFields = ['host.name'];
      const hashFor = (host: string) =>
        buildGroupHash({
          rowDoc: { 'host.name': host },
          groupKeyFields,
        });

      const builder = createAlertEventsBatchBuilder({
        ruleId: 'rule-123',
        ruleVersion: 1,
        spaceId: 'default',
        ruleAttributes: { grouping: { fields: groupKeyFields } },
        scheduledTimestamp: '2024-12-31T23:59:00.000Z',
        type: 'alert',
        maxGroupsPerExecution: 1,
        // host-c already has an episode; it must survive even though host-a fills the cap.
        activeGroupHashes: new Set([hashFor('host-c')]),
      });

      const docs = builder.buildBatch([
        { 'host.name': 'host-a' }, // new group, fills the cap
        { 'host.name': 'host-b' }, // new group past the cap -> dropped
        { 'host.name': 'host-c' }, // active group -> always kept
      ]);

      const keptHosts = docs.map((doc) => (doc.data as { 'host.name': string })['host.name']);
      expect(keptHosts).toEqual(['host-a', 'host-c']);
      // Only the brand-new host-b was shed; the active host-c is never counted as dropped.
      expect(builder.droppedGroupCount).toBe(1);
    });

    it('applies the cap across multiple batches from the same builder', () => {
      const builder = createBuilder(2);

      const batch1 = builder.buildBatch([{ 'host.name': 'host-a' }, { 'host.name': 'host-b' }]);
      const batch2 = builder.buildBatch([{ 'host.name': 'host-c' }, { 'host.name': 'host-d' }]);

      // First batch fills the cap (2 groups); the second batch is all new -> dropped.
      expect(batch1).toHaveLength(2);
      expect(batch2).toHaveLength(0);
    });

    it('does not apply the cap when the rule has no grouping fields', () => {
      // Without `grouping.fields` the whole run is a single series (one group), so
      // the cap can never collide with `alerts.max` (which already bounds rows
      // upstream). Every row still becomes a rule event; nothing is dropped.
      const builder = createAlertEventsBatchBuilder({
        ruleId: 'rule-123',
        ruleVersion: 1,
        spaceId: 'default',
        ruleAttributes: { grouping: { fields: [] } },
        scheduledTimestamp: '2024-12-31T23:59:00.000Z',
        type: 'alert',
        maxGroupsPerExecution: 2,
      });

      const docs = builder.buildBatch([
        { 'host.name': 'host-a' },
        { 'host.name': 'host-b' },
        { 'host.name': 'host-c' },
        { 'host.name': 'host-d' },
      ]);

      expect(docs).toHaveLength(4);
      expect(builder.droppedGroupCount).toBe(0);
    });

    it('does not drop anything when the group count stays within the limit', () => {
      const builder = createBuilder(10);

      const docs = builder.buildBatch([
        { 'host.name': 'host-a' },
        { 'host.name': 'host-b' },
        { 'host.name': 'host-c' },
      ]);

      expect(docs).toHaveLength(3);
    });

    it('keeps non-dropped rows deterministic regardless of drops (index advances per row)', () => {
      const cappedDocs = createBuilder(1).buildBatch([
        { 'host.name': 'host-a' },
        { 'host.name': 'host-b' },
      ]);
      const uncappedDocs = createBuilder(10).buildBatch([
        { 'host.name': 'host-a' },
        { 'host.name': 'host-b' },
      ]);

      // The first (kept) row must hash identically whether or not later rows
      // were dropped: a grouped hash depends only on the group field values.
      expect(cappedDocs).toHaveLength(1);
      expect(cappedDocs[0].group_hash).toBe(uncappedDocs[0].group_hash);
    });
  });

  describe('ungrouped rules (single series)', () => {
    const buildUngrouped = (
      rows: Array<Record<string, unknown>>,
      overrides: Partial<BuildAlertEventsBaseOpts> = {}
    ) =>
      createAlertEventsBatchBuilder({
        ruleId: 'rule-123',
        ruleVersion: 1,
        spaceId: 'default',
        ruleAttributes: { grouping: undefined },
        scheduledTimestamp: '2024-12-31T23:59:00.000Z',
        type: 'alert',
        maxGroupsPerExecution: 10000,
        ...overrides,
      }).buildBatch(rows);

    it('emits one rule event per row, all sharing UNGROUPED_GROUP_HASH', () => {
      const docs = buildUngrouped([
        { 'host.name': 'host-a' },
        { 'host.name': 'host-b' },
        { 'host.name': 'host-c' },
      ]);

      expect(docs).toHaveLength(3);
      expect(docs.map((doc) => doc.group_hash)).toEqual([
        UNGROUPED_GROUP_HASH,
        UNGROUPED_GROUP_HASH,
        UNGROUPED_GROUP_HASH,
      ]);
      // Each row keeps its own data even though the group is shared.
      expect(docs.map((doc) => doc.data)).toEqual([
        { 'host.name': 'host-a' },
        { 'host.name': 'host-b' },
        { 'host.name': 'host-c' },
      ]);
    });

    it('produces a hash that is stable across runs (scheduledTimestamp independent)', () => {
      const [run1] = buildUngrouped([{ foo: 'bar' }], {
        scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      });
      const [run2] = buildUngrouped([{ foo: 'bar' }], {
        scheduledTimestamp: '2025-01-01T00:05:00.000Z',
      });

      expect(run1.group_hash).toBe(UNGROUPED_GROUP_HASH);
      expect(run2.group_hash).toBe(UNGROUPED_GROUP_HASH);
    });

    it('treats an empty grouping.fields array the same as no grouping', () => {
      const [doc] = buildUngrouped([{ foo: 'bar' }], {
        ruleAttributes: { grouping: { fields: [] } },
      });

      expect(doc.group_hash).toBe(UNGROUPED_GROUP_HASH);
    });
  });
});

describe('buildRecoveryAlertEvents', () => {
  beforeAll(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2025-01-01T00:00:00.000Z'));
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it('creates recovered events for active groups not in the breached set', () => {
    const events = buildRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      activeGroupHashes: [{ group_hash: 'hash-a' }, { group_hash: 'hash-b' }],
      breachedGroupHashes: new Set(['hash-a']),
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      scheduled_timestamp: '2024-12-31T23:59:00.000Z',
      rule: { id: 'rule-123', version: 1 },
      group_hash: 'hash-b',
      data: {},
      status: 'recovered',
      source: 'internal',
      type: 'signal',
      space_id: 'default',
    });
  });

  it('returns empty array when all active groups are still breaching', () => {
    const events = buildRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      activeGroupHashes: [{ group_hash: 'hash-a' }],
      breachedGroupHashes: new Set(['hash-a']),
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toEqual([]);
  });

  it('returns recovered events for all active groups when none are breaching', () => {
    const events = buildRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      activeGroupHashes: [{ group_hash: 'hash-a' }, { group_hash: 'hash-b' }],
      breachedGroupHashes: new Set(),
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toHaveLength(2);
    expect(events.map((e) => e.group_hash)).toEqual(['hash-a', 'hash-b']);
    expect(events.every((e) => e.status === 'recovered')).toBe(true);
  });

  it('returns empty array when there are no active groups', () => {
    const events = buildRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      activeGroupHashes: [],
      breachedGroupHashes: new Set(['hash-a']),
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toEqual([]);
  });

  it('sets space_id on recovered alert events from the provided spaceId', () => {
    const events = buildRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'custom-space',
      activeGroupHashes: [{ group_hash: 'hash-a' }],
      breachedGroupHashes: new Set(),
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toHaveLength(1);
    expect(events[0].space_id).toBe('custom-space');
  });

  describe('with dataPresentGroupHashes', () => {
    it('only recovers absent groups that still have data', () => {
      const events = buildRecoveryAlertEvents({
        ruleId: 'rule-123',
        ruleVersion: 1,
        spaceId: 'default',
        activeGroupHashes: [
          { group_hash: 'hash-a' },
          { group_hash: 'hash-b' },
          { group_hash: 'hash-c' },
        ],
        breachedGroupHashes: new Set(['hash-a']),
        // hash-b has data (recovers); hash-c has no data (left for no-data step).
        dataPresentGroupHashes: new Set(['hash-b']),
        scheduledTimestamp: '2024-12-31T23:59:00.000Z',
        type: 'signal',
      });

      expect(events).toHaveLength(1);
      expect(events[0].group_hash).toBe('hash-b');
      expect(events[0].status).toBe('recovered');
    });

    it('recovers all absent groups when dataPresentGroupHashes is undefined (fallback)', () => {
      const events = buildRecoveryAlertEvents({
        ruleId: 'rule-123',
        ruleVersion: 1,
        spaceId: 'default',
        activeGroupHashes: [{ group_hash: 'hash-a' }, { group_hash: 'hash-b' }],
        breachedGroupHashes: new Set(['hash-a']),
        dataPresentGroupHashes: undefined,
        scheduledTimestamp: '2024-12-31T23:59:00.000Z',
        type: 'signal',
      });

      expect(events).toHaveLength(1);
      expect(events[0].group_hash).toBe('hash-b');
    });
  });
});

describe('buildContinuedBreachAlertEvents', () => {
  beforeAll(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2025-01-01T00:00:00.000Z'));
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it('creates breached events with an empty data payload for the supplied group hashes', () => {
    const events = buildContinuedBreachAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      groupHashes: ['hash-a', 'hash-b'],
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toHaveLength(2);
    expect(events[0]).toEqual({
      scheduled_timestamp: '2024-12-31T23:59:00.000Z',
      rule: { id: 'rule-123', version: 1 },
      group_hash: 'hash-a',
      data: {},
      status: 'breached',
      source: 'internal',
      type: 'signal',
      space_id: 'default',
    });
    expect(events.every((e) => e.status === 'breached')).toBe(true);
  });

  it('returns an empty array when there are no group hashes', () => {
    const events = buildContinuedBreachAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      groupHashes: [],
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toEqual([]);
  });
});

describe('buildNoDataAlertEvents', () => {
  beforeAll(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2025-01-01T00:00:00.000Z'));
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it('creates no_data events with an empty data payload for the supplied group hashes', () => {
    const events = buildNoDataAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      groupHashes: ['hash-a', 'hash-b'],
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toHaveLength(2);
    expect(events[0]).toEqual({
      scheduled_timestamp: '2024-12-31T23:59:00.000Z',
      rule: { id: 'rule-123', version: 1 },
      group_hash: 'hash-a',
      data: {},
      status: 'no_data',
      source: 'internal',
      type: 'signal',
      space_id: 'default',
    });
    expect(events.map((e) => e.group_hash)).toEqual(['hash-a', 'hash-b']);
    expect(events.every((e) => e.status === 'no_data')).toBe(true);
  });

  it('returns an empty array when there are no group hashes', () => {
    const events = buildNoDataAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      groupHashes: [],
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toEqual([]);
  });

  it('sets space_id on no_data alert events from the provided spaceId', () => {
    const events = buildNoDataAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'custom-space',
      groupHashes: ['hash-a'],
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toHaveLength(1);
    expect(events[0].space_id).toBe('custom-space');
  });
});

describe('buildQueryRecoveryAlertEvents', () => {
  beforeAll(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2025-01-01T00:00:00.000Z'));
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it('creates recovered events for active groups matching the recovery query', () => {
    const esqlResponse: EsqlQueryResponse = {
      columns: [
        { name: 'host.name', type: 'keyword' },
        { name: 'status', type: 'keyword' },
      ],
      values: [['host-a', 'ok']],
    };

    // Build a breached event first to know the expected group_hash
    const breachedEvents = buildAlertEventsFromEsqlResponse({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      esqlResponse: {
        columns: [{ name: 'host.name', type: 'keyword' }],
        values: [['host-a']],
      },
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    const activeGroupHash = breachedEvents[0].group_hash;

    const events = buildQueryRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      activeGroupHashes: [{ group_hash: activeGroupHash }],
      breachedGroupHashes: new Set(),
      rows: toRows(esqlResponse),
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      scheduled_timestamp: '2024-12-31T23:59:00.000Z',
      rule: { id: 'rule-123', version: 1 },
      group_hash: activeGroupHash,
      data: { 'host.name': 'host-a', status: 'ok' },
      status: 'recovered',
      source: 'internal',
      type: 'signal',
      space_id: 'default',
    });
  });

  it('returns empty array when recovery query returns no rows', () => {
    const events = buildQueryRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      activeGroupHashes: [{ group_hash: 'hash-a' }],
      breachedGroupHashes: new Set(),
      rows: [],
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toEqual([]);
  });

  it('ignores recovery query rows that do not match any active group', () => {
    const esqlResponse: EsqlQueryResponse = {
      columns: [{ name: 'host.name', type: 'keyword' }],
      values: [['host-unknown']],
    };

    const events = buildQueryRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      activeGroupHashes: [{ group_hash: 'hash-not-matching' }],
      breachedGroupHashes: new Set(),
      rows: toRows(esqlResponse),
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toEqual([]);
  });

  it('deduplicates when multiple recovery rows produce the same group hash', () => {
    const esqlResponse: EsqlQueryResponse = {
      columns: [
        { name: 'host.name', type: 'keyword' },
        { name: 'msg', type: 'keyword' },
      ],
      values: [
        ['host-a', 'recovered-1'],
        ['host-a', 'recovered-2'],
      ],
    };

    const breachedEvents = buildAlertEventsFromEsqlResponse({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      esqlResponse: {
        columns: [{ name: 'host.name', type: 'keyword' }],
        values: [['host-a']],
      },
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    const activeGroupHash = breachedEvents[0].group_hash;

    const events = buildQueryRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      activeGroupHashes: [{ group_hash: activeGroupHash }],
      breachedGroupHashes: new Set(),
      rows: toRows(esqlResponse),
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toHaveLength(1);
    expect(events[0].group_hash).toBe(activeGroupHash);
    expect(events[0].data).toEqual({ 'host.name': 'host-a', msg: 'recovered-1' });
  });

  it('excludes groups that are breaching this run even when the recovery query matches them', () => {
    const esqlResponse: EsqlQueryResponse = {
      columns: [{ name: 'host.name', type: 'keyword' }],
      values: [['host-a']],
    };

    const breachedEvents = buildAlertEventsFromEsqlResponse({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      esqlResponse,
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    const activeGroupHash = breachedEvents[0].group_hash;

    const events = buildQueryRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      activeGroupHashes: [{ group_hash: activeGroupHash }],
      // host-a is breaching this run: breach wins, no recovery event.
      breachedGroupHashes: new Set([activeGroupHash]),
      rows: toRows(esqlResponse),
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toEqual([]);
  });

  it('sets space_id on query-recovered alert events from the provided spaceId', () => {
    const esqlResponse: EsqlQueryResponse = {
      columns: [{ name: 'host.name', type: 'keyword' }],
      values: [['host-a']],
    };

    const breachedEvents = buildAlertEventsFromEsqlResponse({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'custom-space',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      esqlResponse,
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    const events = buildQueryRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'custom-space',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      activeGroupHashes: [{ group_hash: breachedEvents[0].group_hash }],
      breachedGroupHashes: new Set(),
      rows: toRows(esqlResponse),
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
    });

    expect(events).toHaveLength(1);
    expect(events[0].space_id).toBe('custom-space');
  });

  it('recovers the single ungrouped series from recovery-query rows', () => {
    // An ungrouped rule's recovery rows collapse to UNGROUPED_GROUP_HASH, which
    // matches the same single active group the breach path produced — so the one
    // series recovers regardless of each row's content.
    const events = buildQueryRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: undefined },
      activeGroupHashes: [{ group_hash: UNGROUPED_GROUP_HASH }],
      breachedGroupHashes: new Set(),
      rows: toRows({
        columns: [{ name: 'host.name', type: 'keyword' }],
        values: [['host-a'], ['host-b']],
      }),
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'alert',
    });

    expect(events).toHaveLength(1);
    expect(events[0].group_hash).toBe(UNGROUPED_GROUP_HASH);
    // Keeps the first matching row's data for the single series.
    expect(events[0].data).toEqual({ 'host.name': 'host-a' });
  });
});

describe('resolveRuleEventId', () => {
  const row = { _deduplication_id: 'doc-1', 'host.name': 'a' };

  it('derives the id from space, rule, and the _deduplication_id value only', () => {
    const event = createAlertEvent({
      space_id: 'default',
      rule: { id: 'rule-1', version: 1 },
      status: 'breached',
      data: row,
    });

    expect(resolveRuleEventId(event)).toBe(
      buildRuleEventId({ spaceId: 'default', ruleId: 'rule-1', deduplicationId: 'doc-1' })
    );
  });

  it('is stable across runs: scheduled timestamp, group hash, and other columns do not matter', () => {
    const a = createAlertEvent({
      status: 'breached',
      scheduled_timestamp: '2025-01-01T00:00:00.000Z',
      group_hash: 'g1',
      data: { ...row, message: 'first', _id: 'x', _version: 1 },
    });
    const b = createAlertEvent({
      status: 'breached',
      scheduled_timestamp: '2025-01-01T00:05:00.000Z',
      group_hash: 'g2',
      data: { ...row, message: 'second', _id: 'y', _version: 2 },
    });

    expect(resolveRuleEventId(a)).toBe(resolveRuleEventId(b));
  });

  it.each([
    ['space', { space_id: 'other' }],
    ['rule', { rule: { id: 'rule-2', version: 1 } }],
    ['_deduplication_id', { data: { ...row, _deduplication_id: 'doc-2' } }],
  ])('changes when the %s changes', (_label, override) => {
    const base = createAlertEvent({
      space_id: 'default',
      rule: { id: 'rule-1', version: 1 },
      status: 'breached',
      data: row,
    });
    const changed = createAlertEvent({
      space_id: 'default',
      rule: { id: 'rule-1', version: 1 },
      status: 'breached',
      data: row,
      ...override,
    });

    expect(resolveRuleEventId(changed)).not.toBe(resolveRuleEventId(base));
  });

  it.each([
    ['a number', 42, '42'],
    ['a boolean', true, 'true'],
    ['a multi-value array', ['10.0.0.1', '10.0.0.2'], '["10.0.0.1","10.0.0.2"]'],
  ])('serialises %s deterministically', (_label, value, serialised) => {
    const event = createAlertEvent({
      space_id: 'default',
      rule: { id: 'rule-1', version: 1 },
      status: 'breached',
      data: { _deduplication_id: value },
    });

    expect(resolveRuleEventId(event)).toBe(
      buildRuleEventId({ spaceId: 'default', ruleId: 'rule-1', deduplicationId: serialised })
    );
  });

  it('scopes the id to the episode and its lifecycle phase once the director has assigned them', () => {
    const withEpisode = createAlertEvent({
      space_id: 'default',
      rule: { id: 'rule-1', version: 1 },
      status: 'breached',
      type: 'alert',
      data: row,
      alert: { id: 'episode-1', status: 'active' },
    });
    const previousState = { last_episode_phase_started_at: '2025-01-01T00:00:00.000Z' };

    expect(resolveRuleEventId(withEpisode, previousState)).toBe(
      buildRuleEventId({
        spaceId: 'default',
        ruleId: 'rule-1',
        lifecycle: {
          episodeId: 'episode-1',
          status: 'active',
          phaseStartedAt: '2025-01-01T00:00:00.000Z',
        },
        deduplicationId: 'doc-1',
      })
    );
    expect(resolveRuleEventId(withEpisode, previousState)).not.toBe(
      buildRuleEventId({ spaceId: 'default', ruleId: 'rule-1', deduplicationId: 'doc-1' })
    );
  });

  const inEpisode = (alert: { id: string; status: 'pending' | 'active'; status_count?: number }) =>
    createAlertEvent({ status: 'breached', type: 'alert', data: row, alert });

  it('gives a stable value the same id while the episode holds one status', () => {
    const previousState = { last_episode_phase_started_at: null };
    expect(
      resolveRuleEventId(inEpisode({ id: 'episode-1', status: 'active' }), previousState)
    ).toBe(resolveRuleEventId(inEpisode({ id: 'episode-1', status: 'active' }), previousState));
  });

  it('gives a stable value a new id when the episode changes status (pending → active)', () => {
    const previousState = { last_episode_phase_started_at: null };
    expect(
      resolveRuleEventId(inEpisode({ id: 'episode-1', status: 'pending' }), previousState)
    ).not.toBe(resolveRuleEventId(inEpisode({ id: 'episode-1', status: 'active' }), previousState));
  });

  it('gives every evaluation of a counted pending phase its own id', () => {
    const previousState = { last_episode_phase_started_at: '2025-01-01T00:00:00.000Z' };
    expect(
      resolveRuleEventId(
        inEpisode({ id: 'episode-1', status: 'pending', status_count: 1 }),
        previousState
      )
    ).not.toBe(
      resolveRuleEventId(
        inEpisode({ id: 'episode-1', status: 'pending', status_count: 2 }),
        previousState
      )
    );
  });

  it('gives a re-activation after a recovering phase a new id via the phase entry time', () => {
    const active = inEpisode({ id: 'episode-1', status: 'active' });
    expect(
      resolveRuleEventId(active, { last_episode_phase_started_at: '2025-01-01T00:00:00.000Z' })
    ).not.toBe(
      resolveRuleEventId(active, { last_episode_phase_started_at: '2025-01-01T00:10:00.000Z' })
    );
  });

  it('gives a stable value a new id in a new episode', () => {
    expect(resolveRuleEventId(inEpisode({ id: 'episode-1', status: 'active' }))).not.toBe(
      resolveRuleEventId(inEpisode({ id: 'episode-2', status: 'active' }))
    );
  });

  it('does not treat the source metadata columns as an identity on their own', () => {
    const event = createAlertEvent({
      status: 'breached',
      data: { _id: 'doc-1', _index: 'logs-000001', _version: 2, 'host.name': 'a' },
    });
    expect(resolveRuleEventId(event)).toBeUndefined();
  });

  it.each([
    ['absent', {}],
    ['null', { _deduplication_id: null }],
    ['an empty string', { _deduplication_id: '' }],
  ])('returns undefined when _deduplication_id is %s', (_label, data) => {
    const event = createAlertEvent({ status: 'breached', data: { ...data, 'host.name': 'a' } });
    expect(resolveRuleEventId(event)).toBeUndefined();
  });

  it.each(['recovered', 'no_data'] as const)('returns undefined for %s events', (status) => {
    const event = createAlertEvent({ status, data: row });
    expect(resolveRuleEventId(event)).toBeUndefined();
  });

  it('returns undefined for continued-breach events, which carry no row data', () => {
    const event = createAlertEvent({ status: 'breached', data: {} });
    expect(resolveRuleEventId(event)).toBeUndefined();
  });
});

describe('routing.tags', () => {
  const routingTags = ['sre', 'payments'];

  it('writes routing.tags on a breached alert event and omits the field when the rule has none', () => {
    const withTags = createAlertEventsBatchBuilder({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'alert',
      maxGroupsPerExecution: 10000,
      routingTags,
    }).buildBatch([{ 'host.name': 'host-a' }]);

    expect(withTags[0].routing).toEqual({ tags: routingTags });

    const withoutTags = createAlertEventsBatchBuilder({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'alert',
      maxGroupsPerExecution: 10000,
    }).buildBatch([{ 'host.name': 'host-a' }]);

    expect(withoutTags[0]).not.toHaveProperty('routing');

    const emptyTags = createAlertEventsBatchBuilder({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'alert',
      maxGroupsPerExecution: 10000,
      routingTags: [],
    }).buildBatch([{ 'host.name': 'host-a' }]);

    expect(emptyTags[0]).not.toHaveProperty('routing');
  });

  it('writes routing.tags on recovered and no-data alert events', () => {
    const [recovered] = buildRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      activeGroupHashes: [{ group_hash: 'hash-a' }],
      breachedGroupHashes: new Set(),
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'alert',
      routingTags,
    });
    const [noData] = buildNoDataAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      groupHashes: ['hash-a'],
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'alert',
      routingTags,
    });

    expect(recovered.routing).toEqual({ tags: routingTags });
    expect(noData.routing).toEqual({ tags: routingTags });
  });

  it('writes routing.tags on continued-breach and query-recovery alert events', () => {
    const [continued] = buildContinuedBreachAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      groupHashes: ['hash-a'],
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'alert',
      routingTags,
    });
    const [queryRecovered] = buildQueryRecoveryAlertEvents({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      activeGroupHashes: [
        {
          group_hash: buildGroupHash({
            rowDoc: { 'host.name': 'host-a' },
            groupKeyFields: ['host.name'],
          }),
        },
      ],
      breachedGroupHashes: new Set(),
      rows: [{ 'host.name': 'host-a' }],
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'alert',
      routingTags,
    });

    expect(continued.routing).toEqual({ tags: routingTags });
    expect(queryRecovered.routing).toEqual({ tags: routingTags });
  });

  it('omits routing.tags on signal events even when the rule carries tags', () => {
    const [doc] = createAlertEventsBatchBuilder({
      ruleId: 'rule-123',
      ruleVersion: 1,
      spaceId: 'default',
      ruleAttributes: { grouping: { fields: ['host.name'] } },
      scheduledTimestamp: '2024-12-31T23:59:00.000Z',
      type: 'signal',
      maxGroupsPerExecution: 10000,
      routingTags,
    }).buildBatch([{ 'host.name': 'host-a' }]);

    expect(doc).not.toHaveProperty('routing');
  });
});
