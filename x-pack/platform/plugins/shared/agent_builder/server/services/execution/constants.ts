/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** How often (ms) the abort monitor polls the execution status to detect abort requests. */
export const ABORT_POLL_INTERVAL_MS = 2000;

/**
 * After an abort is observed, how long (ms) the agent stream may keep emitting — so the handler
 * can wind down and emit `round_interrupted` with the partial run summary — before it is cut and a
 * `RequestAbortedError` is raised anyway. LangGraph aborts promptly on the signal, so this is a
 * fallback for tools that ignore it.
 */
export const CANCELLATION_DEADLINE_MS = 5_000;

/**
 * How often (ms) followExecution polls for new events. Each poll is a single `_source`-filtered
 * GET (plus a full read only when events landed), and the interval bounds how late streamed
 * events reach the client.
 */
export const FOLLOW_POLL_INTERVAL_MS = 250;

/** How often (ms) execution events are batched before being written to ES. */
export const EVENT_BATCH_INTERVAL_MS = 250;

/** Each event is a nested object. Keep batches below Elasticsearch's per-document limit. */
export const EVENT_BATCH_MAX_EVENTS = 1_000;

/** Backoff for retrying an unpublished batch while the event stream is still open. */
export const EVENT_BATCH_RETRY_INITIAL_MS = 500;
export const EVENT_BATCH_RETRY_MAX_MS = 5_000;

/** Maximum attempts to store pending events after the stream ends. */
export const FINAL_FLUSH_MAX_ATTEMPTS = 3;

/** How long (ms) the last flush of an execution waits before each new attempt. */
export const FINAL_FLUSH_RETRY_DELAY_MS = 500;

/** How many event batches are fetched per request when reading the stored events of an execution. */
export const EVENT_BATCH_READ_PAGE_SIZE = 100;

/**
 * Max number of retries when reading remaining events after a terminal execution status.
 * ES near-real-time indexing may not make events searchable immediately after they are written.
 */
export const FOLLOW_TERMINAL_READ_MAX_RETRIES = 2;

/** Delay (ms) between retries when reading remaining events after terminal status. */
export const FOLLOW_TERMINAL_READ_RETRY_DELAY_MS = 500;

/** Safety timeout (ms) for followExecution polling. Prevents infinite polling if the execution never reaches a terminal status. */
export const FOLLOW_EXECUTION_TIMEOUT_MS = 20 * 60 * 1000; // 20 minutes

/** How often (ms) the executing node writes `last_heartbeat` to the execution document while a task runs. */
export const EXECUTION_HEARTBEAT_INTERVAL_MS = 10 * 1000; // 10 seconds

/**
 * Liveness timeout (ms) for followExecution polling, applied once the execution is `running`.
 */
export const FOLLOW_EXECUTION_HEARTBEAT_TIMEOUT_MS = 60 * 1000; // 60 seconds

/**
 * Grace period (ms) for followExecution polling while the execution is still `scheduled`.
 */
export const FOLLOW_EXECUTION_SCHEDULED_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

/**
 * How long (ms) followExecution keeps draining events after observing `aborted`, so the
 * `execution_aborted` terminal written by the executing node is forwarded before the follower
 * throws. The bound covers the whole worker-side chain: abort detection by the AbortMonitor,
 * the graceful cancellation deadline, event batching, the interruption persist and event flush,
 * one follower poll, plus a read-retry margin.
 */
/**
 * How long (ms) `abortExecution` waits for the executing node to record the interruption before
 * resolving. Same chain as the follower's abort drain: abort detection + graceful cancellation +
 * batching + one poll + margin.
 */
export const ABORT_WAIT_FOR_TERMINAL_TIMEOUT_MS = 15_000;

export const FOLLOW_ABORT_DRAIN_TIMEOUT_MS =
  ABORT_POLL_INTERVAL_MS +
  CANCELLATION_DEADLINE_MS +
  EVENT_BATCH_INTERVAL_MS +
  FOLLOW_POLL_INTERVAL_MS +
  7_300; // ≈ 15 s
