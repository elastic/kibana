/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { Logger as CoreLogger, PluginSetup } from '@kbn/core-di';
import type { CPSServerSetup } from '@kbn/cps/server';
import type { KnowledgeIndicatorReader } from '@kbn/significant-events-plugin/server';
import { memoize } from 'lodash';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import { inject, injectable, optional } from 'inversify';
import type { ActivityRecord } from '../../../common/activity';
import { ActivityLog } from '../activity/activity_log';
import { getErrorMessage } from '../errors/get_error_message';
import { toSingleLine } from '../errors/to_single_line';
import { AvailabilityService } from '../availability/availability_service';
import { ManagedRuleReader } from '../rules/managed_rule_reader';
import { RuleEventsWriter } from '../rules/rule_events_writer';
import { DetectionSignalStore } from '../signals/signal_store';
import { wrapReading } from '../signals/wrap_reading';
import { DetectionStateClient } from '../state/detection_state_client';
import { StrategyCatalog } from '../strategies/strategy_catalog';
import type { GenerateResult } from '../strategies/types';
import { planWindows } from './plan_windows';
import type { PlannedWindow } from './plan_windows';
import { SpaceRunLock } from './space_run_lock';
import type { StrategyRunResult, TickResult } from '../../../common/tick';
import { createRunSummary } from '../runs/create_run_summary';
import { RunSummaryStore } from '../runs/run_summary_store';
import { DetectionEngineDataClient, KnowledgeIndicators, RunContext, Sources } from './tokens';

/**
 * Deadline for the generators of one tick, counted from taking the space's run lock, so a slow
 * read of the generator state or the sources leaves them less time. A generator still running
 * when it passes is aborted and reported with an error, and its generator state does not move.
 * JavaScript cannot kill a generator that ignores its signal: it runs on, but nothing it returns
 * is used. Only generators are cut off: the reads before them and the signal writes after them
 * are not, so a slow cluster can keep the tick, and the lock, past the workflow's five-minute
 * timeout. The minute between the two is the margin for them.
 */
export const RUN_BUDGET_MS = 4 * 60_000;

/** What stopping a strategy at a run-open check says, as opposed to a failure that happened to follow the end. */
/** How many signal write failures a warning names, so a bad batch doesn't flood the log. */
const MAX_LOGGED_FAILURES = 3;

const RUN_ENDED_MESSAGE = 'the run ended before the result could be stored';

function assertRunOpen(runSignal: AbortSignal): void {
  if (runSignal.aborted) {
    throw new Error(RUN_ENDED_MESSAGE);
  }
}

const toIso = (epochMs: number): string => new Date(epochMs).toISOString();

/** What a strategy's entry says when its tick threw: signals already stored are not a failed write. */
const describeFailure = ({
  step,
  span,
  storedSignals,
  error,
}: {
  step: 'generate' | 'write';
  span: string;
  storedSignals: number | undefined;
  error: string;
}): string => {
  if (storedSignals !== undefined) {
    return `Stored ${storedSignals} signal(s) of ${span}, but could not save where the window ended: ${error}. The window is read again next run.`;
  }
  const action = step === 'generate' ? 'cover' : 'store the result of';
  return `Could not ${action} ${span}: ${error}. The window is read again next run.`;
};

function createAbortError(signal: AbortSignal): Error {
  return new Error(String(signal.reason ?? 'aborted'));
}

/** Rejects when the signal aborts, so a generator that ignores its signal cannot hold the run. */
function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    const fail = () => reject(createAbortError(signal));
    if (signal.aborted) {
      fail();
      return;
    }
    signal.addEventListener('abort', fail, { once: true });
  });
}

function memoizeKnowledgeIndicators(knowledge: KnowledgeIndicatorReader): KnowledgeIndicatorReader {
  // Read once per tick and set of sources, at the first window that asks: every strategy asks for
  // the tick's enabled sources, so they share one read, and a tick with nothing due reads none.
  return {
    listQueries: memoize(
      (params) => knowledge.listQueries(params),
      ({ sourceIds }) => JSON.stringify(sourceIds)
    ),
    listFeatures: (params) => knowledge.listFeatures(params),
  };
}

