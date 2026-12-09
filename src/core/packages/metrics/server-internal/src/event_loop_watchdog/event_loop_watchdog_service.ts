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
  concat,
  concatMap,
  delay,
  distinctUntilChanged,
  filter,
  firstValueFrom,
  map,
  merge,
  of,
  retry,
  skipWhile,
  startWith,
  Subscription,
  take,
  throwError,
  timer,
  type Observable,
} from 'rxjs';
import type { Logger } from '@kbn/logging';
import type { CoreContext } from '@kbn/core-base-server-internal';
import type { FeatureFlagsStart } from '@kbn/core-feature-flags-server';
import { ServiceStatusLevels, type ServiceStatus } from '@kbn/core-status-common';
import {
  OPS_CONFIG_PATH,
  type OpsConfigType,
  type OpsConfigEventLoopWatchdogProfiling,
} from '../ops_config';
import { EventLoopWatchdog } from './event_loop_watchdog';
import type { ReadExecutionContext } from './execution_context_reader';
import { resolveDiagnosticDir } from './resolve_diagnostic_dir';
import { resolveWorkerLogging, type LoggingConfigSubset } from './resolve_worker_logging';
import { FLAG_RETRY_MS, RUNNING_FALLBACK_MS, RUNNING_GRACE_MS } from './constants';
import {
  START_AFTER_UNSET,
  resolveStartAfter,
  type ResolvedStartAfter,
} from './resolve_start_after';
import type { Phase } from './types';

/** Feature flag that turns the event loop watchdog on and off at runtime. */
export const EVENT_LOOP_WATCHDOG_FEATURE_FLAG = 'core.eventLoopWatchdog.enabled';
/** Per-role CPU profiling flags; profiling also requires the watchdog flag. */
export const EVENT_LOOP_WATCHDOG_PROFILING_FEATURE_FLAGS = {
  background_tasks: 'core.eventLoopWatchdog.profiling.backgroundTasks.enabled',
  ui: 'core.eventLoopWatchdog.profiling.ui.enabled',
} as const satisfies Record<'background_tasks' | 'ui', string>;
/**
 * Per-phase `startAfter` flags, in milliseconds. `-1` (also the fallback) means no value: the
 * `ops.eventLoopWatchdog.profiling.startAfter` config value applies.
 */
export const EVENT_LOOP_WATCHDOG_START_AFTER_FEATURE_FLAGS = {
  starting: 'core.eventLoopWatchdog.profiling.starting.startAfterMs',
  running: 'core.eventLoopWatchdog.profiling.running.startAfterMs',
} as const satisfies Record<Phase, string>;
/**
 * Turns the sampling of execution contexts during blocks on and off at runtime, on nodes that only
 * run background tasks; sampling also requires the watchdog flag. Off by default.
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
  featureFlags: Pick<FeatureFlagsStart, 'getBooleanValue$' | 'getNumberValue$'>;
}

/**
 * Detects main-thread event loop blocks from a worker thread while the feature flag is on.
 * @internal
 */
export class EventLoopWatchdogService {
  private readonly logger: Logger;
  private watchdog?: EventLoopWatchdog;
  private enabledFallback = false;
  private configStartAfterMs = 0;
  private nodeRoles: readonly string[] = [];
  private subscription?: Subscription;
  private overall$?: Observable<ServiceStatus>;

