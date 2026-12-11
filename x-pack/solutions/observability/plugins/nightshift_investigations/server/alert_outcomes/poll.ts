/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { NightshiftTelemetryClient } from '../telemetry';
import { getProviderAdapterById, type AdapterContext, type ReportedCheck } from './adapters';
import type { AlertOutcomeTrackingStore, StoredTrackingRecord } from './tracking_store';
import type { AlertRef, CheckResult, StopReason, TrackingRecord } from './types';

/** Matches the failure sweep's schedule: the first check is the sweep after round 1. */
export const POLL_INTERVAL_MS = 5 * 60_000;
export const HARD_CAP_MS = 7 * 24 * 60 * 60_000;
/** Consecutive confirmed access failures before tracking stops as `access_lost`. */
export const MAX_CONSECUTIVE_FAILURES = 5;
/** Tolerates the sweep starting slightly early, so a record checked once per run stays due. */
export const SCHEDULE_SLACK_MS = 30_000;
export const RECOVERING_RETRY_AFTER_MS = 15 * 60_000;
const DUE_BATCH_SIZE = 200;
const STUCK_BATCH_SIZE = 20;

export interface PollAlertOutcomesDeps {
  trackingStore: AlertOutcomeTrackingStore;
  isEnabled: () => boolean;
  adapterContext: AdapterContext;
  /**
   * Open or closed per investigation; ids that do not exist or are not readable are missing, and
   * only an explicit `closed` stops tracking.
   */
  getInvestigationStatuses: (ids: string[]) => Promise<Map<string, 'open' | 'closed'>>;
  /**
   * When the investigation's latest alert recovery round started, if it has one; `readable: false`
   * when the investigation is deleted or not readable, which Agent Builder does not tell apart.
   */
  getLatestRecoveryRound: (
    investigationId: string
  ) => Promise<{ readable: false } | { readable: true; startedAt?: string }>;
  followUpExternalAlertRecovery: (
    record: TrackingRecord & { ref: AlertRef },
    checkWindow: RecoveryWindow
  ) => Promise<{ execution_id: string } | undefined>;
  telemetry?: NightshiftTelemetryClient;
  logger: Logger;
  now?: () => number;
}

/** What polling knows about when the alert recovered, for the recovery round's brief. */
export interface RecoveryWindow {
  postReceivedAt: string;
  /** The last check that saw the alert firing; absent when no check did. */
  firingSeenAt?: string;
  /** The check that saw it recovered. */
  recoveredBy: string;
  /** When the alerting system says it recovered, if it said. */
  reportedRecoveredAt?: string;
}

const recoveryWindowOf = (record: TrackingRecord, recoveredBy: string): RecoveryWindow => ({
  postReceivedAt: record.post_received_at,
  ...(record.last_firing_at ? { firingSeenAt: record.last_firing_at } : {}),
  recoveredBy,
  ...(record.reported_recovered_at ? { reportedRecoveredAt: record.reported_recovered_at } : {}),
});

export interface PollAlertOutcomesResult {
  checked: number;
  recovered: number;
  stopped: number;
  errors: number;
  timed_out: boolean;
  skipped?: 'disabled';
}

type CheckCounts = Record<
  'checked' | 'firing' | 'recovered' | 'stale' | 'unknown' | 'errors',
  number
>;

const secondsBetween = (from: string | undefined, to: number): number | undefined => {
  const start = from ? Date.parse(from) : NaN;
  return Number.isNaN(start) ? undefined : Math.max(0, Math.round((to - start) / 1000));
};

/**
 * Checks the space's due tracking records against their sources, read-only and without an LLM,
 * and hands recoveries to a recovery round. Stops at `deadline`; the oldest checks go first, so
 * the next run resumes where this one stopped.
 */
