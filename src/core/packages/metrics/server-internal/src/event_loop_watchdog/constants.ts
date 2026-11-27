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

/**
 * Minimum duration for warning logs. Shorter blocks are detected for profiling but not logged.
 * Blocks reaching this duration produce an ongoing warning log and repeated
 * elapsed-time updates, then one final warning log when a block ends.
 */
export const REPORT_AFTER_MS = 5_000;
/** Delay after an ongoing warning when the reported block duration is below 12 seconds. */
export const ONGOING_REPEAT_MS = 3_000;
/** Block duration at which ongoing warnings switch to the slower repeat interval. */
export const ONGOING_FAST_REPEATS_UNTIL_MS = 12_000;
/** Delay after an ongoing warning when the reported block duration is at least 12 seconds. */
export const ONGOING_SLOW_REPEAT_MS = 60_000;

/** CPU profiler sampling interval in microseconds: about 99 Hz. */
export const SAMPLING_INTERVAL_US = 10_101;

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

/**
 * Slots of the BigInt64Array shared by the main thread and the worker. Times are process-wide
 * monotonic microseconds (`process.hrtime`).
 */
export const Slot = {
  /** Stamped by the main thread every heartbeat interval. */
  heartbeat: 0,
  /** When Kibana was considered running (0 while starting); blocks before it are `starting`. */
  runningSince: 1,
  /** 1 while CPU profiling is on for one of this node's roles, 0 otherwise. */
  profiling: 2,
} as const;
export const SLOT_COUNT = 3;

export const monotonicUs = (): number => Number(process.hrtime.bigint() / 1000n);
