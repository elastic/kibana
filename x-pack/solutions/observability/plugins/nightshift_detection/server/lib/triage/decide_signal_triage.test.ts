/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DETECTION_SIGNAL_SOURCE } from '../../../common/constants';
import type { DetectionSignal } from '../../../common/detection_signal';
import { MINUTE_MS } from '../../../common/time';
import type { IdentityEvent } from '../../../common/identity';
import type { JoinEvent } from '../../../common/join_candidates';
import { decideSignalTriage } from './decide_signal_triage';
import { JOIN_DECISION_SETTINGS } from './joins/constants';

const signal = {
  scheduled_timestamp: '2026-11-13T10:00:00.000Z',
  group_hash: 'abc',
  status: 'breached',
  source: DETECTION_SIGNAL_SOURCE,
  type: 'signal',
  space_id: 'default',
  data: {
    strategy: 'error_rate',
    strategy_version: 1,
    fingerprint: 'checkout',
    entity: { type: 'service', name: 'checkout' },
    bucket_start: 1_000,
    bucket_end: 61_000,
    value: 4.2,
    unit: 'percent',
    title: 'Errors up',
    description: 'More errors than usual',
    importance: 60,
    evidence_esql: 'FROM logs-*',
    role: 'primary',
    source_id: 'apm',
    compare_with_normal: false,
    details: {},
  },
} satisfies DetectionSignal;

const input = {
  signal,
  baseline: { history: [], excludeWindows: [], evaluatedMinutes: [] },
  nodes: new Map<string, string[]>(),
  events: [],
  openEvents: [],
};

const owner: IdentityEvent = {
  event_id: 'event-1',
  status: 'active',
  created_at: 0,
  members: [{ group_hash: signal.group_hash, last_seen: 1000, value: 1, peak_value: 2 }],
};

const candidate: JoinEvent = {
  event_id: 'event-2',
  created_at: 0,
  members: [{ source_id: 'apm', entity: signal.data.entity, last_seen: 1000 }],
};

const supportingSignal: DetectionSignal = {
  ...signal,
  data: { ...signal.data, role: 'supporting' },
};

describe('decideSignalTriage', () => {
  it.each(['recovered', 'no_data'] as const)('leaves %s without an outcome', (status) => {
    expect(decideSignalTriage({ ...input, signal: { ...signal, status } })).toMatchObject({
      kind: 'complete',
      triage: { comparison: 'not_compared' },
      activity: [],
    });
  });

  it('continues an open member during baseline warm-up', () => {
    expect(
      decideSignalTriage({
        ...input,
        signal: { ...signal, data: { ...signal.data, compare_with_normal: true } },
        events: [owner],
      })
    ).toMatchObject({
      kind: 'complete',
      triage: { comparison: 'warming_up', outcome: 'continued', event_id: owner.event_id },
      memberPatch: { last_seen: signal.data.bucket_end },
    });
  });

  it('keeps within-normal readings for member health without changing the owner', () => {
    const result = decideSignalTriage({
      ...input,
      signal: { ...signal, data: { ...signal.data, compare_with_normal: true } },
      events: [owner],
      baseline: {
        ...input.baseline,
        history: Array.from({ length: 60 }, (_, index) => ({
          bucket_start: signal.data.bucket_start - (index + 1) * MINUTE_MS,
          status: 'breached' as const,
          unit: signal.data.unit,
          value: signal.data.value,
        })),
      },
    });
    expect(result).toHaveProperty('triage', {
      comparison: 'within_normal',
      outcome: 'within_normal',
    });
    expect(result).not.toHaveProperty('memberPatch');
  });

  it('continues the current owner ahead of any join candidate', () => {
    expect(
      decideSignalTriage({ ...input, events: [owner], openEvents: [candidate] })
    ).toMatchObject({
      kind: 'complete',
      triage: { outcome: 'continued', event_id: owner.event_id },
      memberPatch: { last_seen: signal.data.bucket_end, value: signal.data.value },
    });
  });

  it('hands an inactive owner to the triager', () => {
    const event: IdentityEvent = { ...owner, status: 'inactive' };
    expect(decideSignalTriage({ ...input, events: [event] })).toMatchObject({
      kind: 'new_episode',
      event,
    });
  });

  it('hands a dismissed owner and its saved values to the dismissal policy', () => {
    const values = { [signal.group_hash]: 2 };
    const dismissed: IdentityEvent = {
      ...owner,
      status: 'inactive',
      dismissal: { reason: 'known', deactivated_at: signal.scheduled_timestamp, values },
    };
    const result = decideSignalTriage({ ...input, events: [dismissed] });
    expect(result).toMatchObject({ kind: 'dismissal_pending', event: dismissed, values });
    expect(result).not.toHaveProperty('triage');
  });

  it('skips an inactive owner that has already seen a newer bucket', () => {
    const event: IdentityEvent = {
      ...owner,
      status: 'inactive',
      members: [{ ...owner.members[0], last_seen: signal.data.bucket_end + 1 }],
    };
    expect(
      decideSignalTriage({ ...input, events: [event], openEvents: [candidate] })
    ).toMatchObject({
      kind: 'skip',
      reason: 'stale_bucket',
    });
  });

  it('defers a reading whose series already has a pending owner', () => {
    const event: IdentityEvent = { ...owner, status: 'pending' };
    expect(
      decideSignalTriage({ ...input, events: [event], openEvents: [candidate] })
    ).toMatchObject({
      kind: 'complete',
      triage: { outcome: 'deferred', outcome_reason: 'pending_owner' },
    });
  });

  it('skips a breached reading without a value before considering a join', () => {
    expect(
      decideSignalTriage({
        ...input,
        signal: { ...signal, data: { ...signal.data, value: undefined } },
        openEvents: [candidate],
      })
    ).toMatchObject({ kind: 'skip', reason: 'invalid_reading' });
  });

  it('accepts a confident supporting join on an existing service', () => {
    expect(
      decideSignalTriage({
        ...input,
        signal: supportingSignal,
        openEvents: [candidate],
        joinSettings: { ...JOIN_DECISION_SETTINGS, deterministic_accept: true },
      })
    ).toMatchObject({
      kind: 'complete',
      triage: { outcome: 'supporting', event_id: candidate.event_id },
    });
  });

  it('asks the triager when a confident join adds a service', () => {
    const sourceWide: JoinEvent = {
      ...candidate,
      members: [{ source_id: 'apm', entity: { type: 'source', name: 'apm' }, last_seen: 1000 }],
    };
    expect(
      decideSignalTriage({
        ...input,
        openEvents: [sourceWide],
        joinSettings: {
          ...JOIN_DECISION_SETTINGS,
          deterministic_accept: true,
          accept_relations: ['source_wide_event'],
        },
      })
    ).toMatchObject({ kind: 'join', join: { decision: 'join' } });
  });

  it('asks the triager about an uncertain join', () => {
    expect(decideSignalTriage({ ...input, openEvents: [candidate] })).toMatchObject({
      kind: 'join',
      join: {
        decision: 'ask',
        candidates: [expect.objectContaining({ event_id: candidate.event_id })],
      },
    });
  });

  it('proposes new events only for primary signals', () => {
    expect(decideSignalTriage(input)).toMatchObject({ kind: 'new_event' });
    expect(decideSignalTriage({ ...input, signal: supportingSignal })).toMatchObject({
      kind: 'complete',
      triage: { outcome: 'unmatched_supporting' },
    });
  });
});
