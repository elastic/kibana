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
import type { StrategyRunResult, TickResult, TickTriageResult } from '../../../common/tick';
import { createRunSummary } from '../runs/create_run_summary';
import { RunSummaryStore } from '../runs/run_summary_store';
import { ScheduledTriage } from '../triage/scheduled_triage';
import { DetectionEngineDataClient, KnowledgeIndicators, RunContext, Sources } from './tokens';

/**
 * Deadline for generation and triage, counted from taking the space's run lock, so a slow
 * read of the generator state or the sources leaves them less time. A generator still running
 * when it passes is aborted and reported with an error, and its generator state does not move.
 * JavaScript cannot kill a generator that ignores its signal: it runs on, but nothing it returns
 * is used. Triage stops before accepting more queue work. In-flight writes are awaited so a
 * slow cluster can keep the tick and its lock past the workflow's five-minute timeout.
 */
export const RUN_BUDGET_MS = 4 * 60_000;

/** What stopping a strategy at a run-open check says, as opposed to a failure that happened to follow the end. */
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
    return `Queued ${storedSignals} signal(s) of ${span}, but could not save where the window ended: ${error}. The window is read again next run.`;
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
    @inject(ScheduledTriage) private readonly triage: Pick<ScheduledTriage, 'enqueue' | 'run'>,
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
   * 5. Queue each strategy's signals and move its generator state when nothing was lost.
   * 6. Triage and publish queue readings in order.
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
    const judge = { calls: 0, template_fallbacks: 0 };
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
        callback: () => this.runLocked({ now, skipBacklog, abortSignal, judge }),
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
            judge,
          })
        );
      }
    }
  }

  /**
   * The driver of a run that holds the space's lock: calls the phases in order and nothing else.
   * Each phase takes plain inputs (the run's budget signal, ids, counts) and returns plain
   * results, shares no state with the others, and can be called on its own. That keeps the
   * sequence easy to move into steps of a workflow, should the decision be made.
   */
  private async runLocked({
    now,
    skipBacklog,
    abortSignal,
    judge,
  }: {
    now: number;
    skipBacklog: boolean;
    abortSignal?: AbortSignal;
    judge: { calls: number; template_fallbacks: number };
  }): Promise<Extract<TickResult, { status: 'completed' }>> {
    const budget = this.openBudget(abortSignal);
    try {
      const generated = await this.generateAndEnqueue({
        now,
        skipBacklog,
        budget: budget.signal,
        callerSignal: abortSignal,
      });
      if (budget.signal.aborted) {
        return {
          run_id: this.runContext.runId,
          status: 'completed',
          strategies: generated.results,
          triage: {
            outcomes: {},
            events: { opened: 0, changed: 0, closed: 0 },
            judge,
            published_signals: 0,
            waiting: 0,
            stopped: budget.stopReason(),
          },
        };
      }
      const triaged = await this.triage.run({
        now,
        abortSignal: budget.signal,
        coveredWindows: generated.coveredWindows,
        judge,
      });
      return await this.finalizeRun({
        generated,
        triaged,
        budget: budget.signal,
        stopReason: budget.stopReason,
      });
    } finally {
      budget.close();
    }
  }

  /**
   * The run's budget: aborts at the deadline, when the caller cancels, and when the run ends, so a
   * generator that ignores its signal and comes back after the lock is free is stopped too.
   */
  private openBudget(abortSignal?: AbortSignal): {
    signal: AbortSignal;
    stopReason: () => TickTriageResult['stopped'];
    close: () => void;
  } {
    const budget = new AbortController();
    const timer = setTimeout(() => budget.abort('the run budget is spent'), RUN_BUDGET_MS);
    const abortRun = () => budget.abort(abortSignal?.reason ?? 'the run was aborted');
    abortSignal?.addEventListener('abort', abortRun, { once: true });
    if (abortSignal?.aborted) {
      abortRun();
    }
    return {
      signal: budget.signal,
      stopReason: () => {
        if (!budget.signal.aborted) {
          return undefined;
        }
        return abortSignal?.aborted ? 'cancelled' : 'deadline';
      },
      close: () => {
        clearTimeout(timer);
        abortSignal?.removeEventListener('abort', abortRun);
        budget.abort('the run ended');
      },
    };
  }

  /**
   * Phase 1. Plans a window for every due strategy, runs them in parallel and queues their signals
   * for triage. Every due strategy runs on its own; one failing does not stop the others.
   */
  private async generateAndEnqueue({
    now,
    skipBacklog,
    budget,
    callerSignal,
  }: {
    now: number;
    skipBacklog: boolean;
    budget: AbortSignal;
    callerSignal?: AbortSignal;
  }): Promise<{
    strategyIds: string[];
    results: StrategyRunResult[];
    coveredWindows: Map<string, { from: number; to: number }>;
  }> {
    const { spaceId } = this.runContext;
    const strategies = this.catalog.list();
    const strategyIds = strategies.map(({ descriptor }) => descriptor.id);
    const processedUntil = await this.state.readEnqueueCheckpoints({ spaceId, strategyIds });
    const windows = planWindows({ strategies, processedUntil, now, skipBacklog });

    const sources = windows.length > 0 ? await this.sources.list({ enabledOnly: true }) : [];
    const generated = await Promise.all(
      windows.map((window) =>
        this.runStrategy({ window, sources, runSignal: budget, callerSignal })
      )
    );

    return {
      strategyIds,
      results: generated.map(({ result }) => result),
      coveredWindows: new Map(
        generated.flatMap(({ result, covered }) => (covered ? [[result.id, covered] as const] : []))
      ),
    };
  }

  /**
   * Last phase. Moves each strategy's generator state up to what was queued when triage left
   * nothing waiting, and folds what triage published into the strategies' counts and the result.
   */
  private async finalizeRun({
    generated: { strategyIds, results },
    triaged: { publishedSignals, waiting, ...triage },
    budget,
    stopReason,
  }: {
    generated: Awaited<ReturnType<EngineRunner['generateAndEnqueue']>>;
    triaged: Awaited<ReturnType<ScheduledTriage['run']>>;
    budget: AbortSignal;
    stopReason: () => TickTriageResult['stopped'];
  }): Promise<Extract<TickResult, { status: 'completed' }>> {
    const { runId, spaceId } = this.runContext;
    if (!budget.aborted && waiting === 0) {
      const enqueued = await this.state.readEnqueueCheckpoints({ spaceId, strategyIds });
      for (const [strategyId, enqueuedUntil] of enqueued) {
        if (budget.aborted) {
          break;
        }
        await this.state.advanceGeneratorState({
          spaceId,
          strategyId,
          processedUntil: enqueuedUntil,
        });
      }
    }

    const byStrategy = new Map(results.map((result) => [result.id, result]));
    let firstPublished: string | undefined;
    let lastPublished: string | undefined;
    for (const { strategy, bucketStart, breached, scheduledAt } of publishedSignals) {
      if (scheduledAt && (!firstPublished || scheduledAt < firstPublished)) {
        firstPublished = scheduledAt;
      }
      if (scheduledAt && (!lastPublished || scheduledAt > lastPublished)) {
        lastPublished = scheduledAt;
      }
      const result = byStrategy.get(strategy);
      if (result && result.from <= bucketStart && bucketStart < result.to) {
        result.signals++;
        if (breached) {
          result.breached++;
        }
      }
    }

    const stopped = stopReason();
    return {
      run_id: runId,
      status: 'completed',
      strategies: results,
      triage: {
        ...triage,
        published_signals: publishedSignals.length,
        waiting,
        ...(firstPublished &&
          lastPublished && {
            published_range: { from: firstPublished, to: lastPublished },
          }),
        ...(stopped && { stopped }),
      },
    };
  }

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
  }): Promise<{ result: StrategyRunResult; covered?: { from: number; to: number } }> {
    const { spaceId, scheduledMinute } = this.runContext;
    const { strategy, from, to, skipped_minutes: skippedMinutes } = window;
    const strategyId = strategy.descriptor.id;
    const notes: string[] = [];
    const span = `${toIso(from)} to ${toIso(to)}`;
    // Which step a thrown error belongs to in the activity log.
    let step: 'generate' | 'write' = 'generate';
    // Set once the signals are in, so a failure after it is reported as a checkpoint failure.
    let storedSignals: number | undefined;
    let covered: { from: number; to: number } | undefined;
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
        action: generated.truncated ? 'truncated' : 'covered',
        message: `${generated.truncated ? 'Partly covered' : 'Covered'} ${span}: ${generated.readings.length} reading(s).`,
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

      await this.triage.enqueue(signals);
      storedSignals = signals.length;
      assertRunOpen(runSignal);
      if (!generated.truncated) {
        covered = { from, to };
      }
      record({
        step: 'write',
        action: 'queued',
        message: `Queued ${storedSignals} signal(s) of ${span} for triage.`,
        count: storedSignals,
      });
      await this.state.advanceEnqueueCheckpoint({ spaceId, strategyId, processedUntil: to });
    } catch (error) {
      const message = getErrorMessage(error);
      const enqueueFailed =
        step === 'write' && storedSignals === undefined && message !== RUN_ENDED_MESSAGE;
      result.error = enqueueFailed ? 'could not queue all signals' : message;
      // Only the generator and the run-open checks stop for a cancellation: a signal or checkpoint
      // write that fails after the caller left failed on its own.
      if (callerSignal?.aborted && (step === 'generate' || result.error === RUN_ENDED_MESSAGE)) {
        result.aborted = true;
      }
      this.logger.warn(
        `Strategy ${strategyId} failed in space ${spaceId}, run ${this.runContext.runId}: ${message}`
      );
      record({
        step,
        action: step === 'generate' && controller.signal.aborted ? 'aborted' : 'failed',
        message: describeFailure({ step, span, storedSignals, error: result.error }),
        window: { from, to },
      });
    } finally {
      runSignal.removeEventListener('abort', abortStrategy);
    }

    return { result, covered };
  }
}