export const pollAlertOutcomes = async (
  deps: PollAlertOutcomesDeps,
  {
    spaceId,
    deadline,
    abortSignal,
  }: { spaceId: string; deadline: number; abortSignal?: AbortSignal }
): Promise<PollAlertOutcomesResult> => {
  const { trackingStore, telemetry, logger } = deps;
  const clock = deps.now ?? Date.now;
  const result: PollAlertOutcomesResult = {
    checked: 0,
    recovered: 0,
    stopped: 0,
    errors: 0,
    timed_out: false,
  };
  const hasTime = () => {
    if (abortSignal?.aborted || clock() >= deadline) {
      result.timed_out = true;
      return false;
    }
    return true;
  };
  if (!deps.isEnabled()) return { ...result, skipped: 'disabled' };

  const stop = async (stored: StoredTrackingRecord, reason: StopReason, at: number) => {
    const updated = await trackingStore.update(stored, {
      state: 'stopped',
      stop_reason: reason,
      updated_at: new Date(at).toISOString(),
    });
    if (!updated) return;
    result.stopped++;
    telemetry?.reportAlertOutcome({
      transition: 'stopped',
      reason,
      ...(stored.record.source ? { source: stored.record.source } : {}),
      ...(stored.record.automation_id ? { automation_id: stored.record.automation_id } : {}),
      ...(secondsBetween(stored.record.post_received_at, at) !== undefined
        ? { tracked_seconds: secondsBetween(stored.record.post_received_at, at) }
        : {}),
    });
  };

  /** Queues the round for a claimed record and records its execution; a failure leaves it claimed. */
  const queueRound = async (
    claimed: StoredTrackingRecord,
    checkWindow: RecoveryWindow,
    at: number
  ) => {
    const { record } = claimed;
    if (!record.ref) return;
    try {
      const queued = await deps.followUpExternalAlertRecovery(
        { ...record, ref: record.ref },
        checkWindow
      );
      if (!queued) {
        await stop(claimed, 'investigation_closed', at);
        return;
      }
      await trackingStore.update(claimed, {
        state: 'recovered',
        recovery_execution_id: queued.execution_id,
        updated_at: new Date(at).toISOString(),
      });
      result.recovered++;
      telemetry?.reportAlertOutcome({
        transition: 'round_queued',
        ...(record.source ? { source: record.source } : {}),
        ...(record.automation_id ? { automation_id: record.automation_id } : {}),
      });
    } catch (error) {
      result.errors++;
      logger.warn(
        `Could not queue the recovery round of investigation "${
          record.investigation_id
        }"; retrying after ${RECOVERING_RETRY_AFTER_MS / 60_000} minutes: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  };

  const handOff = async (stored: StoredTrackingRecord, check: CheckResult, at: number) => {
    const iso = new Date(at).toISOString();
    // The claim is what keeps two runs that both see the recovery from queueing two rounds.
    const claimed = await trackingStore.update(stored, {
      state: 'recovering',
      recovering_since: iso,
      recovered_seen_at: iso,
      ...(check.status === 'recovered' && check.recovered_at
        ? { reported_recovered_at: check.recovered_at }
        : {}),
      last_status: 'recovered',
      last_checked_at: iso,
      check_count: (stored.record.check_count ?? 0) + 1,
      updated_at: iso,
    });
    if (!claimed) return;
    const lag = check.status === 'recovered' ? secondsBetween(check.recovered_at, at) : undefined;
    const tracked = secondsBetween(stored.record.post_received_at, at);
    telemetry?.reportAlertOutcome({
      transition: 'recovered',
      ...(stored.record.source ? { source: stored.record.source } : {}),
      ...(stored.record.automation_id ? { automation_id: stored.record.automation_id } : {}),
      ...(lag !== undefined ? { detection_lag_seconds: lag } : {}),
      ...(tracked !== undefined ? { tracked_seconds: tracked } : {}),
    });
    await queueRound(claimed, recoveryWindowOf(claimed.record, iso), at);
  };

  /** Retries claims a crash left without a round, unless the round exists after all. */
  const retryStuckRecoveries = async () => {
    const stuck = await trackingStore.findStuckRecovering({
      spaceId,
      before: new Date(clock() - RECOVERING_RETRY_AFTER_MS).toISOString(),
      size: STUCK_BATCH_SIZE,
    });
    /** Moves the claim behind the others, so one unreadable investigation never stalls the space. */
    const backOff = (stored: StoredTrackingRecord) =>
      trackingStore.update(stored, {
        recovering_since: new Date(clock()).toISOString(),
        updated_at: new Date(clock()).toISOString(),
      });
    for (const stored of stuck) {
      if (!hasTime()) return;
      if (clock() - Date.parse(stored.record.post_received_at) > HARD_CAP_MS) {
        await stop(stored, 'expired', clock());
        continue;
      }
      // Fixed at the claim, unlike `recovering_since`, which every back-off moves.
      const claimedAt =
        stored.record.recovered_seen_at ??
        stored.record.recovering_since ??
        stored.record.updated_at;
      let latestRound: Awaited<ReturnType<PollAlertOutcomesDeps['getLatestRecoveryRound']>>;
      try {
        latestRound = await deps.getLatestRecoveryRound(stored.record.investigation_id);
      } catch (error) {
        result.errors++;
        logger.warn(
          `Could not read the rounds of investigation "${stored.record.investigation_id}": ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        await backOff(stored);
        continue;
      }
      const at = clock();
      const iso = new Date(at).toISOString();
      if (!latestRound.readable) {
        // A deleted investigation looks the same as one the sweep lost access to; the hard cap ends it.
        await backOff(stored);
        continue;
      }
      if (latestRound.startedAt && Date.parse(latestRound.startedAt) >= Date.parse(claimedAt)) {
        await trackingStore.update(stored, { state: 'recovered', updated_at: iso });
        continue;
      }
      // The lookup can use up the budget; save the checkpoint rather than start more work.
      if (!hasTime()) return;
      const reclaimed = await trackingStore.update(stored, {
        recovering_since: iso,
        updated_at: iso,
      });
      if (!reclaimed) continue;
      await queueRound(reclaimed, recoveryWindowOf(reclaimed.record, claimedAt), at);
    }
  };

  try {
    await retryStuckRecoveries();
    if (!hasTime()) return result;

    const selectedAt = clock();
    const due = await trackingStore.findDue({
      spaceId,
      now: new Date(selectedAt).toISOString(),
      size: DUE_BATCH_SIZE,
    });
    if (due.length === 0) return result;
    // From selection, not processing, time, so a record checked late in this run is due next run.
    const next = new Date(selectedAt + POLL_INTERVAL_MS - SCHEDULE_SLACK_MS).toISOString();
    /** Every selected record moves forward, so records nobody can act on never block the batch. */
    const defer = (stored: StoredTrackingRecord, at: number) =>
      trackingStore.update(stored, {
        next_check_at: next,
        updated_at: new Date(at).toISOString(),
      });
    const statuses = await deps.getInvestigationStatuses(
      due.map(({ record }) => record.investigation_id)
    );

    const checkable = new Map<string, StoredTrackingRecord[]>();
    for (const stored of due) {
      if (!hasTime()) return result;
      const at = clock();
      const status = statuses.get(stored.record.investigation_id);
      const adapterId = stored.record.ref?.adapter;
      if (status === 'closed') {
        await stop(stored, 'investigation_closed', at);
      } else if (at - Date.parse(stored.record.post_received_at) > HARD_CAP_MS) {
        await stop(stored, 'expired', at);
      } else if (status === undefined || !adapterId || !getProviderAdapterById(adapterId)) {
        // An unreadable investigation, or an adapter only a newer Kibana knows, is not an outcome.
        await defer(stored, at);
      } else {
        checkable.set(adapterId, [...(checkable.get(adapterId) ?? []), stored]);
      }
    }

    const saveCheck = async (
      stored: StoredTrackingRecord,
      check: CheckResult,
      counts: CheckCounts
    ) => {
      const at = clock();
      const iso = new Date(at).toISOString();
      const checkCount = (stored.record.check_count ?? 0) + 1;
      counts.checked++;
      result.checked++;
      switch (check.status) {
        case 'firing':
          counts.firing++;
          await trackingStore.update(stored, {
            last_status: 'firing',
            last_checked_at: iso,
            check_count: checkCount,
            last_firing_at: iso,
            next_check_at: next,
            consecutive_failures: 0,
            updated_at: iso,
          });
          break;
        case 'recovered':
          counts.recovered++;
          await handOff(stored, check, at);
          break;
        case 'stale':
        case 'unknown':
          // A quiet alert may belong to a slow rule; only the source or the hard cap ends it.
          if (check.status === 'stale') counts.stale++;
          else counts.unknown++;
          if (check.status === 'unknown' && check.stop) {
            await stop(stored, check.stop, at);
          } else {
            await trackingStore.update(stored, {
              last_status: check.status,
              last_checked_at: iso,
              check_count: checkCount,
              next_check_at: next,
              consecutive_failures: 0,
              updated_at: iso,
            });
          }
          break;
        case 'error': {
          counts.errors++;
          result.errors++;
          const failures =
            check.kind === 'access_denied'
              ? stored.record.consecutive_failures + 1
              : stored.record.consecutive_failures;
          if (failures >= MAX_CONSECUTIVE_FAILURES) {
            await stop(stored, 'access_lost', at);
          } else {
            await trackingStore.update(stored, {
              last_status: 'error',
              last_checked_at: iso,
              check_count: checkCount,
              next_check_at: next,
              consecutive_failures: failures,
              updated_at: iso,
            });
          }
          logger.debug(
            `Alert outcome check failed for investigation "${stored.record.investigation_id}" (${check.kind}, ${failures}/${MAX_CONSECUTIVE_FAILURES} access failures): ${check.message}`
          );
          break;
        }
      }
    };

    for (const [adapterId, records] of checkable) {
      if (!hasTime()) break;
      const adapter = getProviderAdapterById(adapterId)!;
      const counts: CheckCounts = {
        checked: 0,
        firing: 0,
        recovered: 0,
        stale: 0,
        unknown: 0,
        errors: 0,
      };
      const saved = new Set<number>();
      // The adapter reports groups concurrently; saving them one at a time keeps the writes and
      // the recovery rounds they queue as sequential as a single batch.
      let saving = Promise.resolve();
      const save = (checks: ReportedCheck[]) => {
        saving = saving.then(async () => {
          for (const { index, result: check } of checks) {
            if (!hasTime()) break;
            const stored = records[index];
            if (!stored || saved.has(index)) continue;
            saved.add(index);
            await saveCheck(stored, check, counts);
          }
        });
        return saving;
      };
      await adapter.check(
        records.map(({ record }) => record.ref!),
        deps.adapterContext,
        clock(),
        save
      );
      await save(
        records.flatMap((_, index) =>
          saved.has(index) ? [] : [{ index, result: { status: 'unknown' as const } }]
        )
      );
      telemetry?.reportAlertOutcomeChecks({ source: adapter.source, ...counts });
    }
  } catch (error) {
    result.errors++;
    logger.warn(
      `Alert outcome polling failed in space ${spaceId}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  return result;
};
