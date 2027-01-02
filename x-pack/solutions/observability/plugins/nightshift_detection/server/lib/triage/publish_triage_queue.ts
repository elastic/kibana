/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActivityLog } from '../activity/activity_log';
import type { EventStore, StoredEvent } from '../events/event_store';
import { StateConflictError } from '../errors/state_conflict_error';
import type { DetectionSignalStore } from '../signals/signal_store';
import { persistTriageDecision } from './persist_triage_decision';
import type { TriagePublication, TriageQueue } from './triage_queue_store';

type QueuePage = Awaited<ReturnType<TriageQueue['readReady']>>;
export type QueueEntry = QueuePage['entries'][number];

export interface TriageRunCounts {
  outcomes: Partial<
    Record<NonNullable<NonNullable<TriagePublication['triage']>['outcome']>, number>
  >;
  /** The detection signals this run published, in publication order. */
  publishedSignals: Array<{
    strategy: string;
    bucketStart: number;
    breached: boolean;
    scheduledAt?: string;
  }>;
  events: { opened: number; changed: number; closed: number };
  waiting: number;
}

const READINGS_PER_TICK = 50;
const MAX_ATTEMPTS = 5;
const PAGE_SIZE = 200;

/**
 * The queue half of triage: pages the readings awaiting triage, recovers saved decisions first,
 * decides the rest in queue order, and moves each entry through pending, decided and published.
 * What a decision writes is `persistTriageDecision`'s job; this function never writes an event or
 * a detection signal itself.
 *
 * The decision must be saved on the entry before `persistTriageDecision` runs, so a run that
 * stops after the decision resumes the saved decision and never calls the agent again. If triage moves into a workflow,
 * this ledger and its recovery are the part a workflow's own step persistence may replace;
 * `decideSignalTriage`, `applyTriageOutcome`, `validateAnswer` and `persistTriageDecision` stay.
 */
export async function publishTriageQueue({
  spaceId,
  runId,
  abortSignal,
  queue,
  events,
  detectionSignals,
  activity,
  addedSince,
  prepare,
}: {
  spaceId: string;
  runId: string;
  abortSignal: AbortSignal;
  queue: Pick<TriageQueue, 'readReady' | 'transition'>;
  events: Pick<EventStore, 'readById' | 'write'>;
  detectionSignals: Pick<DetectionSignalStore, 'publish'>;
  activity: Pick<ActivityLog, 'record'>;
  addedSince?: number;
  prepare: () => Promise<{
    decide(entry: QueueEntry): Promise<TriagePublication>;
    accept(event: StoredEvent): void;
  }>;
}): Promise<TriageRunCounts> {
  const counts: TriageRunCounts = {
    outcomes: {},
    publishedSignals: [],
    events: { opened: 0, changed: 0, closed: 0 },
    waiting: 0,
  };
  let prepared: Awaited<ReturnType<typeof prepare>> | undefined;
  let processed = 0;
  const seen = new Set<string>();

  /**
   * A conflict with a reason means the entry's stored state is unknown to this run: another
   * writer's identical write is not searchable yet (`not_visible`), or a different revision won
   * (`revision_mismatch`). Neither is settled by waiting here, because the tick holds the space
   * lock. The entry stays in the queue, counts as waiting, and the next tick reads the winning
   * revision, so a saved decision is resumed and never replaced. Nothing is persisted for it now.
   */
  const transition = async (
    entry: QueueEntry,
    action: Parameters<typeof queue.transition>[1]
  ): Promise<boolean> => {
    try {
      await queue.transition(entry, action, { refresh: false });
      return true;
    } catch (error) {
      if (!(error instanceof StateConflictError) || !error.reason) {
        throw error;
      }
      counts.waiting++;
      activity.record({
        step: 'write',
        action: 'queue_conflict',
        message: `Queue entry left for the next run: ${
          error.reason === 'not_visible'
            ? 'a concurrent write is not visible yet'
            : 'another run saved a different revision'
        }.`,
        strategy: entry.signal.data.strategy,
        signal_group_hash: entry.signal.group_hash,
      });
      return false;
    }
  };

  for (const phase of ['decided', 'pending'] as const) {
    let after: QueuePage['after'];
    do {
      if (abortSignal.aborted) {
        return counts;
      }
      const page = await queue.readReady({ phase, limit: PAGE_SIZE, after, addedSince });
      for (const entry of page.entries) {
        if (abortSignal.aborted) {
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
              if (!(await transition(entry, { type: 'defer', runId }))) {
                continue;
              }
              counts.waiting++;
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
            try {
              prepared ??= await prepare();
              if (abortSignal.aborted) {
                return counts;
              }
              decision = await prepared.decide(entry);
            } catch (error) {
              if (abortSignal.aborted) {
                return counts;
              }
              throw error;
            }
            if (abortSignal.aborted) {
              return counts;
            }
          }
          if (!(await transition(entry, { type: 'decide', decision }))) {
            continue;
          }
        }
        if (abortSignal.aborted) {
          return counts;
        }

        const persisted = await persistTriageDecision({
          spaceId,
          readingId,
          reading,
          decision,
          resuming: status.phase === 'decided',
          abortSignal,
          events,
          detectionSignals,
          onEventSaved: ({ saved, write }) => {
            prepared?.accept(saved);
            if (write) {
              counts.events[write]++;
            }
          },
        });
        if (!persisted) {
          return counts;
        }
        const { triage } = decision;
        if (triage) {
          counts.publishedSignals.push({
            strategy: reading.data.strategy,
            bucketStart: reading.data.bucket_start,
            breached: reading.status === 'breached',
            scheduledAt: reading.scheduled_timestamp,
          });
          if (triage.outcome) {
            counts.outcomes[triage.outcome] = (counts.outcomes[triage.outcome] ?? 0) + 1;
          }
        }
        if (abortSignal.aborted) {
          return counts;
        }
        await transition({ ...entry, status: { phase: 'decided', decision } }, { type: 'publish' });
        processed++;
      }
      after = page.after;
    } while (after);
  }

  return counts;
}
