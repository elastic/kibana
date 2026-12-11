/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { LogMeta } from '@kbn/logging';
import type { WorkerLoggingConfig } from '@kbn/core-threads-server-internal';
import type { ProfileSummary } from './profile_summary';

/** Startup is noisier than steady state, so thresholds are set per phase. */
export type Phase = 'starting' | 'running';

/**
 * Whether a capture may write a profile file:
 * - `admitted`: the first capture this clock hour for its top frame, while the hour has slots left.
 * - `same_frame`: this clock hour already admitted a capture with the same top frame.
 * - `hour_limit`: this clock hour already admitted `FILES_PER_HOUR` captures.
 */
export type AdmissionOutcome = 'admitted' | 'same_frame' | 'hour_limit';

export interface WatchdogProfilingData {
  /**
   * Initial `startAfter` per phase. The main thread writes the current values to shared slots, and
   * the worker reads those slots, so changes apply without a restart.
   */
  startAfterMs: Readonly<Record<Phase, number>>;
  maxDurationMs: Readonly<Record<Phase, number>>;
  cooldownMs: Readonly<Record<Phase, number>>;
  /**
   * Profile output directory from `profiling.dir` or Node's `--diagnostic-dir`; unset means no
   * profile files.
   */
  diagnosticDir?: string;
}

/** Passed to the worker as `workerData.data`. */
export interface WatchdogWorkerData {
  shared: SharedArrayBuffer;
  thresholdsMs: Readonly<Record<Phase, number>>;
  logging: WorkerLoggingConfig;
  profiling: WatchdogProfilingData;
}

export interface BlockLogMeta extends LogMeta {
  kibana: {
    event_loop_watchdog: {
      blockedMs: number;
      startedAt: string;
      phase: Phase;
      /** True when the block was still ongoing at log time; `blockedMs` is its length so far. */
      ongoing: boolean;
      /** What was running during the block, when its execution context was sampled. */
      contexts?: BlockContexts;
      /** How that sampling went, once a sample was requested. */
      contextSampling?: BlockContextSampling;
    };
  };
}

/** Why a capture stopped. */
export type CaptureStopReason = 'block_ended' | 'max_duration';

/** Whether a capture was admitted for file output, or why no file was attempted. */
export type ProfileFileOutcome = AdmissionOutcome | 'no_directory' | 'empty';

export interface FramesLogMeta extends LogMeta {
  kibana: { event_loop_watchdog: { frames: { phase: Phase; blockedMs: number } } };
}

export interface ProfileLogMeta extends LogMeta {
  kibana: {
    event_loop_watchdog: {
      profile: ProfileSummary & {
        phase: Phase;
        /** The block's length at the stop; still growing unless `stopReason` is `block_ended`. */
        blockedMs: number;
        /** How far into the block profiling was requested. */
        profiledAfterMs: number;
        /** Time from the request until the profiler was sampling: the main thread's cold start. */
        profilerStartMs: number;
        /**
         * Time from the first sample to the block's end (`block_ended`) or to the stop
         * (`max_duration`).
         */
        sampledMs: number;
        /**
         * Share of the block covered by samples: `sampledMs / blockedMs`, at most 1 (as of the stop
         * for `max_duration`).
         */
        coverage: number;
        /** Time from the request until the profile reached the worker. */
        captureDurationMs: number;
        /** Number of distinct call-stack frames in the profile. */
        nodes: number;
        /** The worker's heap in bytes after the profile is summarised. */
        heapUsed: number;
        stopReason: CaptureStopReason;
        file: ProfileFileOutcome;
        /**
         * Largest heartbeat gap between the block's end and the profile reaching the worker: the
         * main-thread cost of the stop. Only set for `block_ended`.
         */
        stopHeartbeatGapMs?: number;
      };
    };
  };
}

/**
 * The execution context of code found running during a block: the `type`, `name` and `id` of a
 * `KibanaExecutionContext`. The contexts nested in it are left out.
 */
export interface BlockExecutionContext {
  readonly type?: string;
  readonly name?: string;
  readonly id?: string;
}

/** How often an execution context was found running during a block. */
export interface BlockContextSamples {
  readonly context: BlockExecutionContext;
  /** Number of samples that found this context running. */
  readonly samples: number;
}

/** What the main thread was running during a block, from samples taken while it lasted. */
export interface BlockContexts {
  /** Number of samples taken during the block. */
  readonly samples: number;
  /** Samples that found code running outside any execution context. */
  readonly withoutContext: number;
  /** The execution contexts found running, most samples first. Only the most sampled are kept. */
  readonly top: readonly BlockContextSamples[];
}

/** How sampling a block's execution context went, for the block's log line. */
export interface BlockContextSampling {
  /**
   * Samples requested. More of these than `answered` means some weren't answered while the block
   * lasted, as when the main thread is inside one long native call.
   */
  requested: number;
  /** Samples answered while the block was still ongoing. */
  answered: number;
  /**
   * Time from requesting each of the `answered` samples until its answer, summed, in milliseconds.
   * A sample waits for the main thread to reach a point where V8 can interrupt it, then runs the
   * reader there; a block's first sample also opens the inspector session.
   */
  answerMs: number;
  /** Largest such time for a single sample, in milliseconds. */
  maxAnswerMs: number;
  /** True when sampling the block failed; such a block isn't sampled further. */
  failed: boolean;
}
