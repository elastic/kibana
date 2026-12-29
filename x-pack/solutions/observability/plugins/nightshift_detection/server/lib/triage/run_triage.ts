/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import type { ActivityRecord } from '../../../common/activity';
import type { DetectionSignal } from '../../../common/detection_signal';
import type { SignalTriage } from '../../../common/signal_triage';
import type { EventStore } from '../events/event_store';
import type { ReadingLease, ReadingStateStore } from '../state/reading_state_store';
import type { EventMutation, ReadingDecision, ReadingDecisionServices } from './decide_reading';
import { decideReading } from './decide_reading';

type State = ReadingStateStore<ReadingDecision>;
type QueuePage = Awaited<ReturnType<State['readReady']>>;
type OutcomeCounts = Partial<Record<NonNullable<SignalTriage['outcome']>, number>>;

interface TriageServices extends ReadingDecisionServices {
  state: Pick<State, 'accept' | 'enqueue' | 'finishAccepted' | 'readReady' | 'refreshReady'>;
  events: Pick<EventStore, 'read' | 'readById' | 'write'>;
  /** Repeating a write for the same reading ID must acknowledge the existing signal. */
  publish(readingId: string, signal: DetectionSignal): Promise<void>;
  record(entry: ActivityRecord): void;
}

const READING_LIMIT = 50;

async function loadQueue(
  state: TriageServices['state'],
  spaceId: string,
  phase: 'pending' | 'decided'
): Promise<QueuePage['readings']> {
  const readings: QueuePage['readings'] = [];
  let after: QueuePage['after'];
  do {
    const page = await state.readReady({
      spaceId,
      phase,
      limit: READING_LIMIT - readings.length,
      after,
    });
    readings.push(...page.readings);
    after = page.after;
  } while (after && readings.length < READING_LIMIT);
  return readings;
}

/** Runs bounded per-space triage with an acquired lease and the caller's judge and publisher. */
export async function runTriage({
  lease,
  signals,
  services,
}: {
  lease: ReadingLease;
  signals: DetectionSignal[];
  services: TriageServices;
}): Promise<OutcomeCounts> {
  const { spaceId } = lease;
  const { state, events } = services;
  if (signals.some(({ space_id: signalSpace }) => signalSpace !== spaceId)) {
    throw new Error(`Cannot triage readings from another space in [${spaceId}]`);
  }
  await state.finishAccepted(lease);
  for (const batch of chunk(signals, READING_LIMIT)) {
    await Promise.all(batch.map((signal) => state.enqueue(signal)));
  }
  await state.refreshReady();
  const [decided, pending] = await Promise.all([
    loadQueue(state, spaceId, 'decided'),
    loadQueue(state, spaceId, 'pending'),
  ]);
  // Recover saved mutations before deciding any new work, even if an older bucket just arrived.
  const selected = [...decided, ...pending].slice(0, READING_LIMIT);
  const series = [...new Set(selected.map(({ reading }) => reading.signal.group_hash))];
  const storedEvents = selected.length === 0 ? [] : await events.read({ spaceId, series });
  const workingSet = new Map<string, EventMutation>(
    storedEvents.map((stored) => [stored.event.event_id, stored])
  );
  const counts: OutcomeCounts = {};

  for (const {
    id,
    reading: { signal, status },
  } of selected) {
    if (status.phase === 'published') continue;
    const recovered = status.phase === 'decided';
    const decision = recovered
      ? status.decision
      : await decideReading({ readingId: id, signal, workingSet, services });
    if (!recovered) {
      await state.accept(lease, id, { type: 'decide', decision });
      await state.finishAccepted(lease);
    }

    if (decision.mutation) {
      const { event, version } = decision.mutation;
      const alreadyApplied = recovered ? await events.readById(spaceId, event.event_id) : undefined;
      const committed =
        alreadyApplied?.event.last_reading_id === id
          ? alreadyApplied
          : { event, version: await events.write(event, version) };
      workingSet.set(event.event_id, committed);
    }
    await services.publish(id, { ...signal, data: { ...signal.data, triage: decision.triage } });
    await state.accept(lease, id, { type: 'publish' });
    await state.finishAccepted(lease);

    for (const entry of decision.activity) services.record(entry);
    const { outcome } = decision.triage;
    if (outcome) counts[outcome] = (counts[outcome] ?? 0) + 1;
  }
  return counts;
}
