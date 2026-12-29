/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MINUTE_MS } from '../../../common/time';
import { detectionSignalSchema, type DetectionSignal } from '../../../common/detection_signal';
import type { ReadingStateStore } from '../state/reading_state_store';
import { readingDocumentId } from '../state/reading_state_store';
import { wrapReading } from '../signals/wrap_reading';
import type { ReadingDecision } from './decide_reading';
import { JOIN_DECISION_SETTINGS } from './joins/constants';
import { runTriage } from './run_triage';

type Services = Parameters<typeof runTriage>[0]['services'];
type State = ReadingStateStore<ReadingDecision>;
type Reading = Awaited<ReturnType<State['readReady']>>['readings'][number]['reading'];
type Event = Awaited<ReturnType<Services['events']['read']>>[number];

const lease = { spaceId: 'default', runId: 'run' };

function makeSignal({
  series,
  entity = 'checkout',
  minute = 0,
  importance = 50,
  status = 'breached',
  role = 'primary',
  compare = false,
}: {
  series: string;
  entity?: string;
  minute?: number;
  importance?: number;
  status?: DetectionSignal['status'];
  role?: DetectionSignal['data']['role'];
  compare?: boolean;
}): DetectionSignal {
  const result = wrapReading({
    spaceId: lease.spaceId,
    strategyId: 'test',
    strategyVersion: 1,
    scheduledMinute: (minute + 1) * MINUTE_MS,
    reading: {
      fingerprint: series,
      source_id: 'payments',
      status,
      entity: { type: 'service', name: entity },
      bucket_start: minute * MINUTE_MS,
      bucket_end: (minute + 1) * MINUTE_MS,
      ...(status === 'no_data' ? {} : { value: 10 }),
      unit: 'ms',
      title: series,
      description: 'Latency increased',
      importance,
      evidence_esql: 'FROM logs-*',
      role,
      compare_with_normal: compare,
      details: {},
    },
  });
  if (result.dropped) throw new Error(result.note);
  return result.signal;
}

function setup() {
  const readings = new Map<string, Reading>();
  const events = new Map<string, Event>();
  const published = new Map<string, DetectionSignal>();
  let accepted: { id: string; reading: Reading } | undefined;
  const state: Services['state'] = {
    async enqueue(signal) {
      const id = readingDocumentId(signal);
      if (!readings.has(id)) {
        readings.set(id, {
          space_id: signal.space_id,
          signal,
          status: { phase: 'pending', retries: 0 },
          bucket_minute: signal.data.bucket_start,
        });
      }
      return id;
    },
    async readReady({ phase, limit }) {
      const ready = [...readings]
        .filter(([, reading]) => reading.status.phase === phase)
        .sort(
          ([, a], [, b]) =>
            a.bucket_minute - b.bucket_minute || b.signal.data.importance - a.signal.data.importance
        );
      return { readings: ready.slice(0, limit).map(([id, reading]) => ({ id, reading })) };
    },
    async accept(_lease, id, action) {
      const reading = readings.get(id);
      if (!reading || accepted) throw new Error('Cannot accept a second transition');
      if (action.type === 'decide' && reading.status.phase === 'pending') {
        accepted = {
          id,
          reading: { ...reading, status: { phase: 'decided', decision: action.decision } },
        };
        return;
      }
      if (action.type === 'publish' && reading.status.phase === 'decided') {
        accepted = {
          id,
          reading: {
            ...reading,
            status: { phase: 'published', decision: reading.status.decision, published_at: 0 },
          },
        };
        return;
      }
      throw new Error('Invalid transition');
    },
    async finishAccepted() {
      if (accepted) readings.set(accepted.id, accepted.reading);
      accepted = undefined;
    },
    async refreshReady() {},
  };
  const write = jest.fn<
    ReturnType<Services['events']['write']>,
    Parameters<Services['events']['write']>
  >(async (event, prior) => {
    const current = events.get(event.event_id);
    if (current?.version.seqNo !== prior?.seqNo) throw new Error('Event version conflict');
    const version = { primaryTerm: 1, seqNo: (prior?.seqNo ?? 0) + 1 };
    events.set(event.event_id, { event, version });
    return version;
  });
  const publish = jest.fn<ReturnType<Services['publish']>, Parameters<Services['publish']>>(
    async (id, signal) => {
      if (!published.has(id)) published.set(id, detectionSignalSchema.parse(signal));
    }
  );
  const judge = jest.fn<ReturnType<Services['judge']>, Parameters<Services['judge']>>(
    async ({ signal }) => ({ type: signal.data.fingerprint === 'refute' ? 'refute' : 'separate' })
  );
  const services: Services = {
    state,
    events: {
      read: async () => [...events.values()],
      readById: async (_spaceId, id) => events.get(id),
      write,
    },
    publish,
    judge,
    readBaseline: async () => ({ history: [], evaluatedMinutes: [] }),
    readTopology: async () => ({ nodes: new Map() }),
    canOpen: async ({ data }) => data.fingerprint !== 'cap',
    record: jest.fn(),
  };
  return { services, events, published, judge, publish, write };
}

