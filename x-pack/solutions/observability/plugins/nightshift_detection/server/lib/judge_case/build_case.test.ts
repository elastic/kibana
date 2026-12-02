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
import type { FoundComputedEvidence, ReadEvidenceResult } from './evidence_types';
import type {
  CaseCandidate,
  CaseEvent,
  CaseEvidence,
  CaseMember,
  CaseSignal,
} from './judge_case_types';
import { runEvidence } from './run_evidence';

jest.mock('./run_evidence');

const runEvidenceMock = jest.mocked(runEvidence);

const FOUND: ReadEvidenceResult = {
  result: 'found',
  kind: 'computed',
  rows: [{ n: 1 }],
  rows_truncated: false,
  cells_truncated: false,
};

/** {@link FOUND} as the case shows it. */
const FOUND_ITEM = { ...FOUND, row_count: 1, columns: ['n'] };

/** The rows of a computed item, or `false` for any other. */
const rowsOf = (item: CaseEvidence) =>
  item.result === 'found' && item.kind === 'computed' && 'rows' in item && item.rows;

/** The `rows_truncated` flag of an item, `false` for one that has none. */
const rowsTruncatedOf = (item: CaseEvidence) =>
  item.result === 'found' && 'rows_truncated' in item && item.rows_truncated;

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
  score: 0.9,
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
      kind: 'computed',
      rows: [{ n: 1 }],
      rows_truncated: false,
      cells_truncated: false,
    });
  });

  it('new_event holds the signal and E1 only', async () => {
    const reader = fakeReader();

    const { case: result, diagnostics } = await buildCase({ ...base, kind: 'new_event', reader });

    expect(result.kind).toBe('new_event');
    expect(result).not.toHaveProperty('candidates');
    expect(result.evidence).toEqual([{ id: 'E1', query: 'FROM signal', ...FOUND_ITEM }]);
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
    expect(
      candidates.map(({ event: { members } }) => members.map((m) => m.evidence_id))
    ).toEqual([
      ['E2', 'E3'],
      ['E4', 'E5'],
    ]);
    expect(candidates[0]).toMatchObject({
      relation: 'same_entity',
      score: 0.9,
      reasons: ['same service'],
    });
    expect(JSON.stringify(candidates)).not.toContain('evidence_esql');
    expect(diagnostics.omitted.members).toBe(2);
  });

  it('new_episode marks the closed event evidence earlier_episode and not E1', async () => {
    const reader = fakeReader();
    const closed = event('old', [member('a'), member('b'), member('c')]);

    const { case: result } = await buildCase({
      ...base,
      kind: 'new_episode',
      reader,
      event: closed,
    });

    expect(result.evidence.map(({ id, earlier_episode: earlier }) => [id, earlier])).toEqual([
      ['E1', undefined],
      ['E2', true],
      ['E3', true],
    ]);
    expect(result.closed_event?.members.map((m) => m.group_hash)).toEqual(['a', 'b']);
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
    expect(result.evidence.map(({ id, earlier_episode: isEarlier }) => [id, isEarlier])).toEqual([
      ['E1', undefined],
      ['E2', true],
    ]);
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
  });

  it('keeps the first member rows that have a value, not an empty head', async () => {
    const answers: Record<string, ReadEvidenceResult> = {
      'FROM a': {
        result: 'found',
        kind: 'computed',
        rows: [
          { text: null },
          { text: null },
          { text: 'three' },
          { text: 'four' },
          { text: 'five' },
        ],
        rows_truncated: false,
        cells_truncated: false,
      },
    };

    const {
      case: { evidence },
    } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
      candidates: [candidate(event('ev', [member('a')]))],
    });

    expect(rowsOf(evidence[1])).toEqual([{ text: 'three' }, { text: 'four' }]);
  });

  it('leaves rows_truncated to the reader when an empty row is left out of a member that fits in 2 rows', async () => {
    const answers: Record<string, ReadEvidenceResult> = {
      'FROM a': {
        result: 'found',
        kind: 'computed',
        rows: [{ text: null }, { text: 'two' }],
        rows_truncated: false,
        cells_truncated: false,
      },
    };

    const {
      case: { evidence },
    } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
      candidates: [candidate(event('ev', [member('a')]))],
    });

    expect(rowsOf(evidence[1])).toEqual([{ text: 'two' }]);
    expect(rowsTruncatedOf(evidence[1])).toBe(false);
  });

  it('keeps a found member with empty rows when no row has a value', async () => {
    const answers: Record<string, ReadEvidenceResult> = {
      'FROM a': {
        result: 'found',
        kind: 'computed',
        rows: [{ text: null }, { text: null }, { text: null }],
        rows_truncated: false,
        cells_truncated: false,
      },
    };

    const {
      case: { evidence },
    } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
      candidates: [candidate(event('ev', [member('a')]))],
    });

    expect(rowsOf(evidence[1])).toEqual([{}, {}]);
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

  it('prunes a column empty in every row of a member that fits in 2 rows, and keeps one set in the second', async () => {
    const answers: Record<string, ReadEvidenceResult> = {
      'FROM a': {
        result: 'found',
        kind: 'computed',
        rows: [
          { text: 'one', late: null, extra: null },
          { text: 'two', late: 'value', extra: null },
        ],
        rows_truncated: false,
        cells_truncated: false,
      },
    };

    const {
      case: { evidence },
    } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
      candidates: [candidate(event('ev', [member('a')]))],
    });

    expect(evidence[1].result).toBe('found');
    expect(rowsOf(evidence[1])).toEqual([
      { text: 'one', late: null },
      { text: 'two', late: 'value' },
    ]);
    expect(rowsTruncatedOf(evidence[1])).toBe(false);
  });

  it('drops the columns of a member that have no value in the rows it keeps', async () => {
    const answers: Record<string, ReadEvidenceResult> = {
      'FROM a': {
        result: 'found',
        kind: 'computed',
        rows: [
          { text: 'one', extra: null },
          { text: 'two', extra: null },
          { text: 'three', extra: 'late' },
        ],
        rows_truncated: false,
        cells_truncated: false,
      },
    };
    const candidates = [candidate(event('ev', [member('a')]))];

    const {
      case: { evidence },
    } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
      candidates,
    });

    expect(evidence[1].result).toBe('found');
    expect(rowsOf(evidence[1])).toEqual([{ text: 'one' }, { text: 'two' }]);
  });

  describe('the signal', () => {
    const build = async (stored: CaseSignal) =>
      (await buildCase({ ...base, signal: stored, kind: 'new_event', reader: fakeReader() })).case;

    it('shows the signal without engine ids, internals and @timestamp, with one ISO as_of and one measure, and every other field as stored', async () => {
      const { signal: view } = await build(signal);

      expect(view).toEqual({
        status: 'breached',
        as_of: '2026-12-01T10:31:00.000Z',
        measure: { value: 11, unit: 'count', is: 'above_normal' },
        data: {
          strategy: 'known_failures',
          entity: { type: 'service', name: 'checkout' },
          title: 'signal title',
          description: 'More errors than usual',
          importance: 60,
          details: {
            check: 'lasting_rise',
            ki_id: 'ki-timeouts',
            linked_feature_ids: ['f1'],
            p_value: 0.001,
            source_title: 'Checkout logs',
          },
        },
      });
    });

    it('has a measure without value or is when the signal has none', async () => {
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
        data: { details: { custom_score: 7, nested: { a: [1] } } },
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

      const named = (await build(bySource)).signal.data;
      expect(named.entity.name).toBe('Checkout logs');
      expect(named.details).not.toHaveProperty('source_title');
      expect((await build(noTitle)).signal.data.entity.name).toBe('source-1');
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
            minute: '2026-12-01T10:30:00.000Z',
            threshold: 12,
            value_is: 'above_threshold',
          },
        },
      } as unknown as CaseSignal;

      const { signal: view } = await build(unusualMinute);

      expect(view.data.entity).toEqual({ type: 'source', name: 'Checkout logs' });
      expect(view.measure).toEqual({ value: 11, unit: 'count', is: 'above_threshold' });
      expect(view.data.details).toEqual({
        check: 'unusual_minute',
        baseline: { median: 3, p95: 9 },
        minute: '2026-12-01T10:30:00.000Z',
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
    expect(result.signal.data.title).toBe(long);
  });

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
      { id: 'E1', query: 'FROM signal', result: 'skipped', reason: 'query_cap' },
    ]);
    expect(diagnostics.skipped_evidence.query_cap).toBe(1);
  });

  it('does not run the signal evidence again when the reader already holds it', async () => {
    const reader = createEvidenceReader({
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
    });
    await reader.read('FROM signal');

    await buildCase({ ...base, kind: 'new_event', reader });

    expect(runEvidenceMock).toHaveBeenCalledTimes(1);
  });

  const fiveRows: ReadEvidenceResult = {
    result: 'found',
    kind: 'computed',
    rows: Array.from({ length: 5 }, (_, n) => ({ n, text: 'x'.repeat(100) })),
    rows_truncated: false,
    cells_truncated: false,
  };

  it('keeps 2 rows of a member’s computed evidence and all rows of the signal’s own, without flagging the cut', async () => {
    const reader = fakeReader({ 'FROM signal': fiveRows, 'FROM a': fiveRows });
    const candidates = [candidate(event('ev', [member('a')]))];

    const {
      case: { evidence },
    } = await buildCase({
      ...base,
      kind: 'join',
      reader,
      candidates,
    });

    const [own, memberEvidence] = evidence;
    expect(own.result).toBe('found');
    expect(memberEvidence.result).toBe('found');
    expect(rowsOf(own)).toHaveLength(5);
    expect(rowsTruncatedOf(own)).toBe(false);
    expect(rowsOf(memberEvidence)).toHaveLength(2);
    expect(rowsTruncatedOf(memberEvidence)).toBe(false);
  });

  describe('a computed item that is a series', () => {
    const SERIES = {
      from: '2026-12-01T10:00:00.000Z',
      to: '2026-12-01T12:16:00.000Z',
      nonzero_row_ranges: [
        {
          from: '2026-12-01T11:00:00.000Z',
          to: '2026-12-01T12:16:00.000Z',
          peak_value: 4_587,
          peak_at: '2026-12-01T11:40:00.000Z',
        },
      ],
      ranges_omitted: 2,
      last_row_value: 111,
    };
    const rows = [
      { period: '2026-12-01T10:00:00.000Z', matches: 0 },
      { period: '2026-12-01T10:01:00.000Z', matches: 0 },
    ];
    const series: FoundComputedEvidence = {
      result: 'found',
      kind: 'computed',
      rows,
      rows_read: 137,
      rows_truncated: false,
      cells_truncated: false,
      ...SERIES,
    };
    const SERIES_ITEM = { result: 'found', kind: 'computed', rows_read: 137, ...SERIES };

    it('holds the series fields and no rows, for a member too', async () => {
      const {
      case: { evidence },
    } = await buildCase({
        ...base,
        kind: 'join',
        reader: fakeReader({ 'FROM signal': series, 'FROM a': series }),
        candidates: [candidate(event('ev', [member('a')]))],
      });

      expect(evidence[0]).toEqual({ id: 'E1', query: 'FROM signal', ...SERIES_ITEM });
      expect(evidence[1]).toEqual({ id: 'E2', title: 'member a', query: 'FROM a', ...SERIES_ITEM });
    });

    it('keeps its rows, and the reader’s rows_truncated, when it is no series', async () => {
      const notSeries: FoundComputedEvidence = {
        result: 'found',
        kind: 'computed',
        rows,
        rows_read: 500,
        rows_truncated: true,
        cells_truncated: false,
        series_skipped: 'series_over_cap',
      };

      const {
      case: { evidence },
    } = await buildCase({
        ...base,
        kind: 'new_event',
        reader: fakeReader({ 'FROM signal': notSeries }),
      });

      expect(evidence[0]).toMatchObject({
        row_count: 2,
        rows,
        rows_truncated: true,
        series_skipped: 'series_over_cap',
      });
    });
  });

  it('does not flag a member whose evidence already fits in 2 rows', async () => {
    const reader = fakeReader();
    const candidates = [candidate(event('ev', [member('a')]))];

    const {
      case: { evidence },
    } = await buildCase({
      ...base,
      kind: 'join',
      reader,
      candidates,
    });

    expect(evidence[1].result).toBe('found');
    expect(rowsTruncatedOf(evidence[1])).toBe(false);
  });

  describe('documents evidence', () => {
    // As the reader holds them: every row has every column with a value in some row.
    const documents: ReadEvidenceResult = {
      result: 'found',
      kind: 'documents',
      rows: Array.from({ length: 5 }, (_, n) => ({
        message: `seeded message ${n}`,
        'service.name': 'seeded-service',
        'error.type': n === 4 ? 'seeded-error' : null,
      })),
      rows_truncated: false,
      cells_truncated: true,
    };

    it('lists the count and columns of the reader’s rows for a member too, and keeps a computed item’s rows', async () => {
      // The reader flags a sample: the query matched more rows than it holds.
      const truncatedDocuments: ReadEvidenceResult = { ...documents, rows_truncated: true };
      const reader = fakeReader({ 'FROM signal': documents, 'FROM a': truncatedDocuments });

      const {
      case: { evidence },
    } = await buildCase({
        ...base,
        kind: 'join',
        reader,
        candidates: [candidate(event('ev', [member('a'), member('b')]))],
      });

      expect(evidence).toEqual([
        {
          id: 'E1',
          query: 'FROM signal',
          result: 'found',
          kind: 'documents',
          row_count: 5,
          rows_truncated: false,
          columns: ['error.type', 'message', 'service.name'],
        },
        {
          id: 'E2',
          title: 'member a',
          query: 'FROM a',
          result: 'found',
          kind: 'documents',
          row_count: 5,
          rows_truncated: true,
          columns: ['error.type', 'message', 'service.name'],
        },
        { id: 'E3', title: 'member b', query: 'FROM b', ...FOUND_ITEM },
      ]);
    });

    it('holds a documents item’s column names and none of its values in the serialized case', async () => {
      const reader = fakeReader({ 'FROM signal': documents });

      const serialized = JSON.stringify(
        (await buildCase({ ...base, kind: 'new_event', reader })).case
      );

      expect(serialized).toContain('"columns":["error.type","message","service.name"]');
      expect(serialized).not.toContain('seeded');
    });
  });

  it('drops members from the last to fit the evidence budget and reports it', async () => {
    const answers = {
      'FROM signal': fiveRows,
      'FROM a': fiveRows,
      'FROM b': fiveRows,
    };
    const candidates = [candidate(event('ev', [member('a'), member('b')]))];
    const { diagnostics: whole } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
      candidates,
    });
    // One character under the whole case (751 + 411 + 411): dropping E3 alone is enough to fit.
    expect(whole.budget.evidence_chars).toBe(1_573);
    const maxEvidenceChars = 1_572;

    const { case: result, diagnostics } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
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
    // E1 751 characters, E2 411, and the stub of E3 72.
    expect(diagnostics.budget.evidence_chars).toBe(1_234);
  });
});
