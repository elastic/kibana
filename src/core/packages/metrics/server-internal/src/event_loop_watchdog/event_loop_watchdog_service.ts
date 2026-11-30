/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  EMPTY,
  catchError,
  combineLatest,
  concatMap,
  delay,
  distinctUntilChanged,
  filter,
  firstValueFrom,
  map,
  merge,
  of,
  skipWhile,
  take,
  timer,
  Subject,
  type Observable,
  type Subscription,
} from 'rxjs';
import type { Logger } from '@kbn/logging';
import type { CoreContext } from '@kbn/core-base-server-internal';
import type { FeatureFlagsStart } from '@kbn/core-feature-flags-server';
import { ServiceStatusLevels, type ServiceStatus } from '@kbn/core-status-common';
import type { EventLoopBlock } from '@kbn/core-metrics-server';
import {
  OPS_CONFIG_PATH,
  type OpsConfigType,
  type OpsConfigEventLoopWatchdogProfiling,
} from '../ops_config';
import { EventLoopWatchdog } from './event_loop_watchdog';
import type { ReadExecutionContext } from './execution_context_reader';
import { resolveDiagnosticDir } from './resolve_diagnostic_dir';
import { resolveWorkerLogging, type LoggingConfigSubset } from './resolve_worker_logging';
import { RUNNING_FALLBACK_MS, RUNNING_GRACE_MS } from './constants';

/** Feature flag that turns the event loop watchdog on and off at runtime. */
export const EVENT_LOOP_WATCHDOG_FEATURE_FLAG = 'core.eventLoopWatchdog.enabled';
/** Per-role CPU profiling flags; profiling also requires the watchdog flag. */
export const EVENT_LOOP_WATCHDOG_PROFILING_FEATURE_FLAGS = {
  background_tasks: 'core.eventLoopWatchdog.profiling.backgroundTasks.enabled',
  ui: 'core.eventLoopWatchdog.profiling.ui.enabled',
} as const satisfies Record<'background_tasks' | 'ui', string>;
/**
 * Turns the sampling of execution contexts during blocks on and off at runtime; sampling also
 * requires the watchdog flag. Off by default.
 */
export const EVENT_LOOP_WATCHDOG_CONTEXT_SAMPLING_FEATURE_FLAG =
  'core.eventLoopWatchdog.executionContextSampling.enabled';
const LOGGER_CONTEXT = ['metrics', 'event_loop_watchdog'] as const;

export interface EventLoopWatchdogSetupDeps {
  /** Kibana's overall status: startup ends once it is first available. */
  status: { overall$: Observable<ServiceStatus> };
  /** Node role names, as main-thread log lines carry them in `service.node.roles`. */
  nodeRoles: readonly string[];
  /** Same value as main-thread log lines carry in `service.version`. */
  serviceVersion: string;
  /** Returns the execution context of the running code, which is sampled during a block. */
  readExecutionContext?: ReadExecutionContext;
}

export interface EventLoopWatchdogStartDeps {
  featureFlags: Pick<FeatureFlagsStart, 'getBooleanValue$'>;
}

/**
 * Detects main-thread event loop blocks from a worker thread while the feature flag is on.
 * @internal
 */
export class EventLoopWatchdogService {
  private readonly logger: Logger;
  private watchdog?: EventLoopWatchdog;
  private enabledFallback = false;
  private nodeRoles: readonly string[] = [];
  private subscription?: Subscription;
  private overall$?: Observable<ServiceStatus>;
  private readonly blocks$ = new Subject<EventLoopBlock>();

  constructor(private readonly coreContext: CoreContext) {
    this.logger = coreContext.logger.get(...LOGGER_CONTEXT);
  }

  /** Emits each block the watchdog detects, once it has ended. Usable before `setup()`. */
  public getBlocks$(): Observable<EventLoopBlock> {
    return this.blocks$.asObservable();
  }

  public async setup({
    status,
    nodeRoles,
    serviceVersion,
    readExecutionContext,
  }: EventLoopWatchdogSetupDeps) {
    this.overall$ = status.overall$;
    this.nodeRoles = nodeRoles;
    const { configService } = this.coreContext;
    const [{ eventLoopWatchdog: config }, loggingConfig] = await Promise.all([
      firstValueFrom(configService.atPath<OpsConfigType>(OPS_CONFIG_PATH)),
      firstValueFrom(configService.atPath<LoggingConfigSubset>('logging')),
    ]);
    const runningThresholdMs = config.blockThreshold.asMilliseconds();
    const { profiling, startup } = config;
    const perPhaseMs = (key: keyof OpsConfigEventLoopWatchdogProfiling) => ({
      starting: (startup.profiling[key] ?? profiling[key]).asMilliseconds(),
      running: profiling[key].asMilliseconds(),
    });
    this.enabledFallback = config.enabled;
    this.watchdog = new EventLoopWatchdog({
      logger: this.logger,
      thresholdsMs: {
        starting: config.startup.blockThreshold?.asMilliseconds() ?? runningThresholdMs,
        running: runningThresholdMs,
      },
      statsIntervalMs: config.statsInterval.asMilliseconds(),
      logging: resolveWorkerLogging(loggingConfig, LOGGER_CONTEXT.join('.'), {
        nodeRoles,
        version: serviceVersion,
      }),
      profiling: {
        startAfterMs: perPhaseMs('startAfter'),
        maxDurationMs: perPhaseMs('maxDuration'),
        cooldownMs: perPhaseMs('cooldown'),
        diagnosticDir: profiling.dir ?? resolveDiagnosticDir(),
      },
      readExecutionContext,
      onBlock: (block) => this.blocks$.next(block),
    });
  }