/**
 * One tick of the detection engine in one space: takes the space's run lock, runs every due
 * strategy over its window, stores the signals, and moves each strategy's generator state. It knows no
 * identity: the clients and the tick's context are injected, so the `_tick` route decides who the
 * tick runs as.
 */
@injectable()
export class EngineRunner {
  constructor(
    @inject(RunContext) private readonly runContext: RunContext,
    @inject(AvailabilityService)
    private readonly availability: Pick<AvailabilityService, 'getUnavailableReason'>,
    @inject(StrategyCatalog) private readonly catalog: StrategyCatalog,
    @inject(DetectionStateClient) private readonly state: DetectionStateClient,
    @inject(SpaceRunLock) private readonly spaceRunLock: Pick<SpaceRunLock, 'run'>,
    @inject(DetectionSignalStore) private readonly signalStore: DetectionSignalStore,
    @inject(Sources) private readonly sources: Sources,
    @inject(DetectionEngineDataClient) private readonly dataClient: ElasticsearchClient,
    @inject(KnowledgeIndicators) knowledge: KnowledgeIndicatorReader,
    @inject(ManagedRuleReader) private readonly rules: ManagedRuleReader,
    @inject(RuleEventsWriter) private readonly ruleEvents: RuleEventsWriter,
    @inject(ActivityLog) private readonly activity: ActivityLog,
    @inject(RunSummaryStore) private readonly runSummaries: Pick<RunSummaryStore, 'write'>,
    @inject(CoreLogger) private readonly logger: Logger,
    @inject(PluginSetup<CPSServerSetup>('cps'))
    @optional()
    private readonly cps: CPSServerSetup | undefined
  ) {
    this.knowledge = memoizeKnowledgeIndicators(knowledge);
  }

  private readonly knowledge: KnowledgeIndicatorReader;

  /**
   * Runs one tick:
   * 1. Check the engine is available for this deployment.
   * 2. Take the space's run lock, or report that another run holds it.
   * 3. Plan a window for every strategy that is due.
   * 4. Run the due strategies in parallel within the run budget.
   * 5. Store each strategy's signals and move its generator state when nothing was lost.
   * 6. Triage and lifecycle (not built yet).
   * 7. Release the run lock.
   *
   * Strategies that are not due are left out of the result. A strategy that fails or runs out of
   * time is reported and keeps its generator state, so the next tick reads its window again; the others
   * are not affected.
   */
  public async run({
    now,
    skipBacklog = false,
    abortSignal,
  }: {
    now: number;
    skipBacklog?: boolean;
    abortSignal?: AbortSignal;
  }): Promise<TickResult> {
    const { runId, spaceId } = this.runContext;
    const startedAt = Date.now();
    let result: TickResult | undefined;
    let error: unknown;
    try {
      // 1. Availability: nothing is read or written while the engine is off for this deployment.
      // A check that throws says nothing about that, so its run is summarized as failed.
      const unavailableReason = await this.availability.getUnavailableReason();
      if (unavailableReason !== undefined) {
        result = {
          run_id: runId,
          status: 'unavailable',
          reason: unavailableReason,
          strategies: [],
        };
        return result;
      }

      // 2. One run per space at a time. The lock is released when the callback ends, however it ends.
      const outcome = await this.spaceRunLock.run({
        spaceId,
        callback: () => this.runLocked({ now, skipBacklog, abortSignal }),
      });
      result = outcome.ran ? outcome.result : { run_id: runId, status: 'busy', strategies: [] };
      return result;
    } catch (caught) {
      error = caught;
      throw caught;
    } finally {
      // After the lock is released or refused, so a busy run is summarized too. Never throws.
      if (result?.status !== 'unavailable') {
        await this.runSummaries.write(
          createRunSummary({
            runId,
            spaceId,
            startedAt,
            endedAt: Date.now(),
            result,
            error,
          })
        );
      }
    }
  }

