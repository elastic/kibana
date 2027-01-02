/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MINUTE_MS } from '../../../common/time';
import type { SignalTriage } from '../../../common/signal_triage';
import { InMemorySignalStore } from '../../test_utils/in_memory_signal_store';
import { createTestStrategy } from '../../test_utils/test_strategy';
import { wrapReading } from '../signals/wrap_reading';
import type { EngineEvent, StoredEvent } from '../events/event_store';
import { InMemoryActivityLog } from '../../test_utils/in_memory_activity_log';
import { StateConflictError } from '../errors/state_conflict_error';
import { applyTriageOutcome } from './apply_triage_outcome';
import { publishTriageQueue, type QueueEntry } from './publish_triage_queue';

const SPACE_ID = 'default';

type QueueAction = Parameters<Parameters<typeof publishTriageQueue>[0]['queue']['transition']>[1];

function createEntry({
  fingerprint,
  index,
  role,
}: {
  fingerprint: string;
  index: number;
  role: 'primary' | 'supporting';
}): QueueEntry {
  const reading = {
    fingerprint,
    status: 'breached' as const,
    entity: { type: 'service' as const, name: fingerprint },
    title: fingerprint,
    description: 'Elevated errors',
    importance: 30,
    evidence_esql: 'FROM logs-*',
    role,
    value: 30,
    unit: 'count',
    bucket_start: MINUTE_MS * index,
    bucket_end: MINUTE_MS * (index + 1),
    compare_with_normal: false,
    details: {},
  };
  const { descriptor } = createTestStrategy();
  const wrapped = wrapReading({
    reading,
    strategyId: descriptor.id,
    strategyVersion: descriptor.version,
    spaceId: SPACE_ID,
    scheduledMinute: 4 * MINUTE_MS,
  });
  if (wrapped.dropped) {
    throw new Error(wrapped.note);
  }
  return {
    '@timestamp': new Date(4 * MINUTE_MS).toISOString(),
    queue_id: fingerprint,
    bucket_minute: reading.bucket_start,
    bucket_start: reading.bucket_start,
    importance: reading.importance,
    phase_order: 0,
    retries: 0,
    revision_id: fingerprint,
    signal: wrapped.signal,
    status: { phase: 'pending' },
  };
}

it.each([false, true])('recovers a saved reading after retry (%s)', async (eventAdvanced) => {
  const first = createEntry({ fingerprint: 'search', index: 0, role: 'primary' });
  const second = createEntry({ fingerprint: 'edge', index: 1, role: 'primary' });
  const unmatched = createEntry({ fingerprint: 'database', index: 2, role: 'supporting' });
  const entries = new Map([first, second, unmatched].map((entry) => [entry.queue_id, entry]));
  const storedEvents = new Map<string, StoredEvent>();
  const signals = new InMemorySignalStore();
  const activity = new InMemoryActivityLog();
  const decisions: string[] = [];
  let failOnce = true;

  const run = (runId: string) =>
    publishTriageQueue({
      spaceId: SPACE_ID,
      runId,
      abortSignal: new AbortController().signal,
      queue: {
        readReady: async ({ phase }) => ({
          entries: [...entries.values()].filter(({ status }) => status.phase === phase),
        }),
        transition: async (entry, action) => {
          if (action.type === 'defer') {
            throw new Error('Unexpected deferral');
          }
          entries.set(entry.queue_id, {
            ...entry,
            status:
              action.type === 'decide'
                ? { phase: 'decided', decision: action.decision }
                : { phase: 'published' },
          });
        },
      },
      events: {
        readById: async (_spaceId, eventId) => storedEvents.get(eventId),
        write: async (event: EngineEvent, version) => {
          const previous = storedEvents.get(event.event_id);
          if (
            previous?.version.seqNo !== version?.seqNo ||
            previous?.version.primaryTerm !== version?.primaryTerm
          ) {
            throw new Error('A committed event was updated again');
          }
          const nextVersion = { seqNo: (version?.seqNo ?? 0) + 1, primaryTerm: 1 };
          storedEvents.set(event.event_id, { event, version: nextVersion });
          return nextVersion;
        },
      },
      detectionSignals: {
        publish: async ({ detectionSignal, readingId }) => {
          await signals.publish({ detectionSignal, readingId });
          if (readingId === second.queue_id && failOnce) {
            failOnce = false;
            throw new Error('publication acknowledgement lost');
          }
        },
      },
      activity,
      prepare: async () => {
        let owner = storedEvents.get('incident');
        return {
          accept(stored) {
            owner = stored;
          },
          async decide(entry) {
            decisions.push(entry.queue_id);
            const triage: SignalTriage = {
              comparison: 'not_compared',
              ...(entry === unmatched
                ? { outcome: 'unmatched_supporting' }
                : { outcome: owner ? 'joined' : 'new_event', event_id: 'incident' }),
            };
            const event = applyTriageOutcome({
              signal: entry.signal,
              triage,
              threshold: null,
              nodes: [],
              current: entry === unmatched ? undefined : owner?.event,
              readingId: entry.queue_id,
              now: entry.bucket_start,
            });
            return { triage, event, version: event ? owner?.version : undefined };
          },
        };
      },
    });
  await expect(run('first-run')).rejects.toThrow('publication acknowledgement lost');
  if (eventAdvanced) {
    const saved = storedEvents.get('incident');
    if (!saved) {
      throw new Error('Expected the event before simulating a successor');
    }
    storedEvents.set('incident', {
      event: {
        ...saved.event,
        last_reading_id: 'later-reading',
        title: 'Updated by a successor',
        members: saved.event.members.map((member) =>
          member.title === 'edge' ? { ...member, last_seen: 5 * MINUTE_MS } : member
        ),
      },
      version: { ...saved.version, seqNo: saved.version.seqNo + 1 },
    });
  }
  await run('retry');
  await run('nothing-left');

  expect(decisions).toEqual(['search', 'edge', 'database']);
  expect([...storedEvents.values()]).toEqual([
    expect.objectContaining({
      version: { seqNo: eventAdvanced ? 4 : 2, primaryTerm: 1 },
      event: expect.objectContaining({
        ...(eventAdvanced && { title: 'Updated by a successor' }),
        members: [
          expect.objectContaining({ title: 'search' }),
          expect.objectContaining({
            title: 'edge',
            last_seen: (eventAdvanced ? 5 : 2) * MINUTE_MS,
          }),
        ],
      }),
    }),
  ]);
  expect(signals.written.map(({ data }) => data.triage)).toEqual([
    { comparison: 'not_compared', outcome: 'new_event', event_id: 'incident' },
    { comparison: 'not_compared', outcome: 'joined', event_id: 'incident' },
    { comparison: 'not_compared', outcome: 'unmatched_supporting' },
  ]);
});

