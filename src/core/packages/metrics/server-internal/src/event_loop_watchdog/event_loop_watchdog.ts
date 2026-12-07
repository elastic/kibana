/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'node:fs/promises';
import type { ManagedWorker, WorkerLoggingConfig } from '@kbn/core-threads-server-internal';
import { createManagedWorker } from '@kbn/core-threads-server-internal';
import type { Logger } from '@kbn/logging';
import { LogLevel } from '@kbn/logging';
import {
  installExecutionContextReader,
  uninstallExecutionContextReader,
  type ReadExecutionContext,
} from './execution_context_reader';
import type { Phase, WatchdogProfilingData, WatchdogWorkerData } from './types';
import {
  HEARTBEAT_INTERVAL_MS,
  SLOT_COUNT,
  START_AFTER_SLOTS,
  Slot,
  WATCHDOG_WORKER_NAME,
  monotonicUs,
} from './constants';

// The worker needs enough memory to hold at least a large profile and its JSON string during a write
const WORKER_MAX_OLD_GENERATION_SIZE_MB = 64;
const WORKER_MAX_YOUNG_GENERATION_SIZE_MB = 16;

export interface EventLoopWatchdogParams {
  logger: Logger;
  thresholdsMs: Readonly<Record<Phase, number>>;
  logging: WorkerLoggingConfig;
  profiling: WatchdogProfilingData;
  /**
   * Returns the execution context of the running code. The worker samples it during a block while
   * sampling is on (`setContextSampling`); otherwise blocks are reported without their context.
   */
  readExecutionContext?: ReadExecutionContext;
  /** Overrides the worker entry, for tests. */
  workerEntry?: string;
}

/** Main-thread side: stamps the heartbeat the worker watches. Detection runs in the worker. */
export class EventLoopWatchdog {
  private worker?: ManagedWorker;
  private heartbeatTimer?: NodeJS.Timeout;
  private stopping?: Promise<void>;
  private shared?: BigInt64Array;
  private runningSinceUs = 0;
  private profilingEnabled = false;
  private profilingLoggedOn = false;
  private startAfterMs: Readonly<Record<Phase, number>>;
  private contextSamplingEnabled = false;
  private contextSamplingOn = false;

  constructor(private readonly params: EventLoopWatchdogParams) {
    this.startAfterMs = params.profiling.startAfterMs;
  }

  public start(): void {
    if (this.worker) {
      return;
    }
    if (this.stopping) {
      throw new Error('Cannot start the event loop watchdog while it is stopping');
    }
    const { logger, thresholdsMs, logging, profiling, workerEntry } = this.params;
    // Resolve first: if it throws, no heartbeat timer is left behind.
    const entry = workerEntry ?? require.resolve('./worker');
    const shared = new BigInt64Array(
      new SharedArrayBuffer(SLOT_COUNT * BigInt64Array.BYTES_PER_ELEMENT)
    );
    // Stamp before the worker starts, so its first poll doesn't see a stale heartbeat.
    Atomics.store(shared, Slot.heartbeat, BigInt(monotonicUs()));
    Atomics.store(shared, Slot.runningSince, BigInt(this.runningSinceUs));
    this.shared = shared;
    this.writeProfilingSlot();
    this.writeStartAfterSlots();
    this.applyContextSampling();
    this.heartbeatTimer = setInterval(
      () => Atomics.store(shared, Slot.heartbeat, BigInt(monotonicUs())),
      HEARTBEAT_INTERVAL_MS
    );
    this.heartbeatTimer.unref();

    const workerData: WatchdogWorkerData = {
      shared: shared.buffer as SharedArrayBuffer,
      thresholdsMs,
      logging,
      profiling,
    };
    this.worker = createManagedWorker<WatchdogWorkerData>({
      name: WATCHDOG_WORKER_NAME,
      entry,
      workerData,
      resourceLimits: {
        maxOldGenerationSizeMb: WORKER_MAX_OLD_GENERATION_SIZE_MB,
        maxYoungGenerationSizeMb: WORKER_MAX_YOUNG_GENERATION_SIZE_MB,
      },
      logger,
      unref: true,
      // Never stays off while the flag is on: restarts back off to ManagedWorker's 1 minute cap.
      restart: { maxAttempts: Infinity },
      // Can't fire with unlimited restarts; keeps the heartbeat from outliving a future limit.
      onExhausted: () => this.clearHeartbeat(),
    });
    this.worker.start();
    logger.info('Event loop watchdog started');
    this.logProfiling();
    this.warnIfSilent();
  }

  /** A watchdog whose log lines are off looks the same as a Kibana without blocks. */
  private warnIfSilent(): void {
    const { logger, logging } = this.params;
    const level = LogLevel.fromId(logging.level);
    if (!logging.format) {
      logger.warn(
        `Event loop watchdog log lines are off: no console appender is configured for logger [${logging.context}]`
      );
    } else if (!level.supports(LogLevel.Warn)) {
      // Logged at error: this logger's level hides warn.
      logger.error(
        `Event loop watchdog log lines are off: logger [${logging.context}] has level [${logging.level}], and block warnings are written at [warn]`
      );
    }
  }

