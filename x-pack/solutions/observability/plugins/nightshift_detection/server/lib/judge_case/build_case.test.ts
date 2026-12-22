/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { buildCase } from './build_case';
import { JUDGE_CASE_SETTINGS } from './constants';
import { createEvidenceReader } from './evidence_reader';
import type { EvidenceReader } from './evidence_reader';
import type { ReadEvidenceResult } from './evidence_types';
import type { CaseCandidate, CaseEvent, CaseMember, CaseSignal } from './judge_case_types';
import { runEvidence } from './run_evidence';
import { InMemoryActivityLog } from '../../test_utils/in_memory_activity_log';

jest.mock('./run_evidence');

const runEvidenceMock = jest.mocked(runEvidence);

const FOUND: ReadEvidenceResult = {
  result: 'found',
  rows: [{ n: 1 }],
  rows_read: 1,
  rows_truncated: false,
  cells_truncated: false,
};

const BUCKET_END = Date.UTC(2026, 11, 1, 10, 31);

const signal = {
  group_hash: 'own',
  status: 'breached',
  type: 'signal',
  source: 'nightshift',
  space_id: 'default',
  scheduled_timestamp: '2026-12-01T10:31:00.000Z',
  '@timestamp': '2026-12-01T10:31:00.000Z',
  data: {
    fingerprint: 'known_failures_rise:ki-timeouts',
    rule_id: 'rule-1',
    source_id: 'source-1',
    strategy: 'known_failures',
    strategy_version: 3,
    entity: { type: 'service', name: 'checkout' },
    bucket_start: BUCKET_END - 60_000,
    bucket_end: BUCKET_END,
    value: 11,
    unit: 'count',
    title: 'signal title',
    description: 'More errors than usual',
    importance: 60,
    evidence_esql: 'FROM signal',
    role: 'primary',
    compare_with_normal: true,
    quiet_period_minutes: 10,
    details: {
      check: 'lasting_rise',
      ki_id: 'ki-timeouts',
      linked_feature_ids: ['f1'],
      p_value: 0.001,
      source_title: 'Checkout logs',
      value_is: 'above_normal',
    },
  },
} as unknown as CaseSignal;

const member = (hash: string, title = `member ${hash}`): CaseMember => ({
  group_hash: hash,
  title,
  evidence_esql: `FROM ${hash}`,
  source_id: 'source-1',
  entity: { type: 'service', name: hash },
  strategy: 'known_failures',
  unit: 'count',
  importance: 50,
});

const event = (id: string, members: CaseMember[], extra: Partial<CaseEvent> = {}): CaseEvent => ({
  id,
  title: `event ${id}`,
  summary: `summary ${id}`,
  status: 'open',
  members,
  ...extra,
});

const candidate = (ev: CaseEvent, reasons: string[] = ['same service']): CaseCandidate => ({
  event: ev,
  relation: 'same_entity',
  via: 'checkout',
  minutes_apart: 4,
  score: 4,
  reasons,
});

/** A reader that answers from a table, `found` by default, and records the order of reads. */
const fakeReader = (
  answers: Record<string, ReadEvidenceResult> = {}
): EvidenceReader & { reads: string[] } => {
  const reads: string[] = [];
  return {
    reads,
    read: (query: string) => {
      reads.push(query);
      return Promise.resolve(answers[query] ?? FOUND);
    },
    stats: () => ({
      max_queries: JUDGE_CASE_SETTINGS.max_evidence_queries_per_run,
      started: reads.length,
      skipped: 0,
    }),
  };
};

const base = { signal };

