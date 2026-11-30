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
import type {
  CaseAlert,
  CaseCandidate,
  CaseEvent,
  CaseMember,
  CaseSignal,
} from './judge_case_types';
import { runEvidence } from './run_evidence';

jest.mock('./run_evidence');

const runEvidenceMock = jest.mocked(runEvidence);

const FOUND: ReadEvidenceResult = {
  result: 'found',
  rows: [{ n: 1 }],
  rows_truncated: false,
  cells_truncated: false,
};

const signal = {
  group_hash: 'own',
  status: 'breached',
  data: { title: 'signal title', evidence_esql: 'FROM signal' },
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

const base = { signal, alerts: [] as CaseAlert[], notes: [] as string[] };

describe('buildCase', () => {
  beforeEach(() => {
    runEvidenceMock.mockReset();
    runEvidenceMock.mockResolvedValue({
      result: 'found',
      rows: [{ n: 1 }],
      rows_truncated: false,
      cells_truncated: false,
    });
  });

  it('new_event holds the signal and E1 only', async () => {
    const reader = fakeReader();

    const result = await buildCase({ ...base, kind: 'new_event', reader });

    expect(result.kind).toBe('new_event');
    expect(result.signal).toBe(signal);
    expect(result.candidates).toEqual([]);
    expect(result.evidence).toEqual([
      { id: 'E1', title: 'signal title', query: 'FROM signal', ...FOUND },
    ]);
    expect(result.skipped_evidence).toEqual({ query_cap: 0, case_budget: 0 });
    expect(result.budget).toMatchObject({
      max_evidence_chars: 60_000,
      over_budget: false,
    });
  });

  it('join numbers up to 2 members per candidate E2 to En and skips the signal own member', async () => {
    const reader = fakeReader();
    const first = event('ev1', [member('a'), member('own'), member('b'), member('c')]);
    const second = event('ev2', [member('d'), member('e'), member('f')]);

    const result = await buildCase({
      ...base,
      kind: 'join',
      reader,
      candidates: [candidate(first), candidate(second)],
    });

    expect(result.evidence.map(({ id }) => id)).toEqual(['E1', 'E2', 'E3', 'E4', 'E5']);
    expect(reader.reads).toEqual(['FROM signal', 'FROM a', 'FROM b', 'FROM d', 'FROM e']);
    expect(
      result.candidates.map(({ event: { members } }) => members.map((m) => m.evidence_id))
    ).toEqual([
      ['E2', 'E3'],
      ['E4', 'E5'],
    ]);
    expect(result.candidates[0]).toMatchObject({
      relation: 'same_entity',
      score: 0.9,
      reasons: ['same service'],
    });
    expect(JSON.stringify(result.candidates)).not.toContain('evidence_esql');
    expect(result.omitted.members).toBe(2);
  });

  it('new_episode marks the closed event evidence earlier_episode and not E1', async () => {
    const reader = fakeReader();
    const closed = event('old', [member('a'), member('b'), member('c')]);

    const result = await buildCase({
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
    const closed = event('old', [earlier, sameReading]);

    const result = await buildCase({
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
  });

  it('new_episode skips a member of another series that has the query of E1 and counts it omitted', async () => {
    const reader = fakeReader();
    const otherSeries = { ...member('other'), evidence_esql: 'FROM signal' };

    const result = await buildCase({
      ...base,
      kind: 'new_episode',
      reader,
      event: event('old', [otherSeries, member('b')]),
    });

    expect(result.closed_event?.members.map((m) => m.group_hash)).toEqual(['b']);
    expect(result.evidence.map(({ id }) => id)).toEqual(['E1', 'E2']);
    expect(result.omitted.members).toBe(1);
  });

  it('join plans a query once across candidates, so a repeat does not take a member slot', async () => {
    const reader = fakeReader();
    const shared = { ...member('x'), evidence_esql: 'FROM shared' };
    const repeat = { ...member('y'), evidence_esql: 'FROM shared' };
    const first = event('ev1', [shared]);
    const second = event('ev2', [repeat, member('c'), member('d')]);

    const result = await buildCase({
      ...base,
      kind: 'join',
      reader,
      candidates: [candidate(first), candidate(second)],
    });

    expect(reader.reads).toEqual(['FROM signal', 'FROM shared', 'FROM c', 'FROM d']);
    expect(result.evidence.map(({ id }) => id)).toEqual(['E1', 'E2', 'E3', 'E4']);
    expect(result.omitted.members).toBe(1);
  });

  it('keeps the first member rows that have a value, not an empty head', async () => {
    const answers: Record<string, ReadEvidenceResult> = {
      'FROM a': {
        result: 'found',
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

    const { evidence } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
      candidates: [candidate(event('ev', [member('a')]))],
    });

    expect(evidence[1].result === 'found' && evidence[1].rows).toEqual([
      { text: 'three' },
      { text: 'four' },
    ]);
  });

  it('flags the cut when an empty row is left out of a member that fits in 2 rows', async () => {
    const answers: Record<string, ReadEvidenceResult> = {
      'FROM a': {
        result: 'found',
        rows: [{ text: null }, { text: 'two' }],
        rows_truncated: false,
        cells_truncated: false,
      },
    };

    const { evidence } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
      candidates: [candidate(event('ev', [member('a')]))],
    });

    expect(evidence[1].result === 'found' && evidence[1].rows).toEqual([{ text: 'two' }]);
    expect(evidence[1].result === 'found' && evidence[1].rows_truncated).toBe(true);
  });

  it('keeps a found member with empty rows when no row has a value', async () => {
    const answers: Record<string, ReadEvidenceResult> = {
      'FROM a': {
        result: 'found',
        rows: [{ text: null }, { text: null }, { text: null }],
        rows_truncated: false,
        cells_truncated: false,
      },
    };

    const { evidence } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
      candidates: [candidate(event('ev', [member('a')]))],
    });

    expect(evidence[1].result === 'found' && evidence[1].rows).toEqual([{}, {}]);
  });

  it('still reports the query cap when the budget then drops the skipped item', async () => {
    const reader = createEvidenceReader({
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
      maxQueries: 2,
    });

    const result = await buildCase({
      ...base,
      kind: 'join',
      reader,
      candidates: [candidate(event('ev', [member('a'), member('b')]))],
      maxEvidenceChars: 1,
    });

    expect(result.skipped_evidence.query_cap).toBe(1);
    expect(result.evidence[2]).toMatchObject({ result: 'skipped', reason: 'query_cap' });
  });

  it('keeps a column that is empty in the first kept row and set in the second', async () => {
    const answers: Record<string, ReadEvidenceResult> = {
      'FROM a': {
        result: 'found',
        rows: [
          { text: 'one', late: null },
          { text: 'two', late: 'value' },
        ],
        rows_truncated: false,
        cells_truncated: false,
      },
    };

    const { evidence } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
      candidates: [candidate(event('ev', [member('a')]))],
    });

    expect(evidence[1].result).toBe('found');
    expect(evidence[1].result === 'found' && evidence[1].rows).toEqual([
      { text: 'one', late: null },
      { text: 'two', late: 'value' },
    ]);
  });

  it('drops the columns of a member that have no value in the rows it keeps', async () => {
    const answers: Record<string, ReadEvidenceResult> = {
      'FROM a': {
        result: 'found',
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

    const { evidence } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
      candidates,
    });

    expect(evidence[1].result).toBe('found');
    expect(evidence[1].result === 'found' && evidence[1].rows).toEqual([
      { text: 'one' },
      { text: 'two' },
    ]);
  });

  it('cuts the title of E1 and leaves the signal’s own title whole', async () => {
    const long = 'x'.repeat(1_500);
    const longSignal = {
      ...signal,
      data: { ...signal.data, title: long },
    } as unknown as CaseSignal;

    const result = await buildCase({
      ...base,
      signal: longSignal,
      kind: 'new_event',
      reader: fakeReader(),
    });

    expect(result.evidence[0].title).toHaveLength(1_000);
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
    const alerts: CaseAlert[] = Array.from({ length: 12 }, (_, n) => ({
      id: `a${n}`,
      title: long,
      entity: 'svc',
    }));
    const notes = Array.from({ length: 13 }, () => long);

    const result = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(),
      candidates,
      alerts,
      notes,
    });

    expect(result.candidates).toHaveLength(3);
    expect(result.alerts).toHaveLength(10);
    expect(result.notes).toHaveLength(10);
    expect(result.candidates[0].reasons).toHaveLength(5);
    expect(result.omitted).toEqual({
      candidates: 2,
      members: 0,
      reasons: 6,
      alerts: 2,
      notes: 3,
    });
    expect(result.notes[0]).toHaveLength(1_000);
    expect(result.alerts[0].title).toHaveLength(1_000);
    expect(result.candidates[0].reasons[0]).toHaveLength(1_000);
    expect(result.candidates[0].event.title).toHaveLength(1_000);
    expect(result.candidates[0].event.summary).toHaveLength(1_000);
    expect(result.candidates[0].event.members[0].title).toHaveLength(1_000);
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

    const result = await buildCase({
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
    expect(result.skipped_evidence).toEqual({ query_cap: 1, case_budget: 0 });
  });

  it('skips the last items when the cap falls inside the case, never E1 before a member', async () => {
    const reader = createEvidenceReader({
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
      maxQueries: 2,
    });
    const candidates = [candidate(event('ev', [member('a'), member('b')]))];

    const result = await buildCase({
      ...base,
      kind: 'join',
      reader,
      candidates,
    });

    expect(result.evidence.map((item) => item.result)).toEqual(['found', 'found', 'skipped']);
    expect(result.skipped_evidence.query_cap).toBe(1);
  });

  it('keeps E1 in the case, skipped for the cap, so a caller can defer it', async () => {
    const reader = createEvidenceReader({
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
      maxQueries: 0,
    });

    const result = await buildCase({ ...base, kind: 'new_event', reader });

    expect(result.evidence).toEqual([
      {
        id: 'E1',
        title: 'signal title',
        query: 'FROM signal',
        result: 'skipped',
        reason: 'query_cap',
      },
    ]);
    expect(result.skipped_evidence.query_cap).toBe(1);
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
    rows: Array.from({ length: 5 }, (_, n) => ({ n, text: 'x'.repeat(100) })),
    rows_truncated: false,
    cells_truncated: false,
  };

  it('keeps 2 rows of a member’s evidence and all rows of the signal’s own, and flags the cut', async () => {
    const reader = fakeReader({ 'FROM signal': fiveRows, 'FROM a': fiveRows });
    const candidates = [candidate(event('ev', [member('a')]))];

    const { evidence } = await buildCase({
      ...base,
      kind: 'join',
      reader,
      candidates,
    });

    const [own, memberEvidence] = evidence;
    expect(own.result).toBe('found');
    expect(memberEvidence.result).toBe('found');
    expect(own.result === 'found' && own.rows).toHaveLength(5);
    expect(own.result === 'found' && own.rows_truncated).toBe(false);
    expect(memberEvidence.result === 'found' && memberEvidence.rows).toHaveLength(2);
    expect(memberEvidence.result === 'found' && memberEvidence.rows_truncated).toBe(true);
  });

  it('does not flag a member whose evidence already fits in 2 rows', async () => {
    const reader = fakeReader();
    const candidates = [candidate(event('ev', [member('a')]))];

    const { evidence } = await buildCase({
      ...base,
      kind: 'join',
      reader,
      candidates,
    });

    expect(evidence[1].result).toBe('found');
    expect(evidence[1].result === 'found' && evidence[1].rows_truncated).toBe(false);
  });

  it('prunes the empty columns of a member that fits in 2 rows, as of one that was cut', async () => {
    const answers: Record<string, ReadEvidenceResult> = {
      'FROM a': {
        result: 'found',
        rows: [
          { text: 'one', extra: null },
          { text: 'two', extra: null },
        ],
        rows_truncated: false,
        cells_truncated: false,
      },
    };
    const candidates = [candidate(event('ev', [member('a')]))];

    const { evidence } = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
      candidates,
    });

    expect(evidence[1].result).toBe('found');
    expect(evidence[1].result === 'found' && evidence[1].rows).toEqual([
      { text: 'one' },
      { text: 'two' },
    ]);
    expect(evidence[1].result === 'found' && evidence[1].rows_truncated).toBe(false);
  });

  it('drops members from the last to fit the evidence budget and reports it', async () => {
    const answers = {
      'FROM signal': fiveRows,
      'FROM a': fiveRows,
      'FROM b': fiveRows,
    };
    const candidates = [candidate(event('ev', [member('a'), member('b')]))];
    const whole = await buildCase({
      ...base,
      kind: 'join',
      reader: fakeReader(answers),
      candidates,
    });
    // One character under the whole case (719 + 355 + 355): dropping E3 alone is enough to fit.
    expect(whole.budget.evidence_chars).toBe(1_429);
    const maxEvidenceChars = 1_428;

    const result = await buildCase({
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
    expect(result.skipped_evidence).toEqual({ query_cap: 0, case_budget: 1 });
    expect(result.budget).toMatchObject({
      max_evidence_chars: maxEvidenceChars,
      over_budget: false,
    });
    // E1 719 characters, E2 355, and the stub of E3 72.
    expect(result.budget.evidence_chars).toBe(1_146);
  });
});