  private async runLocked({
    now,
    skipBacklog,
    abortSignal,
  }: {
    now: number;
    skipBacklog: boolean;
    abortSignal?: AbortSignal;
  }): Promise<Extract<TickResult, { status: 'completed' }>> {
    const { runId, spaceId } = this.runContext;
    const budget = new AbortController();
    const budgetTimer = setTimeout(() => budget.abort('the run budget is spent'), RUN_BUDGET_MS);
    const abortRun = () => budget.abort(abortSignal?.reason ?? 'the run was aborted');
    abortSignal?.addEventListener('abort', abortRun, { once: true });
    if (abortSignal?.aborted) {
      abortRun();
    }

    try {
      // 3. What is due: the generator state per strategy, then a window per due strategy.
      const strategies = this.catalog.list();
      const processedUntil = await this.state.readGeneratorStates({
        spaceId,
        strategyIds: strategies.map(({ descriptor }) => descriptor.id),
      });
      const windows = planWindows({ strategies, processedUntil, now, skipBacklog });

      // 4 and 5. Every due strategy runs on its own; one failing does not stop the others.
      const sources = windows.length > 0 ? await this.sources.list({ enabledOnly: true }) : [];
      const results = await Promise.all(
        windows.map((window) =>
          this.runStrategy({ window, sources, runSignal: budget.signal, callerSignal: abortSignal })
        )
      );

      await this.triageAndLifecycle(results);

      return { run_id: runId, status: 'completed', strategies: results };
    } finally {
      clearTimeout(budgetTimer);
      abortSignal?.removeEventListener('abort', abortRun);
      // Ends the run for a generator that ignores its signal and comes back after the lock is free.
      budget.abort('the run ended');
    }
  }

  /**
   * Triage and lifecycle run here, after the signals are stored: nightshift-program#2080 and
   * #2084 fill this in. Called on every tick so the later phases need no change to the loop.
   * Persist each reading's outcome using its series and bucket so retries do not judge it again.
   */
  private async triageAndLifecycle(_results: StrategyRunResult[]): Promise<void> {}