describe(runTriage, () => {
  it('uses the working set for later readings and publishes one final result per reading', async () => {
    const { services, events, published, judge } = setup();
    services.joinDecisionSettings = { ...JOIN_DECISION_SETTINGS, deterministic_accept: true };
    services.readBaseline = async ({ data }) => ({
      history:
        data.fingerprint === 'within'
          ? Array.from({ length: 30 }, (_, index) => ({
              bucket_start: -(index + 1) * MINUTE_MS,
              value: 10,
              unit: 'ms',
              status: 'recovered' as const,
            }))
          : [],
      evaluatedMinutes: [],
    });
    const first = makeSignal({ series: 'first', importance: 99 });
    const join = makeSignal({ series: 'join', importance: 80 });
    const continued = makeSignal({ series: 'first', minute: 1 });
    const supporting = makeSignal({ series: 'supporting', role: 'supporting', minute: 1 });
    const unmatched = makeSignal({ series: 'unmatched', role: 'supporting', entity: 'other' });
    const recovered = makeSignal({ series: 'recovery', status: 'recovered' });
    const noData = makeSignal({ series: 'missing', status: 'no_data' });
    const warming = makeSignal({ series: 'warming', compare: true });
    const within = makeSignal({ series: 'within', compare: true });
    const refute = makeSignal({ series: 'refute', entity: 'billing' });
    const capped = makeSignal({ series: 'cap', entity: 'auth' });
    const signals = [
      continued,
      join,
      first,
      supporting,
      unmatched,
      recovered,
      noData,
      warming,
      within,
      refute,
      capped,
    ];

    await expect(runTriage({ lease, signals, services })).resolves.toEqual({
      new_event: 1,
      joined: 1,
      continued: 1,
      supporting: 1,
      unmatched_supporting: 1,
      warming_up: 1,
      within_normal: 1,
      refuted: 1,
      capped: 1,
    });
    expect(events.size).toBe(1);
    const [stored] = events.values();
    expect(stored.event.members.map(({ fingerprint }) => fingerprint)).toEqual([
      'first',
      'join',
      'supporting',
    ]);
    expect(published.size).toBe(signals.length);
    expect(published.get(readingDocumentId(recovered))?.data.triage).toEqual({
      comparison: 'not_compared',
    });
    expect(published.get(readingDocumentId(noData))?.data.triage).toEqual({
      comparison: 'not_compared',
    });
    expect(judge.mock.calls.map(([input]) => input.signal.data.fingerprint)).toEqual([
      'first',
      'refute',
      'cap',
    ]);
  });

  it('lets the judge select a candidate from the working set under the default policy', async () => {
    const { services, events, judge, published } = setup();
    const first = makeSignal({ series: 'first', importance: 99 });
    const next = makeSignal({ series: 'next' });
    judge.mockImplementation(async ({ kind, candidates }) => {
      const [candidate] = candidates;
      return kind === 'join' && candidate
        ? { type: 'join', eventId: candidate.event_id }
        : { type: 'separate' };
    });

    await expect(runTriage({ lease, signals: [next, first], services })).resolves.toEqual({
      new_event: 1,
      joined: 1,
    });
    expect(events.size).toBe(1);
    expect(published.get(readingDocumentId(next))?.data.triage?.event_id).toBe(
      published.get(readingDocumentId(first))?.data.triage?.event_id
    );
    expect(judge.mock.calls[1]?.[0].kind).toBe('join');
  });

  it('replays a saved decision after the publisher loses its acknowledgment', async () => {
    const { services, events, published, judge, publish, write } = setup();
    const first = makeSignal({ series: 'first' });
    const originalPublish = publish.getMockImplementation();
    if (!originalPublish) throw new Error('Missing test publisher');
    publish.mockImplementationOnce(async (id, signal) => {
      await originalPublish(id, signal);
      throw new Error('acknowledgment lost');
    });

    await expect(runTriage({ lease, signals: [first], services })).rejects.toThrow(
      'acknowledgment lost'
    );
    const result = published.get(readingDocumentId(first));
    await expect(runTriage({ lease, signals: [first], services })).resolves.toEqual({
      new_event: 1,
    });
    expect(judge).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(events.size).toBe(1);
    expect(published.size).toBe(1);
    expect(published.get(readingDocumentId(first))).toBe(result);
    expect(publish.mock.calls[1]).toEqual(publish.mock.calls[0]);
  });
});