describe('buildCase', () => {
  beforeEach(() => {
    runEvidenceMock.mockReset();
    runEvidenceMock.mockResolvedValue({
      result: 'found',
      rows: [{ n: 1 }],
      rows_read: 1,
      rows_truncated: false,
      cells_truncated: false,
    });
  });

  it('new_event holds the signal and E1 only', async () => {
    const reader = fakeReader();

    const { case: result, diagnostics } = await buildCase({ ...base, kind: 'new_event', reader });

    expect(result.kind).toBe('new_event');
    expect(result).not.toHaveProperty('candidates');
    expect(result.evidence).toEqual([
      { id: 'E1', ki_id: 'ki-timeouts', query: 'FROM signal', result: 'found' },
    ]);
    expect(diagnostics.skipped_evidence).toEqual({ query_cap: 0, case_budget: 0 });
    expect(diagnostics.budget).toMatchObject({
      max_evidence_chars: 60_000,
      over_budget: false,
    });
  });

  it('keeps what the judge does not read in the diagnostics, not in the case', async () => {
    const { case: result } = await buildCase({ ...base, kind: 'new_event', reader: fakeReader() });

    expect(Object.keys(result).sort()).toEqual(['evidence', 'kind', 'signal']);
  });

  it('join numbers up to 2 members per candidate E2 to En and skips the signal own member', async () => {
    const reader = fakeReader();
    const first = event('ev1', [member('a'), member('own'), member('b'), member('c')]);
    const second = event('ev2', [member('d'), member('e'), member('f')]);

    const { case: result, diagnostics } = await buildCase({
      ...base,
      kind: 'join',
      reader,
      candidates: [candidate(first), candidate(second)],
    });
    const candidates = result.candidates ?? [];

    expect(result.evidence.map(({ id }) => id)).toEqual(['E1', 'E2', 'E3', 'E4', 'E5']);
    expect(reader.reads).toEqual(['FROM signal', 'FROM a', 'FROM b', 'FROM d', 'FROM e']);
    expect(candidates.map(({ event: { members } }) => members.map((m) => m.evidence_id))).toEqual([
      ['E2', 'E3'],
      ['E4', 'E5'],
    ]);
    expect(candidates[0]).toMatchObject({
      relation: 'same_entity',
      via: 'checkout',
      minutes_apart: 4,
      score: 4,
      reasons: ['same service'],
    });
    expect(JSON.stringify(candidates)).not.toContain('evidence_esql');
    expect(diagnostics.omitted.members).toBe(2);
  });

  it('new_episode numbers the closed event evidence E2 to En after E1', async () => {
    const reader = fakeReader();
    const closed = event('old', [member('a'), member('b'), member('c')]);

    const { case: result } = await buildCase({
      ...base,
      kind: 'new_episode',
      reader,
      event: closed,
    });

    expect(result.evidence.map(({ id }) => id)).toEqual(['E1', 'E2', 'E3']);
    expect(result.closed_event?.members.map((m) => [m.group_hash, m.evidence_id])).toEqual([
      ['a', 'E2'],
      ['b', 'E3'],
    ]);
  });

  it('new_episode keeps an earlier reading of the signal series and skips one with its query', async () => {
    const reader = fakeReader();
    const earlier = { ...member('own'), evidence_esql: 'FROM own earlier' };
    const sameReading = { ...member('own'), evidence_esql: 'FROM signal' };
    const otherSeries = { ...member('other'), evidence_esql: 'FROM signal' };
    const closed = event('old', [earlier, sameReading, otherSeries]);

    const { case: result, diagnostics } = await buildCase({
      ...base,
      kind: 'new_episode',
      reader,
      event: closed,
    });

    expect(reader.reads).toEqual(['FROM signal', 'FROM own earlier']);
    expect(result.evidence.map(({ id }) => id)).toEqual(['E1', 'E2']);
    expect(diagnostics.omitted.members).toBe(2);
  });

  it('join plans a query once across candidates, so a repeat does not take a member slot', async () => {
    const reader = fakeReader();
    const shared = { ...member('x'), evidence_esql: 'FROM shared' };
    const repeat = { ...member('y'), evidence_esql: 'FROM shared' };
    const first = event('ev1', [shared]);
    const second = event('ev2', [repeat, member('c'), member('d')]);

    const { case: result, diagnostics } = await buildCase({
      ...base,
      kind: 'join',
      reader,
      candidates: [candidate(first), candidate(second)],
    });

    expect(reader.reads).toEqual(['FROM signal', 'FROM shared', 'FROM c', 'FROM d']);
    expect(result.evidence.map(({ id }) => id)).toEqual(['E1', 'E2', 'E3', 'E4']);
    expect(diagnostics.omitted.members).toBe(1);
    // The repeat is not unread: its rows are already under E2.
    expect(result.candidates?.[1].event.unread_member_titles).toBeUndefined();
  });

  it('still reports the query cap when the budget then drops the skipped item', async () => {
    const reader = createEvidenceReader({
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
      maxQueries: 2,
    });

    const { case: result, diagnostics } = await buildCase({
      ...base,
      kind: 'join',
      reader,
      candidates: [candidate(event('ev', [member('a'), member('b')]))],
      maxEvidenceChars: 1,
    });

    expect(diagnostics.skipped_evidence.query_cap).toBe(1);
    expect(result.evidence[2]).toMatchObject({ result: 'skipped', reason: 'query_cap' });
  });

  describe('the signal', () => {
    const build = async (stored: CaseSignal) =>
      (await buildCase({ ...base, signal: stored, kind: 'new_event', reader: fakeReader() })).case;

    it('shows the signal without engine ids, internals and @timestamp, with one window and one measure, and every other field as stored', async () => {
      const { signal: view } = await build(signal);

      expect(view).toEqual({
        title: 'signal title',
        description: 'More errors than usual',
        importance: 60,
        entity: { type: 'service', name: 'checkout' },
        status: 'breached',
        window: { from: '2026-12-01T10:30:00.000Z', to: '2026-12-01T10:31:00.000Z' },
        measure: { value: 11, unit: 'count', meaning: 'above_normal' },
        strategy: 'known_failures',
        details: {
          check: 'lasting_rise',
          linked_feature_ids: ['f1'],
          p_value: 0.001,
          source_title: 'Checkout logs',
        },
      });
      expect(view).not.toHaveProperty('data');
    });

    it('leaves the Alerting v2 fields a stored signal can carry out of the view', async () => {
      const withAlertFields = {
        ...signal,
        alert: { id: 'episode-1', status: 'active', status_count: 3 },
        routing: { tags: ['nightshift'] },
        reason: 'the rate stayed above normal',
      } as unknown as CaseSignal;

      const { signal: view } = await build(withAlertFields);

      expect(view.status).toBe('breached');
      expect(view).not.toHaveProperty('alert');
      expect(view).not.toHaveProperty('routing');
      expect(view).not.toHaveProperty('reason');
    });

    it('has a measure without value or meaning when the signal has none', async () => {
      const { value: _value, ...noValue } = signal.data;
      const { value_is: _is, ...details } = signal.data.details;
      const noData = {
        ...signal,
        status: 'no_data',
        data: { ...noValue, details },
      } as unknown as CaseSignal;

      expect((await build(noData)).signal.measure).toEqual({ unit: 'count' });
    });

    it('keeps the details of another strategy and a severity that is set', async () => {
      const other = {
        ...signal,
        severity: 'high',
        data: { ...signal.data, details: { custom_score: 7, nested: { a: [1] } } },
      } as unknown as CaseSignal;

      const { signal: view } = await build(other);

      expect(view).toMatchObject({
        severity: 'high',
        details: { custom_score: 7, nested: { a: [1] } },
      });
    });

    it('names an entity given by the source id with the source title, which details then drop', async () => {
      const bySource = {
        ...signal,
        data: { ...signal.data, entity: { type: 'source', name: 'source-1' } },
      } as unknown as CaseSignal;
      const noTitle = {
        ...bySource,
        data: { ...bySource.data, details: {} },
      } as unknown as CaseSignal;

      const named = (await build(bySource)).signal;
      expect(named.entity.name).toBe('Checkout logs');
      expect(named.details).not.toHaveProperty('source_title');
      expect((await build(noTitle)).signal.entity.name).toBe('source-1');
    });

    it('keeps the name of a service that shares the source id, and the source title in details', async () => {
      const service = {
        ...signal,
        data: { ...signal.data, entity: { type: 'service', name: 'source-1' } },
      } as unknown as CaseSignal;

      const { entity, details } = (await build(service)).signal;

      expect(entity).toEqual({ type: 'service', name: 'source-1' });
      expect(details).toHaveProperty('source_title', 'Checkout logs');
    });

    it('reads an unusual_minute signal: a source by its title, its baseline, minute and threshold as stored', async () => {
      const sourceId = '3f2b6a52-8d0e-4c43-9a57-0d1f6b7c9e21';
      const unusualMinute = {
        ...signal,
        data: {
          ...signal.data,
          source_id: sourceId,
          entity: { type: 'source', name: sourceId },
          details: {
            check: 'unusual_minute',
            source_title: 'Checkout logs',
            baseline: { median: 3, p95: 9 },
            threshold: 12,
            value_is: 'above_threshold',
          },
        },
      } as unknown as CaseSignal;

      const { signal: view } = await build(unusualMinute);

      expect(view.entity).toEqual({ type: 'source', name: 'Checkout logs' });
      expect(view.measure).toEqual({ value: 11, unit: 'count', meaning: 'above_threshold' });
      expect(view.details).toEqual({
        check: 'unusual_minute',
        baseline: { median: 3, p95: 9 },
        threshold: 12,
      });
    });

    it('shows the signal’s query once, as E1’s', async () => {
      const result = await build(signal);

      expect(JSON.stringify(result.signal)).not.toContain('FROM signal');
      expect(result.evidence[0]).toMatchObject({ query: 'FROM signal' });
    });
  });

  it('gives E1 no title, because it is the signal’s own, and keeps that title whole', async () => {
    const long = 'x'.repeat(1_500);
    const longSignal = {
      ...signal,
      data: { ...signal.data, title: long },
    } as unknown as CaseSignal;

    const { case: result } = await buildCase({
      ...base,
      signal: longSignal,
      kind: 'new_event',
      reader: fakeReader(),
    });

    expect(result.evidence[0]).not.toHaveProperty('title');
    expect(result.signal.title).toBe(long);
  });

  it('shows the judge how many ranked candidates the case leaves out, the ask’s and its own', async () => {
    const candidates = [1, 2, 3, 4].map((n) => candidate(event(`ev${n}`, [member(`m${n}`)])));
    const join = { ...base, kind: 'join' as const, reader: fakeReader() };

    const none = await buildCase({ ...join, candidates: candidates.slice(0, 2) });
    const both = await buildCase({ ...join, candidates, omittedCandidates: 2 });

    expect(none.case.omitted_candidates).toBeUndefined();
    // 1 cut by the builder (4 candidates, 3 kept) plus the 2 the decision left out.
    expect(both.case.omitted_candidates).toBe(3);
  });

  it('skips the signal’s own series in a join, and keeps it with keepOwnSeries', async () => {
    const join = {
      ...base,
      kind: 'join' as const,
      candidates: [candidate(event('ev1', [member('own')]))],
    };

    const skipped = await buildCase({ ...join, reader: fakeReader() });
    const kept = await buildCase({ ...join, reader: fakeReader(), keepOwnSeries: true });

    expect(skipped.case.candidates?.[0].event.members).toEqual([]);
    expect(kept.case.candidates?.[0].event.members).toMatchObject([{ evidence_id: 'E2' }]);
    expect(kept.diagnostics.omitted.members).toBe(0);
    expect(kept.case.candidates?.[0].event.unread_member_titles).toBeUndefined();
  });

  it('counts an own-series member that repeats E1’s query as omitted, not as a second item', async () => {
    const repeat = { ...member('own'), evidence_esql: 'FROM signal' };

    const { case: result, diagnostics } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(),
      candidates: [candidate(event('ev1', [repeat]))],
      keepOwnSeries: true,
    });

    expect(result.evidence).toHaveLength(1);
    expect(diagnostics.omitted.members).toBe(1);
  });

  it.each([
    ['negative', -1, 0],
    ['fractional', 2.7, 2],
    ['not a number', Number.NaN, 0],
    ['infinite', Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER],
  ])(
    'counts an ask’s omitted that is %s as a whole, bounded, non-negative number',
    async (_n, value, expected) => {
      const { case: result } = await buildCase({
        ...base,
        kind: 'join',
        reader: fakeReader(),
        candidates: [candidate(event('ev1', [member('m1')]))],
        omittedCandidates: value,
      });

      expect(result.omitted_candidates ?? 0).toBe(expected);
    }
  );

  it('leaves extras out with omitted counts and cuts long strings at 1,000', async () => {
    const long = 'x'.repeat(1_500);
    const candidates = [1, 2, 3, 4, 5].map((n) =>
      candidate(
        event(`ev${n}`, [member(`m${n}`, long)], {
          summary: long,
          title: long,
        }),
        Array.from({ length: 7 }, () => long)
      )
    );

    const { case: result, diagnostics } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(),
      candidates,
    });
    const kept = result.candidates ?? [];

    expect(kept).toHaveLength(3);
    expect(kept[0].reasons).toHaveLength(5);
    expect(diagnostics.omitted).toEqual({
      candidates: 2,
      members: 0,
      reasons: 6,
    });
    expect(kept[0].reasons[0]).toHaveLength(1_000);
    expect(kept[0].event.title).toHaveLength(1_000);
    expect(kept[0].event.summary).toHaveLength(1_000);
    expect(kept[0].event.members[0].title).toHaveLength(1_000);
    expect(result.evidence[1].title).toHaveLength(1_000);
  });

  it('keeps found, empty, error and skipped items with their status and never throws', async () => {
    const reader = fakeReader({
      'FROM a': { result: 'empty' },
      'FROM b': { result: 'error', reason: 'timeout', message: 'slow' },
      'FROM c': { result: 'skipped', reason: 'query_cap' },
    });
    const candidates = [
      candidate(event('ev', [member('a'), member('b')])),
      candidate(event('ev2', [member('c')])),
    ];

    const { case: result, diagnostics } = await buildCase({
      ...base,
      kind: 'join',
      reader,
      candidates,
    });

    expect(result.evidence.map((item) => item.result)).toEqual([
      'found',
      'empty',
      'error',
      'skipped',
    ]);
    expect(diagnostics.skipped_evidence).toEqual({ query_cap: 1, case_budget: 0 });
  });

  it('skips the last items when the cap falls inside the case, never E1 before a member', async () => {
    const reader = createEvidenceReader({
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
      maxQueries: 2,
    });
    const candidates = [candidate(event('ev', [member('a'), member('b')]))];

    const { case: result, diagnostics } = await buildCase({
      ...base,
      kind: 'join',
      reader,
      candidates,
    });

    expect(result.evidence.map((item) => item.result)).toEqual(['found', 'found', 'skipped']);
    expect(diagnostics.skipped_evidence.query_cap).toBe(1);
  });

  it('keeps E1 in the case, skipped for the cap, so a caller can defer it', async () => {
    const reader = createEvidenceReader({
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
      maxQueries: 0,
    });

    const { case: result, diagnostics } = await buildCase({ ...base, kind: 'new_event', reader });

    expect(result.evidence).toEqual([
      {
        id: 'E1',
        ki_id: 'ki-timeouts',
        query: 'FROM signal',
        result: 'skipped',
        reason: 'query_cap',
      },
    ]);
    expect(diagnostics.skipped_evidence.query_cap).toBe(1);
  });

  describe('the activity log', () => {
    it('records one entry naming the signal when the cap skips evidence of its case', async () => {
      const activity = new InMemoryActivityLog();
      const reader = createEvidenceReader({
        esClient: elasticsearchServiceMock.createElasticsearchClient(),
        maxQueries: 2,
      });

      await buildCase({
        ...base,
        kind: 'join',
        reader,
        candidates: [candidate(event('ev', [member('a'), member('b')]))],
        activity,
      });

      expect(activity.recorded).toEqual([
        {
          step: 'cap',
          action: 'evidence_query_cap',
          message: expect.stringContaining('cap of 2 reached: 1 of 3 evidence items'),
          strategy: signal.data.strategy,
          signal_group_hash: signal.group_hash,
          count: 1,
        },
      ]);
      expect(activity.recorded[0].message).toContain(signal.data.title);
    });

    it('records nothing when the cap skips no evidence of the case', async () => {
      const activity = new InMemoryActivityLog();

      await buildCase({ ...base, kind: 'new_event', reader: fakeReader(), activity });

      expect(activity.recorded).toEqual([]);
    });
  });

  it('does not run the signal evidence again when the reader already holds it', async () => {
    const reader = createEvidenceReader({
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
    });
    await reader.read('FROM signal');

    await buildCase({ ...base, kind: 'new_event', reader });

    expect(runEvidenceMock).toHaveBeenCalledTimes(1);
  });

  describe('a found item', () => {
    // As the reader holds them: every row has every column with a value in some row.
    const documents: ReadEvidenceResult = {
      result: 'found',
      rows: Array.from({ length: 5 }, (_, n) => ({
        message: `seeded message ${n}`,
        'service.name': 'seeded-service',
        'error.type': n === 4 ? 'seeded-error' : null,
      })),
      rows_read: 5,
      rows_truncated: false,
      cells_truncated: true,
    };

    it('is a pointer with a found result and no rows, counts or columns, for a member too', async () => {
      const reader = fakeReader({ 'FROM signal': documents, 'FROM a': documents });

      const {
        case: { evidence },
      } = await buildCase({
        ...base,
        kind: 'join',
        reader,
        candidates: [candidate(event('ev', [member('a'), member('b')]))],
      });

      expect(evidence).toEqual([
        { id: 'E1', ki_id: 'ki-timeouts', query: 'FROM signal', result: 'found' },
        { id: 'E2', title: 'member a', query: 'FROM a', result: 'found' },
        { id: 'E3', title: 'member b', query: 'FROM b', result: 'found' },
      ]);
    });

    it('holds no column names and none of the values in the serialized case', async () => {
      const reader = fakeReader({ 'FROM signal': documents });

      const serialized = JSON.stringify(
        (await buildCase({ ...base, kind: 'new_event', reader })).case
      );

      expect(serialized).not.toContain('"columns"');
      expect(serialized).not.toContain('error.type');
      expect(serialized).not.toContain('seeded');
    });
  });

  it('names the knowledge indicator on the evidence item of the signal and of a member, and not on the member summary', async () => {
    const { case: result } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(),
      candidates: [candidate(event('ev', [{ ...member('a'), ki_id: 'ki-other' }, member('b')]))],
    });

    expect(result.evidence.map(({ id, ki_id: kiId }) => [id, kiId])).toEqual([
      ['E1', 'ki-timeouts'],
      ['E2', 'ki-other'],
      ['E3', undefined],
    ]);
    expect(result.candidates?.[0].event.members[0]).not.toHaveProperty('ki_id');
  });

  it('drops members from the last to fit the evidence budget and reports it', async () => {
    // An item's size is its query, so the members' queries are long.
    const longMember = (hash: string): CaseMember => ({
      ...member(hash),
      evidence_esql: `FROM ${hash} ${'x'.repeat(200)}`,
    });
    const candidates = [candidate(event('ev', [longMember('a'), longMember('b')]))];
    const { diagnostics: whole } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(),
      candidates,
    });
    // One character under the whole case (72 + 265 + 265): dropping E3 alone is enough to fit.
    expect(whole.budget.evidence_chars).toBe(602);
    const maxEvidenceChars = 601;

    const { case: result, diagnostics } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(),
      candidates,
      maxEvidenceChars,
    });

    expect(result.evidence.map(({ id, result: status }) => [id, status])).toEqual([
      ['E1', 'found'],
      ['E2', 'found'],
      ['E3', 'skipped'],
    ]);
    expect(diagnostics.skipped_evidence).toEqual({ query_cap: 0, case_budget: 1 });
    expect(diagnostics.budget).toMatchObject({
      max_evidence_chars: maxEvidenceChars,
      over_budget: false,
    });
    // E1 72 characters, E2 265, and the stub of E3 72.
    expect(diagnostics.budget.evidence_chars).toBe(409);
  });
});