  private async runStrategy({
    window,
    sources,
    runSignal,
    callerSignal,
  }: {
    window: PlannedWindow;
    sources: NightshiftSource[];
    runSignal: AbortSignal;
    /** The caller's own signal: the run budget also aborts `runSignal`, which is not a cancellation. */
    callerSignal?: AbortSignal;
  }): Promise<StrategyRunResult> {
    const { spaceId, runId, scheduledMinute } = this.runContext;
    const { strategy, from, to, skipped_minutes: skippedMinutes } = window;
    const strategyId = strategy.descriptor.id;
    const notes: string[] = [];
    const span = `${toIso(from)} to ${toIso(to)}`;
    // Which step a thrown error belongs to in the activity log.
    let step: 'generate' | 'write' = 'generate';
    // Set once the signals are in, so a failure after it is reported as a checkpoint failure.
    let storedSignals: number | undefined;
    const record = (entry: Omit<ActivityRecord, 'strategy'>) =>
      this.activity.record({ ...entry, strategy: strategyId });
    const result: StrategyRunResult = {
      id: strategyId,
      from,
      to,
      signals: 0,
      breached: 0,
      skipped_minutes: skippedMinutes,
      notes,
    };

    // Its own controller, so the strategy can be aborted without touching the others.
    const controller = new AbortController();
    const abortStrategy = () => controller.abort(runSignal.reason);
    runSignal.addEventListener('abort', abortStrategy, { once: true });
    if (runSignal.aborted) {
      abortStrategy();
    }

    if (skippedMinutes > 0) {
      record({
        step: 'generate',
        action: 'backlog_skipped',
        message: `Skipped ${skippedMinutes} minute(s) before ${toIso(
          from
        )}: the strategy was too far behind, or the tick skipped the backlog.`,
        count: skippedMinutes,
      });
    }

    try {
      // An aborted run starts no generator: one that ignores its signal and returns at once would
      // win the race below, and the cancelled run would store its signals.
      if (controller.signal.aborted) {
        throw createAbortError(controller.signal);
      }

      const generated: GenerateResult = await Promise.race([
        strategy.generator.generate({
          spaceId,
          sources,
          window: { from, to },
          esClient: this.dataClient,
          history: {
            // The read stops with the strategy, even when the generator passes no signal of its own.
            readHistory: ({ series, from: historyFrom, to: historyTo, abortSignal }) =>
              this.signalStore.readHistory({
                spaceId,
                strategy: strategyId,
                strategyVersion: strategy.descriptor.version,
                series,
                from: historyFrom,
                to: historyTo,
                abortSignal: abortSignal
                  ? AbortSignal.any([controller.signal, abortSignal])
                  : controller.signal,
              }),
          },
          knowledge: this.knowledge,
          rules: this.rules,
          ruleEvents: this.ruleEvents,
          cpsEnabled: this.cps?.getCpsEnabled() ?? false,
          abortSignal: controller.signal,
          logger: this.logger,
        }),
        rejectOnAbort(controller.signal),
      ]);
      notes.push(...generated.notes);
      if (generated.truncated) {
        // The same cap would cut the same window again, so the generator state still moves.
        notes.push(`${strategyId}: reading stopped at a cap, so the window is partly covered`);
      }
      record({
        step: 'generate',
        action: 'covered',
        message: `Covered ${span}: ${generated.readings.length} reading(s).`,
        window: { from, to },
        count: generated.readings.length,
        notes: [...notes],
      });
      step = 'write';
      const coveredNotes = notes.length;

      const signals = generated.readings.flatMap((reading) => {
        const wrapped = wrapReading({
          reading,
          strategyId,
          strategyVersion: strategy.descriptor.version,
          spaceId,
          scheduledMinute,
        });
        if (wrapped.dropped) {
          // Not an error, and the generator state still moves: the reading fails the signal
          // schema, so reading the window again would drop it again.
          notes.push(wrapped.note);
          return [];
        }
        return [wrapped.signal];
      });
      const dropped = generated.readings.length - signals.length;
      if (dropped > 0) {
        record({
          step: 'write',
          action: 'dropped',
          message: `Dropped ${dropped} reading(s) that do not fit the signal format.`,
          count: dropped,
          notes: notes.slice(coveredNotes),
        });
      }

      // A generator that ignores its abort signal can come back after the run ended, when the lock
      // is free and another node may be running this space. Nothing is stored or advanced from here.
      assertRunOpen(runSignal);

      const { written, failures } = await this.signalStore.write(signals);
      result.signals = written;

      if (failures.length > 0) {
        // Reading the window again would write the signals that did go in a second time, but a
        // lost signal cannot be recovered later.
        // The notes reach readers without Elasticsearch privileges, so the reasons go to the activity
        // log and, in case that best-effort write fails too, a bounded sample to the server log.
        notes.push(
          `${strategyId}: could not store ${failures.length} signal(s), the reasons are in the activity log`
        );
        this.logger.warn(
          `Could not store ${failures.length} signal(s) of ${strategyId} in space ${spaceId}, run ${runId}: ${failures
            .slice(0, MAX_LOGGED_FAILURES)
            .map(({ fingerprint, reason }) => toSingleLine(`${fingerprint}: ${reason}`))
            .join('; ')}`
        );
        result.error = `${failures.length} signal(s) could not be stored`;
        record({
          step: 'write',
          action: 'failed',
          message: `Stored ${written} signal(s) of ${span}, ${failures.length} could not be stored; the window is read again next run.`,
          count: failures.length,
          notes: failures.map(({ fingerprint, reason }) => `${fingerprint}: ${reason}`),
        });
        return result;
      }

      // The write returned, so these signals are stored even if the run ended in the meantime.
      storedSignals = written;
      result.breached = signals.filter(({ status }) => status === 'breached').length;
      assertRunOpen(runSignal);
      record({
        step: 'write',
        action: 'stored',
        message: `Stored ${written} signal(s) of ${span}.`,
        count: written,
      });
      await this.state.advanceGeneratorState({ spaceId, strategyId, processedUntil: to });
    } catch (error) {
      result.error = getErrorMessage(error);
      // Only the generator and the run-open checks stop for a cancellation: a signal or checkpoint
      // write that fails after the caller left failed on its own.
      if (callerSignal?.aborted && (step === 'generate' || result.error === RUN_ENDED_MESSAGE)) {
        result.aborted = true;
      }
      this.logger.warn(`Strategy ${strategyId} failed in space ${spaceId}: ${result.error}`);
      record({
        step,
        action: step === 'generate' && controller.signal.aborted ? 'aborted' : 'failed',
        message: describeFailure({ step, span, storedSignals, error: result.error }),
        window: { from, to },
      });
    } finally {
      runSignal.removeEventListener('abort', abortStrategy);
    }

    return result;
  }
}
