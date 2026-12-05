/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_ACTIONS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import { inject, injectable } from 'inversify';
import { isError } from 'lodash';
import { v4 as uuidV4 } from 'uuid';
import { ALERTING_LOG_CODES } from '../errors/error_codes';
import { ConfigService } from '../services/config_service/config_service';
import {
  LoggerServiceToken,
  type LoggerServiceContract,
} from '../services/logger_service/logger_service';
import type { StorageServiceContract } from '../services/storage_service/storage_service';
import { StorageServiceInternalToken } from '../services/storage_service/tokens';
import {
  MAX_STALENESS_HORIZON_MS,
  MAX_WINDOW_MINUTES,
  MAX_WINDOW_SHRINK_LEVEL,
  OVERLAP_WINDOW_MINUTES,
  PRE_FETCH_STUCK_ADVANCE_LAG_MS,
  SETTLE_BUFFER_SECONDS,
  STUCK_TICK_LIMIT,
  TRANSIENT_STREAK_GAP_MS,
  getScanWindowMs,
  getTickDeadlineMs,
} from './constants';
import { DispatcherPipeline, type DispatcherPipelineContract } from './execution_pipeline';
import { AlertScan } from './state';
import { FETCH_ALERTS_STEP_NAME } from './steps/fetch_alerts_step';
import { toAction } from './steps/utils/action_documents';
import type {
  DispatcherExecutionParams,
  DispatcherExecutionResult,
  DispatcherPipelineInput,
  DispatcherPipelineResult,
} from './types';
import { computeNextWatermark } from './watermark';

const NEVER_ABORTED = new AbortController().signal;

const isValidDate = (d: Date | undefined): d is Date =>
  d instanceof Date && !Number.isNaN(d.getTime());

// Growing back on a tick a later step aborted would retry the same watermark
// with a larger window, so only a tick that runs to an outcome grows it. Later
// steps scale with `dispatcher.run.alerts.max`, not with the window.
const getNextWindowShrinkLevel = ({
  windowShrinkLevel,
  pipelineResult,
  deadlineExceeded,
}: {
  windowShrinkLevel: number;
  pipelineResult: DispatcherPipelineResult;
  deadlineExceeded: boolean;
}): number => {
  const { haltReason, abortedStep, finalState } = pipelineResult;
  if (haltReason === 'aborted' || haltReason === 'commit_failed') {
    return deadlineExceeded && abortedStep === FETCH_ALERTS_STEP_NAME
      ? Math.min(windowShrinkLevel + 1, MAX_WINDOW_SHRINK_LEVEL)
      : windowShrinkLevel;
  }
  return finalState.scan !== undefined || haltReason === 'no_alerts'
    ? Math.max(windowShrinkLevel - 1, 0)
    : windowShrinkLevel;
};

interface TransientStreak {
  since?: Date;
  lastHaltAt?: Date;
}

// A gap longer than TRANSIENT_STREAK_GAP_MS since the last halt (an outage, a pause,
// or thrown ticks) ends the streak, so only consecutive halts count toward the horizon.
const resolveTransientStreak = ({
  transientFailingSince,
  lastTransientHaltAt,
  startedAt,
}: {
  transientFailingSince?: Date;
  lastTransientHaltAt?: Date;
  startedAt: Date;
}): TransientStreak => {
  if (!isValidDate(transientFailingSince) || !isValidDate(lastTransientHaltAt)) {
    return {};
  }
  if (startedAt.getTime() - lastTransientHaltAt.getTime() > TRANSIENT_STREAK_GAP_MS) {
    return {};
  }
  return { since: transientFailingSince, lastHaltAt: lastTransientHaltAt };
};

const extendTransientStreak = (
  streak: TransientStreak,
  startedAt: Date
): Pick<DispatcherExecutionResult, 'nextTransientFailingSince' | 'nextLastTransientHaltAt'> => ({
  nextTransientFailingSince: streak.since ?? startedAt,
  nextLastTransientHaltAt: new Date(),
});

// AbortSignal.timeout / AbortSignal.any are unavailable in the jsdom test env,
// so the deadline is wired manually.
const combineSignalWithDeadline = (
  signal: AbortSignal,
  deadlineMs: number
): { signal: AbortSignal; deadlineExceeded: () => boolean; cleanup: () => void } => {
  const deadlineController = new AbortController();
  const deadlineTimer = setTimeout(() => deadlineController.abort(), deadlineMs);

  const tickController = new AbortController();
  const abortTick = () => tickController.abort();
  if (signal.aborted) {
    abortTick();
  } else {
    signal.addEventListener('abort', abortTick, { once: true });
    deadlineController.signal.addEventListener('abort', abortTick, { once: true });
  }

  return {
    signal: tickController.signal,
    deadlineExceeded: () => deadlineController.signal.aborted,
    cleanup: () => {
      clearTimeout(deadlineTimer);
      signal.removeEventListener('abort', abortTick);
      deadlineController.signal.removeEventListener('abort', abortTick);
    },
  };
};