describe('a queue write that conflicts', () => {
  const setup = (entry: QueueEntry) => {
    const stored = new Map<string, QueueEntry>([[entry.queue_id, entry]]);
    const signals = new InMemorySignalStore();
    const activity = new InMemoryActivityLog();
    const decide = jest.fn(async (pending: QueueEntry) => {
      const triage: SignalTriage = { comparison: 'not_compared', outcome: 'unmatched_supporting' };
      const event = applyTriageOutcome({
        signal: pending.signal,
        triage,
        threshold: null,
        nodes: [],
        current: undefined,
        readingId: pending.queue_id,
        now: pending.bucket_start,
      });
      return { triage, event };
    });
    const run = (
      transition: (entry: QueueEntry, action: QueueAction) => Promise<void>,
      snapshot: QueueEntry[] = [entry]
    ) =>
      publishTriageQueue({
        spaceId: SPACE_ID,
        runId: 'run',
        abortSignal: new AbortController().signal,
        queue: {
          readReady: async ({ phase }) => ({
            entries: snapshot.filter(({ status }) => status.phase === phase),
          }),
          transition: (queued, action) => transition(queued, action),
        },
        events: {
          readById: async () => undefined,
          write: async () => ({ seqNo: 1, primaryTerm: 1 }),
        },
        detectionSignals: signals,
        activity,
        prepare: async () => ({ accept: () => undefined, decide }),
      });
    return { stored, signals, activity, decide, run };
  };

  it('leaves two concurrent identical decides as one document and no failure', async () => {
    const entry = createEntry({ fingerprint: 'search', index: 0, role: 'supporting' });
    const { stored, signals, activity, run } = setup(entry);
    // The first create wins. The second is rejected and its lookup finds nothing (not refreshed).
    const transition = async (pending: QueueEntry, action: QueueAction) => {
      if (action.type !== 'decide') {
        return;
      }
      if (stored.get(pending.queue_id)?.status.phase === 'decided') {
        throw new StateConflictError(pending.queue_id, 'not_visible');
      }
      stored.set(pending.queue_id, {
        ...pending,
        status: { phase: 'decided', decision: action.decision },
      });
    };

    const [first, second] = await Promise.all([run(transition), run(transition)]);

    expect(signals.written).toHaveLength(1);
    expect([first.waiting, second.waiting].sort()).toEqual([0, 1]);
    expect(activity.recorded).toEqual([expect.objectContaining({ action: 'queue_conflict' })]);
  });

  it('persists nothing when a different revision already won, and keeps other conflicts fatal', async () => {
    const entry = createEntry({ fingerprint: 'search', index: 0, role: 'supporting' });
    const { signals, run } = setup(entry);

    const counts = await run(async ({ queue_id: id }) => {
      throw new StateConflictError(id, 'revision_mismatch');
    });
    expect(counts.waiting).toBe(1);
    expect(signals.written).toEqual([]);

    await expect(
      run(async ({ queue_id: id }) => {
        throw new StateConflictError(id);
      })
    ).rejects.toMatchObject({ name: 'StateConflictError' });
  });
});
