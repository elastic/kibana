/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceTypeOf } from '@kbn/core-di';
import type { ActivityLog } from '../activity/activity_log';
import type { EventStore, StoredEvent } from '../events/event_store';
import type { DetectionSignalStore } from '../signals/signal_store';
import type { TriagePublication, TriageQueue } from './triage_queue_store';

const READINGS_PER_TICK = 50;
const MAX_ATTEMPTS = 5;
const PAGE_SIZE = 200;

type Queue = ServiceTypeOf<typeof TriageQueue>;
type QueuePage = Awaited<ReturnType<Queue['readReady']>>;
export type QueueEntry = QueuePage['entries'][number];

export interface TriageRunCounts {
  outcomes: Partial<
    Record<NonNullable<NonNullable<TriagePublication['triage']>['outcome']>, number>
  >;
  signals: Array<{ strategy: string; bucketStart: number; breached: boolean }>;
  events: { opened: number; changed: number; closed: number };
}

/** Recovers accepted writes first, then decides and publishes readings in queue order. */
export async function publishTriageQueue({
  spaceId,
  runId,
  signal,
  queue,
  events,
  signals,
  activity,
  addedSince,
  prepare,
}: {
  spaceId: string;
  runId: string;
  signal: AbortSignal;
  queue: Pick<Queue, 'readReady' | 'transition'>;
  events: Pick<EventStore, 'readById' | 'write'>;
  signals: Pick<DetectionSignalStore, 'publish'>;
  activity: Pick<ActivityLog, 'record'>;
  addedSince?: number;
  prepare: () => Promise<{
    decide(entry: QueueEntry): Promise<TriagePublication>;
    accept(event: StoredEvent): void;
  }>;
}): Promise<TriageRunCounts> {
  const counts: TriageRunCounts = {
    outcomes: {},
    signals: [],
    events: { opened: 0, changed: 0, closed: 0 },
  };
  let prepared: Awaited<ReturnType<typeof prepare>> | undefined;
  let processed = 0;
  const seen = new Set<string>();

  for (const phase of ['decided', 'pending'] as const) {
    let after: QueuePage['after'];
    do {
      if (signal.aborted) {
        return counts;
      }
      const page = await queue.readReady({ phase, limit: PAGE_SIZE, after, addedSince });
      for (const entry of page.entries) {
        if (signal.aborted) {
          return counts;
        }
        const { queue_id: readingId, signal: reading, status, retries } = entry;
        if (seen.has(readingId) || status.phase === 'published') {
          continue;
        }
        seen.add(readingId);
        let decision: TriagePublication;
        if (status.phase === 'decided') {
          decision = status.decision;
        } else {
          if (status.last_deferred_run_id === runId) {
            continue;
          }
          if (processed >= READINGS_PER_TICK) {
            if (reading.status === 'breached' && retries + 1 < MAX_ATTEMPTS) {
              await queue.transition(entry, { type: 'defer', runId }, false);
              activity.record({
                step: 'cap',
                action: 'deferred',
                message: `Reading deferred at the per-run limit (attempt ${retries + 1}).`,
                strategy: reading.data.strategy,
                signal_group_hash: reading.group_hash,
              });
              continue;
            }
            decision = {
              triage:
                reading.status === 'breached'
                  ? {
                      comparison: 'not_compared',
                      outcome: 'deferred',
                      outcome_reason: 'reading_limit',
                    }
                  : { comparison: 'not_compared' },
            };
          } else {
            prepared ??= await prepare();
            if (signal.aborted) {
              return counts;
            }
            decision = await prepared.decide(entry);
            if (signal.aborted) {
              return counts;
            }
          }
          await queue.transition(entry, { type: 'decide', decision }, false);
        }
        if (signal.aborted) {
          return counts;
        }

        // A crash after either write resumes this same decision and event version.
        const { triage, event, version } = decision;
        if (event) {
          const existing =
            status.phase === 'decided' ? await events.readById(spaceId, event.event_id) : undefined;
          if (signal.aborted) {
            return counts;
          }
          const saved =
            existing?.event.last_reading_id === readingId
              ? existing
              : { event, version: await events.write(event, version) };
          prepared?.accept(saved);
          if (triage?.outcome === 'new_event') {
            counts.events.opened++;
          } else {
            counts.events.changed++;
          }
        }
        if (signal.aborted) {
          return counts;
        }
        if (triage) {
          await signals.publish(
            { ...reading, data: { ...reading.data, triage } },
            readingId,
            status.phase === 'decided'
          );
          counts.signals.push({
            strategy: reading.data.strategy,
            bucketStart: reading.data.bucket_start,
            breached: reading.status === 'breached',
          });
          if (triage.outcome) {
            counts.outcomes[triage.outcome] = (counts.outcomes[triage.outcome] ?? 0) + 1;
          }
        }
        await queue.transition(
          { ...entry, status: { phase: 'decided', decision } },
          { type: 'publish' },
          false
        );
        processed++;
      }
      after = page.after;
    } while (after);
  }

  return counts;
}