export interface DispatcherServiceContract {
  run(params: DispatcherExecutionParams): Promise<DispatcherExecutionResult>;
}

@injectable()
export class DispatcherService implements DispatcherServiceContract {
  private readonly parentLogger: LoggerServiceContract;
  private readonly tickDeadlineMs: number;

  constructor(
    @inject(DispatcherPipeline) private readonly pipeline: DispatcherPipelineContract,
    @inject(StorageServiceInternalToken) private readonly storageService: StorageServiceContract,
    @inject(LoggerServiceToken) logger: LoggerServiceContract,
    @inject(ConfigService) configService: ConfigService
  ) {
    this.parentLogger = logger.forSubsystem('dispatcher');
    const dispatcher = configService.get('dispatcher');
    this.tickDeadlineMs = getTickDeadlineMs(dispatcher.run.timeout);
  }

  public async run({
    eventWatermark,
    stuckTicks = 0,
    backoffTicks = 0,
    windowShrinkLevel = 0,
    transientFailingSince,
    lastTransientHaltAt,
    signal = NEVER_ABORTED,
    taskId,
  }: DispatcherExecutionParams): Promise<DispatcherExecutionResult> {
    const startedAt = new Date();
    const logger = this.parentLogger.withLabels({ task_id: taskId });

    const streak = resolveTransientStreak({
      transientFailingSince,
      lastTransientHaltAt,
      startedAt,
    });
    const { watermark: resolvedWatermark, resetStuckTicks } = this.resolveWatermark({
      eventWatermark,
      streakSince: streak.since,
      startedAt,
      logger,
    });
    const baseStuckTicks = resetStuckTicks ? 0 : stuckTicks;
    const currentShrinkLevel = Math.min(windowShrinkLevel, MAX_WINDOW_SHRINK_LEVEL);
    const { overlapMs, spanMs } = getScanWindowMs(currentShrinkLevel);
    const windowStart = new Date(resolvedWatermark.getTime() - overlapMs);
    const maxEnd = new Date(windowStart.getTime() + spanMs);
    const settled = new Date(startedAt.getTime() - SETTLE_BUFFER_SECONDS * 1_000);
    const windowEnd = maxEnd < settled ? maxEnd : settled;

    const {
      signal: tickSignal,
      deadlineExceeded,
      cleanup,
    } = combineSignalWithDeadline(signal, this.tickDeadlineMs);

    try {
      const input: DispatcherPipelineInput = {
        startedAt,
        eventWatermark: resolvedWatermark,
        windowStart,
        windowEnd,
        executionUuid: uuidV4(),
        signal: tickSignal,
      };
      const pipelineResult = await this.pipeline.execute(input, logger);
      const deadlineHit = deadlineExceeded();
      const nextWindowShrinkLevel = getNextWindowShrinkLevel({
        windowShrinkLevel: currentShrinkLevel,
        pipelineResult,
        deadlineExceeded: deadlineHit,
      });

      if (pipelineResult.haltReason === 'aborted') {
        if (deadlineHit) {
          logger.warn({
            code: ALERTING_LOG_CODES.DISPATCHER_TICK_DEADLINE_EXCEEDED,
            message: () =>
              `tick deadline (${this.tickDeadlineMs}ms) exceeded ` +
              `(step: ${pipelineResult.abortedStep ?? 'none in flight'}); pipeline stopped early. ` +
              `Watermark is safe. Next scan window: ` +
              `${getScanWindowMs(nextWindowShrinkLevel).spanMs}ms ` +
              `(shrink level ${nextWindowShrinkLevel}/${MAX_WINDOW_SHRINK_LEVEL}).`,
          });
        } else {
          logger.debug({
            message: 'pipeline aborted by Task Manager signal.',
          });
        }
      }

      const nextWatermark = computeNextWatermark({ input, result: pipelineResult });
      const isStuck = nextWatermark.getTime() === resolvedWatermark.getTime();
      const isTransientHalt =
        pipelineResult.haltReason === 'aborted' || pipelineResult.haltReason === 'commit_failed';
      // An abort after some groups concluded means the dispatcher is behind, not that ES is
      // degraded: backing off would only grow the backlog, so the next tick runs on schedule.
      const isFailedTransientHalt = isTransientHalt && !pipelineResult.progressed;
      const nextBackoffTicks = isFailedTransientHalt ? backoffTicks + 1 : 0;
      // A non-transient stall never starts a streak but keeps one going, so an escape
      // hatch whose write keeps failing stays bounded by the staleness horizon.
      const keepsStreak =
        isFailedTransientHalt || (isStuck && !isTransientHalt && streak.since !== undefined);
      const nextStreak = keepsStreak ? extendTransientStreak(streak, startedAt) : {};
      const nextStuckTicks = isTransientHalt ? baseStuckTicks : isStuck ? baseStuckTicks + 1 : 0;
      const scan = pipelineResult.finalState.scan ?? AlertScan.empty();

      logger.debug({
        message: () => {
          const watermarkLagMs = startedAt.getTime() - nextWatermark.getTime();
          const windowSpanMs = windowEnd.getTime() - windowStart.getTime();
          return [
            'tick:',
            `halt_reason=${pipelineResult.haltReason ?? 'completed'}`,
            `watermark_lag_ms=${watermarkLagMs}`,
            `window_span_ms=${windowSpanMs}`,
            `truncated=${scan.truncated}`,
            `alert_count=${scan.alerts.length}`,
            `stuck_ticks=${nextStuckTicks}`,
            `backoff_ticks=${nextBackoffTicks}`,
            `window_shrink_level=${nextWindowShrinkLevel}`,
            `transient_failing_since=${
              nextStreak.nextTransientFailingSince?.toISOString() ?? 'none'
            }`,
          ].join(' ');
        },
      });

      if (!isTransientHalt && nextStuckTicks >= STUCK_TICK_LIMIT) {
        const escaped = await this.escapeStuckWatermark({
          input,
          pipelineResult,
          backoffTicks,
          streak,
          logger,
        });
        return { ...escaped, nextWindowShrinkLevel };
      }

      return {
        startedAt,
        nextWatermark,
        nextStuckTicks,
        nextBackoffTicks,
        nextWindowShrinkLevel,
        ...nextStreak,
        pipelineResult,
      };
    } finally {
      cleanup();
    }
  }