  public start({ featureFlags }: EventLoopWatchdogStartDeps): void {
    const { watchdog } = this;
    if (!watchdog) {
      throw new Error('EventLoopWatchdogService#setup() must be called before #start()');
    }
    // Flag values arrive asynchronously and in any order. The worker uses the current profiling
    // and sampling state at launch; later changes take effect without restarting it.
    const profiling = this.followProfilingFlags(featureFlags, watchdog);
    const contextSampling = this.followContextSamplingFlag(featureFlags, watchdog);
    // `enabled` is the flag's fallback: it applies where no provider or override sets the flag.
    this.subscription = featureFlags
      .getBooleanValue$(EVENT_LOOP_WATCHDOG_FEATURE_FLAG, this.enabledFallback)
      .pipe(
        distinctUntilChanged(),
        // One toggle at a time: the watchdog can't start while it's still stopping.
        concatMap(async (enabled) => {
          try {
            if (enabled) {
              watchdog.start();
            } else {
              await watchdog.stop();
            }
          } catch (error) {
            this.logFailure('warn', 'Failed to toggle the event loop watchdog', error);
          }
        })
      )
      .subscribe({
        // Without a handler the error would be thrown on the main thread. A watchdog the flag
        // can no longer turn off is turned off.
        error: (error) => {
          this.logFailure(
            'error',
            'Stopping the event loop watchdog: its feature flag failed',
            error
          );
          void watchdog.stop();
        },
      });

    this.subscription.add(profiling);
    this.subscription.add(contextSampling);

    // Startup ends once Kibana is first available plus a grace period, or after a while regardless.
    const available$ = (this.overall$ ?? EMPTY).pipe(
      filter(({ level }) => level === ServiceStatusLevels.available),
      take(1),
      delay(RUNNING_GRACE_MS),
      // Caught here, so a status error can't cancel the fallback timer below.
      catchError((error) => {
        this.logFailure('error', "Event loop watchdog can't follow Kibana's status", error);
        return EMPTY;
      })
    );
    const running$ = merge(available$, timer(RUNNING_FALLBACK_MS)).pipe(take(1));
    this.subscription.add(running$.subscribe(() => watchdog.markRunning()));
  }

  public async stop(): Promise<void> {
    this.subscription?.unsubscribe();
    this.subscription = undefined;
    await this.watchdog?.stop();
  }

  /**
   * Role-specific profiling flags default to off. Changing a flag updates profiling without
   * restarting the watchdog worker.
   */
  private followProfilingFlags(
    featureFlags: EventLoopWatchdogStartDeps['featureFlags'],
    watchdog: EventLoopWatchdog
  ): Subscription {
    const flags$ = Object.entries(EVENT_LOOP_WATCHDOG_PROFILING_FEATURE_FLAGS)
      .filter(([role]) => this.nodeRoles.includes(role))
      .map(([, flag]) =>
        featureFlags.getBooleanValue$(flag, false).pipe(
          // A failed flag counts as off; the node's other profiling flag keeps applying.
          catchError((error) => {
            this.logFailure('error', `Profiling flag ${flag} failed, treating it as off`, error);
            return of(false);
          })
        )
      );
    return combineLatest(flags$)
      .pipe(
        map((values) => values.some(Boolean)),
        distinctUntilChanged(),
        // Profiling starts off, so there's nothing to apply until a flag is first on.
        skipWhile((enabled) => !enabled)
      )
      .subscribe((enabled) => watchdog.setProfiling(enabled));
  }

  /**
   * The sampling flag defaults to off. Changing it updates sampling without restarting the
   * watchdog worker.
   */
  private followContextSamplingFlag(
    featureFlags: EventLoopWatchdogStartDeps['featureFlags'],
    watchdog: EventLoopWatchdog
  ): Subscription {
    const flag = EVENT_LOOP_WATCHDOG_CONTEXT_SAMPLING_FEATURE_FLAG;
    return (
      featureFlags
        // DO NOT MERGE: on by default for the QA test build, where the flag isn't defined yet.
        .getBooleanValue$(flag, true)
        .pipe(
          // A failed flag counts as off.
          catchError((error) => {
            this.logFailure('error', `Sampling flag ${flag} failed, treating it as off`, error);
            return of(false);
          }),
          distinctUntilChanged(),
          // Sampling starts off, so there's nothing to apply until the flag is first on.
          skipWhile((enabled) => !enabled)
        )
        .subscribe((enabled) => watchdog.setContextSampling(enabled))
    );
  }

  private logFailure(level: 'warn' | 'error', message: string, error: Error): void {
    this.logger[level](`${message}: ${error.message}`);
    if (error.stack) {
      this.logger.debug(`${message}: ${error.stack}`);
    }
  }
}