  constructor(private readonly coreContext: CoreContext) {
    this.logger = coreContext.logger.get(...LOGGER_CONTEXT);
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
    const perPhaseMs = (key: Exclude<keyof OpsConfigEventLoopWatchdogProfiling, 'startAfter'>) => ({
      starting: (startup.profiling[key] ?? profiling[key]).asMilliseconds(),
      running: profiling[key].asMilliseconds(),
    });
    this.enabledFallback = config.enabled;
    this.configStartAfterMs = profiling.startAfter.asMilliseconds();
    this.watchdog = new EventLoopWatchdog({
      logger: this.logger,
      thresholdsMs: {
        starting: config.startup.blockThreshold?.asMilliseconds() ?? runningThresholdMs,
        running: runningThresholdMs,
      },
      logging: resolveWorkerLogging(loggingConfig, LOGGER_CONTEXT.join('.'), {
        nodeRoles,
        version: serviceVersion,
      }),
      profiling: {
        startAfterMs: { starting: this.configStartAfterMs, running: this.configStartAfterMs },
        maxDurationMs: perPhaseMs('maxDuration'),
        cooldownMs: perPhaseMs('cooldown'),
        diagnosticDir: profiling.dir ?? resolveDiagnosticDir(),
      },
      readExecutionContext,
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
    const startAfter = this.followStartAfterFlags(featureFlags, watchdog);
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
    this.subscription.add(startAfter);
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
        // A failed flag counts as off; the node's other profiling flag keeps applying.
        this.retryFailedFlag(
          featureFlags.getBooleanValue$(flag, false),
          false,
          `Profiling flag ${flag} failed, treating it as off`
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
   * Each phase's `startAfter` comes from its flag, else from the config. A phase uses the config
   * value, which is what the worker starts with, until its own flag has a value. Changing a flag
   * updates the worker without restarting it. Only nodes with a profiling role read the flags.
   */
  private followStartAfterFlags(
    featureFlags: EventLoopWatchdogStartDeps['featureFlags'],
    watchdog: EventLoopWatchdog
  ): Subscription {
    const canProfile = Object.keys(EVENT_LOOP_WATCHDOG_PROFILING_FEATURE_FLAGS).some((role) =>
      this.nodeRoles.includes(role)
    );
    if (!canProfile) {
      return Subscription.EMPTY;
    }
    const phase$ = (phase: Phase): Observable<ResolvedStartAfter> => {
      const flag = EVENT_LOOP_WATCHDOG_START_AFTER_FEATURE_FLAGS[phase];
      return this.retryFailedFlag(
        featureFlags.getNumberValue$(flag, START_AFTER_UNSET),
        START_AFTER_UNSET,
        `startAfter flag ${flag} failed, using the config value`
      ).pipe(
        // A flag without an override waits for the provider; the other phase doesn't wait for it.
        startWith(START_AFTER_UNSET),
        // Flags are evaluated again on unrelated changes; warn once per value.
        distinctUntilChanged(),
        map((value) => {
          const resolved = resolveStartAfter(value, this.configStartAfterMs);
          if ('invalidFlagValue' in resolved) {
            this.logger.warn(
              `Ignoring invalid value ${resolved.invalidFlagValue} of feature flag ${flag}, using the config value ${resolved.ms}ms`
            );
          }
          return resolved;
        })
      );
    };
    const sameValues = (a: ResolvedStartAfter, b: ResolvedStartAfter) =>
      a.ms === b.ms && a.source === b.source;
    return combineLatest({ starting: phase$('starting'), running: phase$('running') })
      .pipe(
        distinctUntilChanged(
          (prev, next) =>
            sameValues(prev.starting, next.starting) && sameValues(prev.running, next.running)
        ),
        // The worker starts with the config values, so there's nothing to apply until a flag is set.
        skipWhile(
          ({ starting, running }) => starting.source === 'config' && running.source === 'config'
        )
      )
      .subscribe(({ starting, running }) => {
        watchdog.setStartAfter({ starting: starting.ms, running: running.ms });
        this.logger.info(
          `Event loop watchdog profiling startAfter: starting ${starting.ms}ms (${starting.source}), running ${running.ms}ms (${running.source})`
        );
      });
  }

  /**
   * A failed flag stream has ended, so later values would never arrive. Emits `fallback`, then
   * follows the flag again after a delay, which evaluates it again straight away. `retry` drops
   * the failed subscription first, so repeated failures don't pile up.
   */
  private retryFailedFlag<T>(flag$: Observable<T>, fallback: T, message: string): Observable<T> {
    return flag$.pipe(
      catchError((error) => {
        this.logFailure('error', message, error);
        return concat(
          of(fallback),
          throwError(() => error)
        );
      }),
      retry({ delay: FLAG_RETRY_MS })
    );
  }

  /**
   * The sampling flag defaults to off. Changing it updates sampling without restarting the
   * watchdog worker. The flag is only followed on a node that runs background tasks and doesn't
   * serve the UI: the execution context of a UI request can be set by the client, and is kept out
   * of the watchdog's log lines.
   */
  private followContextSamplingFlag(
    featureFlags: EventLoopWatchdogStartDeps['featureFlags'],
    watchdog: EventLoopWatchdog
  ): Subscription {
    if (!this.nodeRoles.includes('background_tasks') || this.nodeRoles.includes('ui')) {
      return Subscription.EMPTY;
    }
    const flag = EVENT_LOOP_WATCHDOG_CONTEXT_SAMPLING_FEATURE_FLAG;
    // A failed flag counts as off.
    return this.retryFailedFlag(
      featureFlags.getBooleanValue$(flag, false),
      false,
      `Sampling flag ${flag} failed, treating it as off`
    )
      .pipe(
        distinctUntilChanged(),
        // Sampling starts off, so there's nothing to apply until the flag is first on.
        skipWhile((enabled) => !enabled)
      )
      .subscribe((enabled) => watchdog.setContextSampling(enabled));
  }

  private logFailure(level: 'warn' | 'error', message: string, error: Error): void {
    this.logger[level](`${message}: ${error.message}`);
    if (error.stack) {
      this.logger.debug(`${message}: ${error.stack}`);
    }
  }
}