  private resolveWatermark({
    eventWatermark,
    streakSince,
    startedAt,
    logger,
  }: {
    eventWatermark: Date | undefined;
    streakSince: Date | undefined;
    startedAt: Date;
    logger: LoggerServiceContract;
  }): { watermark: Date; resetStuckTicks: boolean } {
    if (isValidDate(eventWatermark)) {
      const stalenessFloor = new Date(startedAt.getTime() - MAX_STALENESS_HORIZON_MS);
      const streakExpired = streakSince !== undefined && streakSince <= stalenessFloor;
      if (streakExpired && eventWatermark < stalenessFloor) {
        // Set resolvedWatermark OVERLAP_WINDOW_MINUTES ahead of stalenessFloor so
        // an unshrunk windowStart (resolvedWatermark - OVERLAP) equals startedAt - 24h
        // and subsequent halted retry ticks have 10m of hysteresis without re-warning.
        const clampedWatermark = new Date(
          stalenessFloor.getTime() + OVERLAP_WINDOW_MINUTES * 60_000
        );
        logger.warn({
          code: ALERTING_LOG_CODES.DISPATCHER_WATERMARK_STALENESS_SKIPPED,
          message: `Transient failures for over 24h (since ${streakSince.toISOString()}); event watermark clamped to 24h floor, older rule events are skipped`,
        });
        return { watermark: clampedWatermark, resetStuckTicks: true };
      }
      return { watermark: eventWatermark, resetStuckTicks: false };
    }

    const seed = new Date(startedAt.getTime() - OVERLAP_WINDOW_MINUTES * 60_000);

    if (eventWatermark) {
      logger.warn({
        code: ALERTING_LOG_CODES.DISPATCHER_INVALID_WATERMARK,
        message: () =>
          `eventWatermark is Invalid Date; falling back to cold start ` +
          `(${OVERLAP_WINDOW_MINUTES}m ago). Rule events older than that will not be dispatched.`,
      });
      return { watermark: seed, resetStuckTicks: true };
    }

    logger.info({
      message: () =>
        `no persisted watermark; starting from ${OVERLAP_WINDOW_MINUTES}m ago. ` +
        `Rule events older than that will not be dispatched.`,
    });
    return { watermark: seed, resetStuckTicks: true };
  }

