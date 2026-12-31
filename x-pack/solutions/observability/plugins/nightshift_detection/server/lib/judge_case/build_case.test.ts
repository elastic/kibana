/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tableOf } from '../../test_utils/esql_client';
import { resolveEvidence } from '../grounding/scope/resolve_evidence';
import { toSeriesDigest } from '../grounding/summarize/series_digest';
import { compileCountEvidenceQuery } from '../strategies/known_failures/compile_known_failure_query';
import { buildCase } from './build_case';
import type { CaseCandidate, CaseEvent, CaseMember, CaseSignal } from './judge_case_types';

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

const base = { signal };

const queriesOf = (evidence: Array<{ query: string }>) => evidence.map(({ query }) => query);

describe('buildCase', () => {
  it('new_event holds the signal and E1 only, a plan with no result', () => {
    const { case: result, diagnostics } = buildCase({ ...base, kind: 'new_event' });

    expect(result.kind).toBe('new_event');
    expect(result).not.toHaveProperty('candidates');
    expect(result.evidence).toEqual([{ id: 'E1', ki_id: 'ki-timeouts', query: 'FROM signal' }]);
    expect(diagnostics).toEqual({ omitted: { candidates: 0, members: 0, reasons: 0 } });
  });

  it('plans the signal’s series under E1, split at the window start, and not in the signal view', () => {
    const withSeries = {
      ...signal,
      data: { ...signal.data, evidence_series_esql: 'FROM signal | STATS matches' },
    } as CaseSignal;

    const { case: result } = buildCase({ signal: withSeries, kind: 'new_event' });

    expect(result.evidence).toEqual([
      {
        id: 'E1',
        ki_id: 'ki-timeouts',
        query: 'FROM signal',
        series: {
          query: 'FROM signal | STATS matches',
          split_at: new Date(BUCKET_END - 60_000).toISOString(),
        },
      },
    ]);
    expect(JSON.stringify(result.signal)).not.toContain('STATS matches');
  });

  it('plans the signal’s history under E1 with no split, and not in the signal view', () => {
    const withHistory = {
      ...signal,
      data: {
        ...signal.data,
        evidence_history_esql: 'FROM signal | STATS per_hour',
        evidence_history_start_esql: 'FROM signal | LIMIT 1',
      },
    } as CaseSignal;

    const { case: result } = buildCase({ signal: withHistory, kind: 'new_event' });

    expect(result.evidence[0].history).toEqual({
      query: 'FROM signal | STATS per_hour',
      data_start_query: 'FROM signal | LIMIT 1',
    });
    expect(JSON.stringify(result.signal)).not.toContain('per_hour');
  });

  it('keeps what the judge does not read in the diagnostics, not in the case', () => {
    const { case: result } = buildCase({ ...base, kind: 'new_event' });

    expect(Object.keys(result).sort()).toEqual(['evidence', 'kind', 'signal']);
  });

  it.each([
    {
      check: 'lasting_rise',
      bucketMinutes: 1,
      duration: 61,
      windowMinutes: 121,
      hour: '09',
      lead: '08',
    },
    {
      check: 'slow_rise',
      bucketMinutes: 10,
      duration: 120,
      windowMinutes: 360,
      hour: '08',
      lead: '07',
    },
  ])(
    'measures a stored $check from the onset used for history',
    ({ check, bucketMinutes, duration, windowMinutes, hour, lead }) => {
      const since = BUCKET_END - duration * 60_000;
      const range = {
        esql: 'FROM signal | WHERE level == "error"',
        from: BUCKET_END - windowMinutes * 60_000,
        to: BUCKET_END,
        cpsEnabled: false,
      };
      const storedSignal = {
        ...signal,
        data: {
          ...signal.data,
          evidence_esql: compileCountEvidenceQuery({ ...range, bucketMinutes }),
          details: { ...signal.data.details, check, since: new Date(since).toISOString() },
        },
      };

      const { case: result } = buildCase({ signal: storedSignal, kind: 'new_event' });
      const scope = resolveEvidence('own', result.evidence[0]);
      if ('status' in scope) throw new Error(scope.status);
      expect(scope.seriesQuery).toEqual(compileCountEvidenceQuery({ ...range, bucketMinutes: 1 }));
      const series = tableOf(
        [
          ['period', 'date'],
          ['matches', 'long'],
        ],
        ...Array.from({ length: windowMinutes }, (_, index): [string, number] => {
          const minute = range.from + index * 60_000;
          return [new Date(minute).toISOString(), minute < since ? 1 : 5];
        })
      );
      expect(toSeriesDigest(series, scope.seriesSplitAt)?.since_change).toMatchObject({
        minutes: duration,
        matches: duration * 5,
        per_hour: 300,
        before_per_hour: 60,
      });
      expect(result.evidence[0].history).toMatchObject({
        on_demand: true,
        query: expect.stringContaining(
          `WHERE @timestamp >= "2026-11-24T${hour}:00:00.000Z" AND @timestamp < "2026-12-01T${hour}:00:00.000Z"`
        ),
        data_start_query: expect.stringContaining(
          `WHERE @timestamp >= "2026-11-24T${lead}:00:00.000Z"`
        ),
      });
      expect(result.evidence[0].history?.query).toContain('WHERE level == "error"');
      expect(result.evidence[0].history?.query).not.toContain('2026-12-01T10:31:00.000Z');
    }
  );

  it('join numbers up to 2 members per candidate E2 to En and skips the signal own member', () => {
    const first = event('ev1', [member('a'), member('own'), member('b'), member('c')]);
    const second = event('ev2', [member('d'), member('e'), member('f')]);

    const { case: result, diagnostics } = buildCase({
      ...base,
      kind: 'join',
      candidates: [candidate(first), candidate(second)],
    });
    const candidates = result.candidates ?? [];

    expect(result.evidence.map(({ id }) => id)).toEqual(['E1', 'E2', 'E3', 'E4', 'E5']);
    expect(queriesOf(result.evidence)).toEqual([
      'FROM signal',
      'FROM a',
      'FROM b',
      'FROM d',
      'FROM e',
    ]);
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

  it('new_episode numbers the closed event evidence E2 to En after E1', () => {
    const closed = event('old', [member('a'), member('b'), member('c')]);

    const { case: result } = buildCase({ ...base, kind: 'new_episode', event: closed });

    expect(result.evidence.map(({ id }) => id)).toEqual(['E1', 'E2', 'E3']);
    expect(result.closed_event?.members.map((m) => [m.group_hash, m.evidence_id])).toEqual([
      ['a', 'E2'],
      ['b', 'E3'],
    ]);
  });

  it('new_episode keeps an earlier reading of the signal series and shows one with its query under E1', () => {
    const earlier = { ...member('own'), evidence_esql: 'FROM own earlier' };
    const sameReading = { ...member('own'), evidence_esql: 'FROM signal' };
    const otherSeries = { ...member('other'), evidence_esql: 'FROM signal' };
    const closed = event('old', [earlier, sameReading, otherSeries]);

    const { case: result, diagnostics } = buildCase({
      ...base,
      kind: 'new_episode',
      event: closed,
    });

    expect(queriesOf(result.evidence)).toEqual(['FROM signal', 'FROM own earlier']);
    expect(result.evidence.map(({ id }) => id)).toEqual(['E1', 'E2']);
    expect(result.closed_event?.members.map((m) => m.evidence_id)).toEqual(['E2', 'E1', 'E1']);
    expect(diagnostics.omitted.members).toBe(0);
  });

  it('counts repeats past the limit as omitted', () => {
    const repeats = ['a', 'b', 'c'].map((hash) => ({
      ...member(hash),
      evidence_esql: 'FROM signal',
    }));

    const { case: result, diagnostics } = buildCase({
      ...base,
      kind: 'join',
      candidates: [candidate(event('ev1', repeats))],
    });

    expect(result.candidates?.[0].event.members).toHaveLength(2);
    expect(result.candidates?.[0].event.unread_member_titles).toEqual(['member c']);
    expect(diagnostics.omitted.members).toBe(1);
  });

  it('join plans a query once across candidates, so a repeat does not take a member slot', () => {
    const shared = { ...member('x'), evidence_esql: 'FROM shared' };
    const repeat = { ...member('y'), evidence_esql: 'FROM shared' };
    const first = event('ev1', [shared]);
    const second = event('ev2', [repeat, member('c'), member('d')]);

    const { case: result, diagnostics } = buildCase({
      ...base,
      kind: 'join',
      candidates: [candidate(first), candidate(second)],
    });

    expect(queriesOf(result.evidence)).toEqual(['FROM signal', 'FROM shared', 'FROM c', 'FROM d']);
    expect(result.evidence.map(({ id }) => id)).toEqual(['E1', 'E2', 'E3', 'E4']);
    expect(diagnostics.omitted.members).toBe(0);
    expect(result.candidates?.[1].event.members.map((m) => m.evidence_id)).toEqual([
      'E2',
      'E3',
      'E4',
    ]);
    // The repeat is not unread: its query is already planned as E2.
    expect(result.candidates?.[1].event.unread_member_titles).toBeUndefined();
  });

  describe('the signal', () => {
    const build = (stored: CaseSignal) =>
      buildCase({ ...base, signal: stored, kind: 'new_event' }).case;

    it('shows the signal without engine ids, internals and @timestamp, with one window and one measure, and every other field as stored', () => {
      const { signal: view } = build(signal);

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

    it('leaves the Alerting v2 fields a stored signal can carry out of the view', () => {
      const withAlertFields = {
        ...signal,
        alert: { id: 'episode-1', status: 'active', status_count: 3 },
        routing: { tags: ['nightshift'] },
        reason: 'the rate stayed above normal',
      } as unknown as CaseSignal;

      const { signal: view } = build(withAlertFields);

      expect(view.status).toBe('breached');
      expect(view).not.toHaveProperty('alert');
      expect(view).not.toHaveProperty('routing');
      expect(view).not.toHaveProperty('reason');
    });

    it('has a measure without value or meaning when the signal has none', () => {
      const { value: _value, ...noValue } = signal.data;
      const { value_is: _is, ...details } = signal.data.details;
      const noData = {
        ...signal,
        status: 'no_data',
        data: { ...noValue, details },
      } as unknown as CaseSignal;

      expect(build(noData).signal.measure).toEqual({ unit: 'count' });
    });

    it('keeps the details of another strategy and a severity that is set', () => {
      const other = {
        ...signal,
        severity: 'high',
        data: { ...signal.data, details: { custom_score: 7, nested: { a: [1] } } },
      } as unknown as CaseSignal;

      const { signal: view } = build(other);

      expect(view).toMatchObject({
        severity: 'high',
        details: { custom_score: 7, nested: { a: [1] } },
      });
    });

    it('names an entity given by the source id with the source title, which details then drop', () => {
      const bySource = {
        ...signal,
        data: { ...signal.data, entity: { type: 'source', name: 'source-1' } },
      } as unknown as CaseSignal;
      const noTitle = {
        ...bySource,
        data: { ...bySource.data, details: {} },
      } as unknown as CaseSignal;

      const named = build(bySource).signal;
      expect(named.entity.name).toBe('Checkout logs');
      expect(named.details).not.toHaveProperty('source_title');
      expect(build(noTitle).signal.entity.name).toBe('source-1');
    });

    it('keeps the name of a service that shares the source id, and the source title in details', () => {
      const service = {
        ...signal,
        data: { ...signal.data, entity: { type: 'service', name: 'source-1' } },
      } as unknown as CaseSignal;

      const { entity, details } = build(service).signal;

      expect(entity).toEqual({ type: 'service', name: 'source-1' });
      expect(details).toHaveProperty('source_title', 'Checkout logs');
    });

    it('reads an unusual_minute signal: a source by its title, its baseline, minute and threshold as stored', () => {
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

      const { signal: view } = build(unusualMinute);

      expect(view.entity).toEqual({ type: 'source', name: 'Checkout logs' });
      expect(view.measure).toEqual({ value: 11, unit: 'count', meaning: 'above_threshold' });
      expect(view.details).toEqual({
        check: 'unusual_minute',
        baseline: { median: 3, p95: 9 },
        threshold: 12,
      });
    });

    it('shows the signal’s query once, as E1’s', () => {
      const result = build(signal);

      expect(JSON.stringify(result.signal)).not.toContain('FROM signal');
      expect(result.evidence[0]).toMatchObject({ query: 'FROM signal' });
    });
  });

  it('gives E1 no title, because it is the signal’s own, and keeps that title whole', () => {
    const long = 'x'.repeat(1_500);
    const longSignal = {
      ...signal,
      data: { ...signal.data, title: long },
    } as unknown as CaseSignal;

    const { case: result } = buildCase({ ...base, signal: longSignal, kind: 'new_event' });

    expect(result.evidence[0]).not.toHaveProperty('title');
    expect(result.signal.title).toBe(long);
  });

  it('shows the judge how many ranked candidates the case leaves out, the ask’s and its own', () => {
    const candidates = [1, 2, 3, 4].map((n) => candidate(event(`ev${n}`, [member(`m${n}`)])));
    const join = { ...base, kind: 'join' as const };

    const none = buildCase({ ...join, candidates: candidates.slice(0, 2) });
    const both = buildCase({ ...join, candidates, omittedCandidates: 2 });

    expect(none.case.omitted_candidates).toBeUndefined();
    // 1 cut by the builder (4 candidates, 3 kept) plus the 2 the decision left out.
    expect(both.case.omitted_candidates).toBe(3);
  });

  it('skips the signal’s own series in a join, and keeps it with keepOwnSeries', () => {
    const join = {
      ...base,
      kind: 'join' as const,
      candidates: [candidate(event('ev1', [member('own')]))],
    };

    const skipped = buildCase(join);
    const kept = buildCase({ ...join, keepOwnSeries: true });

    expect(skipped.case.candidates?.[0].event.members).toEqual([]);
    expect(kept.case.candidates?.[0].event.members).toMatchObject([{ evidence_id: 'E2' }]);
    expect(kept.diagnostics.omitted.members).toBe(0);
    expect(kept.case.candidates?.[0].event.unread_member_titles).toBeUndefined();
  });

  it('shows an own-series member that repeats E1’s query under E1, not as a second item', () => {
    const repeat = { ...member('own'), evidence_esql: 'FROM signal' };

    const { case: result, diagnostics } = buildCase({
      ...base,
      kind: 'join',
      candidates: [candidate(event('ev1', [repeat]))],
      keepOwnSeries: true,
    });

    expect(result.evidence).toHaveLength(1);
    expect(result.candidates?.[0].event.members).toMatchObject([{ evidence_id: 'E1' }]);
    expect(diagnostics.omitted.members).toBe(0);
  });

  it.each([
    ['negative', -1, 0],
    ['fractional', 2.7, 2],
    ['not a number', Number.NaN, 0],
    ['infinite', Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER],
  ])(
    'counts an ask’s omitted that is %s as a whole, bounded, non-negative number',
    (_n, value, expected) => {
      const { case: result } = buildCase({
        ...base,
        kind: 'join',
        candidates: [candidate(event('ev1', [member('m1')]))],
        omittedCandidates: value,
      });

      expect(result.omitted_candidates ?? 0).toBe(expected);
    }
  );

  it('leaves extras out with omitted counts and cuts long strings at 1,000', () => {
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

    const { case: result, diagnostics } = buildCase({ ...base, kind: 'join', candidates });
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

  it('names the knowledge indicator on the evidence item of the signal and of a member, and not on the member summary', () => {
    const { case: result } = buildCase({
      ...base,
      kind: 'join',
      candidates: [candidate(event('ev', [{ ...member('a'), ki_id: 'ki-other' }, member('b')]))],
    });

    expect(result.evidence.map(({ id, ki_id: kiId }) => [id, kiId])).toEqual([
      ['E1', 'ki-timeouts'],
      ['E2', 'ki-other'],
      ['E3', undefined],
    ]);
    expect(result.candidates?.[0].event.members[0]).not.toHaveProperty('ki_id');
  });
});
