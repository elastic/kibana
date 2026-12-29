/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const WATCHDOG_WORKER_NAME = 'event-loop-watchdog';

/** How often the main thread stamps its heartbeat. */
export const HEARTBEAT_INTERVAL_MS = 50;
/** How often the worker reads the heartbeat: half the heartbeat interval. */
export const POLL_INTERVAL_MS = 25;

/** Blocks shorter than this get no warning. */
export const REPORT_AFTER_MS = 5_000;
/** Ongoing warnings repeat every 3s until a block reaches 12s, then every 60s. */
export const ONGOING_REPEAT_MS = 3_000;
export const ONGOING_FAST_REPEATS_UNTIL_MS = 12_000;
export const ONGOING_SLOW_REPEAT_MS = 60_000;

/** CPU profiler sampling interval in microseconds: about 99 Hz. */
export const SAMPLING_INTERVAL_US = 10_101;

/** A block's execution context is first sampled once the block has lasted this long... */
export const CONTEXT_SAMPLE_AFTER_MS = 1_000;
/** ...then this often... */
export const CONTEXT_SAMPLE_INTERVAL_MS = 500;
/** ...up to this many samples, which covers the first 20 seconds of a block. */
export const MAX_CONTEXT_SAMPLES = 40;
/** Execution contexts kept per block, the most sampled ones: few enough for one log line. */
export const MAX_REPORTED_CONTEXTS = 3;
/** Longest `type`, `name` or `id` kept from an execution context. */
export const MAX_CONTEXT_FIELD_LENGTH = 80;
/**
 * Key of the global function that returns the running code's execution context. The main thread
 * installs it under `Symbol.for(key)`; the worker calls it there through the inspector.
 */
export const CONTEXT_READER_KEY = 'kbn.core.eventLoopWatchdog.readExecutionContext';

export const HOUR_MS = 60 * 60_000;
/**
 * A file is only saved if it has a different top frame to the previous ones seen within the same
 * clock hour.
 */
export const FILES_PER_HOUR = 3;

/** Kibana is considered running this long after its overall status first becomes available... */
export const RUNNING_GRACE_MS = 30_000;
/** ...or this long after the watchdog service starts, whichever comes first. */
export const RUNNING_FALLBACK_MS = 5 * 60_000;

/** How long to wait before following a failed profiling or `startAfter` flag again. */
export const FLAG_RETRY_MS = 30_000;

/**
 * Slots of the BigInt64Array shared by the main thread and the worker. Times are process-wide
 * monotonic microseconds (`process.hrtime`); the `startAfter` slots hold milliseconds.
 */
export const Slot = {
  /** Stamped by the main thread every heartbeat interval. */
  heartbeat: 0,
  /** When Kibana was considered running (0 while starting); blocks before it are `starting`. */
  runningSince: 1,
  /** 1 while CPU profiling is on for one of this node's roles, 0 otherwise. */
  profiling: 2,
  /** `startAfter` in milliseconds for blocks in the `starting` phase. */
  startAfterStarting: 3,
  /** `startAfter` in milliseconds for blocks in the `running` phase. */
  startAfterRunning: 4,
  /** 1 while execution context sampling is on and the main thread has a reader, 0 otherwise. */
  contextSampling: 5,
} as const;
export const SLOT_COUNT = 6;

/** Slot holding each phase's `startAfter`. */
export const START_AFTER_SLOTS = {
  starting: Slot.startAfterStarting,
  running: Slot.startAfterRunning,
} as const;

export const monotonicUs = (): number => Number(process.hrtime.bigint() / 1000n);