  /**
   * The watermark has not advanced for STUCK_TICK_LIMIT consecutive non-transient
   * ticks: force-record the blocking alerts as `unmatched` so the `.alert-actions`
   * dedup mark moves past them, then advance the watermark.
   */
  private async escapeStuckWatermark({
    input,
    pipelineResult,
    backoffTicks,
    streak,
    logger,
  }: {
    input: DispatcherPipelineInput;
    pipelineResult: DispatcherPipelineResult;
    backoffTicks: number;
    streak: TransientStreak;
    logger: LoggerServiceContract;
  }): Promise<Omit<DispatcherExecutionResult, 'nextWindowShrinkLevel'>> {
    const { startedAt, eventWatermark, windowEnd } = input;
    const blockingAlerts = pipelineResult.finalState.scan?.alerts ?? [];
    const lagMs = startedAt.getTime() - eventWatermark.getTime();

    if (blockingAlerts.length === 0) {
      // No alerts were fetched (for example, the scan query was rejected with
      // `inline_stats_too_large`): nothing to force-record, and advancing
      // would silently drop the window. Hold while lag is within one max scan
      // window so the scan can recover and the overlap re-read still covers the
      // window; past that, skip the unread window rather than stall forever.
      const haltReason = pipelineResult.haltReason ?? 'completed';
      if (lagMs > PRE_FETCH_STUCK_ADVANCE_LAG_MS) {
        logger.error({
          code: ALERTING_LOG_CODES.DISPATCHER_ESCAPE_HATCH_PRE_FETCH_FORCED_ADVANCE,
          message: () =>
            `escape hatch triggered with no fetched alerts (halt_reason: ${haltReason}, ` +
            `lag: ${lagMs}ms > ${MAX_WINDOW_MINUTES}m). Force-advancing to ` +
            `${windowEnd.toISOString()}; unread alerts in this window are skipped.`,
          error: new Error(`Pre-fetch watermark stuck at ${eventWatermark.toISOString()}`),
        });
        return {
          startedAt,
          nextWatermark: windowEnd,
          nextStuckTicks: 0,
          nextBackoffTicks: 0,
          pipelineResult,
        };
      }

      logger.warn({
        code: ALERTING_LOG_CODES.DISPATCHER_ESCAPE_HATCH_PRE_FETCH_STUCK,
        message: () =>
          `escape hatch triggered with no fetched alerts (halt_reason: ${haltReason}, ` +
          `lag: ${lagMs}ms). Holding watermark at ${eventWatermark.toISOString()} ` +
          `and resetting stuck counter.`,
      });
      return {
        startedAt,
        nextWatermark: eventWatermark,
        nextStuckTicks: 0,
        nextBackoffTicks: 0,
        pipelineResult,
      };
    }

    // On a truncated batch, advance only to the truncation edge so the tail
    // (beyond `dispatcher.run.alerts.max`) is re-read and also escape-hatched next tick.
    // The edge can sit at or behind the watermark (that is what made a truncated
    // tick stuck) — clamp so the watermark never regresses; progress then comes
    // from the dedup marks written below.
    const truncated = pipelineResult.finalState.scan?.truncated ?? false;
    const lastAlert = blockingAlerts[blockingAlerts.length - 1];
    const escapeTarget = truncated ? new Date(lastAlert.last_event_timestamp) : windowEnd;
    const clampedEscapeTarget =
      isValidDate(escapeTarget) && escapeTarget > eventWatermark ? escapeTarget : eventWatermark;

    logger.error({
      code: ALERTING_LOG_CODES.DISPATCHER_WATERMARK_STUCK,
      message: () =>
        `watermark stuck for ${STUCK_TICK_LIMIT} consecutive ticks ` +
        `(lag: ${lagMs}ms, blocking alerts: ${blockingAlerts.length}, ` +
        `truncated: ${truncated}). ` +
        `Force-recording as unmatched and advancing to ${clampedEscapeTarget.toISOString()}.`,
      error: new Error(`Watermark stuck at ${eventWatermark.toISOString()}`),
    });

    try {
      const { errors } = await this.storageService.bulkIndexDocs({
        index: ALERT_ACTIONS_DATA_STREAM,
        docs: blockingAlerts.map((alert) =>
          toAction({
            alert,
            actionType: 'unmatched',
            reason: 'watermark-stuck escape hatch; alert force-recorded as unmatched',
            spaceId: alert.space_id,
          })
        ),
      });
      if (errors.length === blockingAlerts.length) {
        throw new Error(`${errors[0].code}: ${errors[0].message}`);
      }
    } catch (writeErr) {
      const err = isError(writeErr) ? writeErr : new Error(String(writeErr));
      logger.error({
        error: err,
        code: ALERTING_LOG_CODES.DISPATCHER_ESCAPE_HATCH_WRITE_FAILED,
        message: () =>
          `escape hatch bulkIndexDocs failed; holding watermark so ` +
          `alerts will be retried. ${err.message}`,
      });
      // Reset stuckTicks and back off so the hatch does not re-fire every 5s
      // while ES is unavailable or rejecting bulk writes.
      return {
        startedAt,
        nextWatermark: eventWatermark,
        nextStuckTicks: 0,
        nextBackoffTicks: backoffTicks + 1,
        ...extendTransientStreak(streak, startedAt),
        pipelineResult,
      };
    }

    return {
      startedAt,
      nextWatermark: clampedEscapeTarget,
      nextStuckTicks: 0,
      nextBackoffTicks: 0,
      pipelineResult,
    };
  }
}