  /** Warns each time profiling turns on if the logger level hides profile lines without a file. */
  private warnIfProfileLinesHidden(): void {
    const { logger, logging } = this.params;
    const level = LogLevel.fromId(logging.level);
    if (logging.format && level.supports(LogLevel.Warn) && !level.supports(LogLevel.Info)) {
      logger.warn(
        `Event loop watchdog profile log lines without a file are off: logger [${logging.context}] has level [${logging.level}], and they are written at [info]`
      );
    }
  }

  /**
   * Marks the end of startup. Stores the time of the call rather than a precomputed time: this
   * runs on the main thread, so it can't run during a block, and a block can't switch phase.
   */
  public markRunning(): void {
    if (this.runningSinceUs) {
      return;
    }
    this.runningSinceUs = monotonicUs();
    if (this.shared) {
      Atomics.store(this.shared, Slot.runningSince, BigInt(this.runningSinceUs));
      // Also stamp the heartbeat, so a block that starts right after this is measured from a
      // heartbeat that's already running, not one up to an interval older.
      Atomics.store(this.shared, Slot.heartbeat, BigInt(this.runningSinceUs));
    }
  }

  /**
   * Updates the profiling flag for the running worker. The setting is retained when the worker
   * stops and applied if it starts again.
   */
  public setProfiling(enabled: boolean): void {
    this.profilingEnabled = enabled;
    this.writeProfilingSlot();
    this.logProfiling();
  }

  private writeProfilingSlot(): void {
    if (this.shared) {
      Atomics.store(this.shared, Slot.profiling, this.profilingEnabled ? 1n : 0n);
    }
  }

  /**
   * Updates each phase's `startAfter` for the running worker. Like the profiling flag, the values
   * are retained when the worker stops and applied if it starts again.
   */
  public setStartAfter(startAfterMs: Readonly<Record<Phase, number>>): void {
    this.startAfterMs = startAfterMs;
    this.writeStartAfterSlots();
  }

  private writeStartAfterSlots(): void {
    const { shared } = this;
    if (shared) {
      Atomics.store(shared, START_AFTER_SLOTS.starting, BigInt(this.startAfterMs.starting));
      Atomics.store(shared, START_AFTER_SLOTS.running, BigInt(this.startAfterMs.running));
    }
  }

  /** Logs whether a running worker can profile, not what the flags ask for. */
  private logProfiling(): void {
    const on = this.shared !== undefined && this.profilingEnabled;
    if (on !== this.profilingLoggedOn) {
      this.profilingLoggedOn = on;
      const { diagnosticDir } = this.params.profiling;
      // The full directory: capture lines only give the file name.
      const dir = on && diagnosticDir ? `. Profile directory: ${diagnosticDir}` : '';
      this.params.logger.info(
        `Event loop watchdog profiling ${on ? 'on' : 'off'} for this node${dir}`
      );
      if (on) {
        this.warnIfProfileLinesHidden();
        void this.checkProfileDir();
      }
    }
  }

  /** Warns each time profiling turns on if profile files can't be written. */
  private async checkProfileDir(): Promise<void> {
    const { logger, profiling } = this.params;
    const dir = profiling.diagnosticDir;
    if (dir === undefined) {
      logger.warn(
        "Event loop watchdog profiling is on, but no profile directory is set. Set ops.eventLoopWatchdog.profiling.dir or Node's --diagnostic-dir to write profile files."
      );
      return;
    }
    try {
      await Fs.access(dir, Fs.constants.W_OK);
    } catch (error) {
      // Profiling can turn off while the check runs; the warning would then be out of date.
      if (!this.profilingLoggedOn) {
        return;
      }
      // The error code, not the message: the message repeats the directory.
      logger.warn(
        `Event loop watchdog profiling is on, but the profile directory ${dir} can't be written (${
          error.code ?? error.message
        }). Profile file writes will fail.`
      );
    }
  }

  /**
   * Turns the sampling of execution contexts during blocks on or off for the running worker. The
   * setting is retained when the worker stops and applied if it starts again.
   */
  public setContextSampling(enabled: boolean): void {
    this.contextSamplingEnabled = enabled;
    this.applyContextSampling();
  }

  /** Sampling is on while the worker runs, the setting is on and there is a reader to call. */
  private applyContextSampling(): void {
    const { logger, readExecutionContext } = this.params;
    const { shared } = this;
    const on =
      shared !== undefined && this.contextSamplingEnabled && readExecutionContext !== undefined;
    // The reader is there before the worker is told to call it, and until after it is told not to.
    if (on) {
      installExecutionContextReader(readExecutionContext);
    }
    if (shared) {
      Atomics.store(shared, Slot.contextSampling, on ? 1n : 0n);
    }
    if (!on) {
      uninstallExecutionContextReader();
    }
    if (on !== this.contextSamplingOn) {
      this.contextSamplingOn = on;
      logger.info(`Event loop watchdog execution context sampling ${on ? 'on' : 'off'}`);
    }
  }

  public stop(): Promise<void> {
    if (this.stopping) {
      return this.stopping;
    }
    const { worker } = this;
    if (!worker) {
      return Promise.resolve();
    }
    this.worker = undefined;
    this.shared = undefined;
    this.applyContextSampling();
    this.logProfiling();
    this.clearHeartbeat();
    this.stopping = worker
      .stop()
      .then(() => this.params.logger.info('Event loop watchdog stopped'))
      .finally(() => {
        this.stopping = undefined;
      });
    return this.stopping;
  }

  private clearHeartbeat(): void {
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = undefined;
  }
}
