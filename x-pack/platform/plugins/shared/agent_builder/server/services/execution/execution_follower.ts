/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Observable } from 'rxjs';
import type { ChatEvent } from '@kbn/agent-builder-common';
import {
  createInternalError,
  createRequestAbortedError,
  deserializeExecutionError,
  isExecutionAbortedEvent,
  isExecutionTerminalEvent,
  isRequestAbortedError,
  isRoundCompleteEvent,
} from '@kbn/agent-builder-common';
import { ExecutionStatus } from '@kbn/agent-builder-common';
import type { AgentExecutionClient } from './persistence';
import {
  FOLLOW_ABORT_DRAIN_TIMEOUT_MS,
  FOLLOW_EXECUTION_HEARTBEAT_TIMEOUT_MS,
  FOLLOW_EXECUTION_SCHEDULED_TIMEOUT_MS,
  FOLLOW_EXECUTION_TIMEOUT_MS,
  FOLLOW_POLL_INTERVAL_MS,
  FOLLOW_TERMINAL_READ_MAX_RETRIES,
  FOLLOW_TERMINAL_READ_RETRY_DELAY_MS,
} from './constants';

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface StoredEventReader {
  /** Position reached in the stored events; comparable to `ExecutionPeek.cursor`. */
  getCursor: () => number;
  /** Reads what was stored since the last read: `read` is every event, `fresh` those past `since`. */
  readNext: () => Promise<{ read: ChatEvent[]; fresh: ChatEvent[] }>;
}

/**
 * Reads the stored events of an execution from the start, in order. The cursor is opaque (it does
 * not count events), so the first `since` events are skipped by counting them as they are read.
 */
const createStoredEventReader = ({
  executionId,
  executionClient,
  signal,
  since = 0,
}: {
  executionId: string;
  executionClient: AgentExecutionClient;
  signal: AbortSignal;
  since?: number;
}): StoredEventReader => {
  let cursor = 0;
  let remainingToSkip = since;
  return {
    getCursor: () => cursor,
    readNext: async () => {
      signal.throwIfAborted();
      const { events: read, cursor: nextCursor } = await executionClient.readEvents(
        executionId,
        cursor,
        signal
      );
      cursor = nextCursor;
      const skipped = Math.min(remainingToSkip, read.length);
      remainingToSkip -= skipped;
      return { read, fresh: skipped > 0 ? read.slice(skipped) : read };
    },
  };
};

/**
 * Wraps the polling async generator into an Observable<ChatEvent>.
 *
 * Subscribing starts the polling loop; unsubscribing stops it.
 */
export const followExecution$ = ({
  executionId,
  executionClient,
  since,
}: {
  executionId: string;
  executionClient: AgentExecutionClient;
  since?: number;
}): Observable<ChatEvent> => {
  return new Observable<ChatEvent>((observer) => {
    const controller = new AbortController();
    const { signal } = controller;

    const run = async () => {
      for await (const event of pollExecutionEvents(executionId, {
        executionClient,
        since,
        signal,
      })) {
        if (signal.aborted) return;
        observer.next(event);
      }
      observer.complete();
    };

    run().catch((err) => {
      if (!signal.aborted) observer.error(err);
    });

    return () => controller.abort();
  });
};

/**
 * Async generator that polls for execution events and yields them as they arrive.
 *
 * Uses a two-step polling approach to minimize data transfer:
 * 1. Lightweight `peek` (real-time GET with `_source_includes`) to fetch only
 *    the status, error, and stored events cursor.
 * 2. `readEvents` only when the cursor has advanced.
 *
 * - Yields new events from each poll, past the first `since` events of the execution.
 * - On terminal `failed` / `aborted` status: drains up to the terminal timeline event (so the
 *   `execution_failed` / `execution_aborted` written by the executing node reaches the follower),
 *   then throws the appropriate error.
 * - On terminal `completed` status: reads up to the cursor published with that status, drains
 *   remaining events, then returns.
 * - Otherwise: waits {@link FOLLOW_POLL_INTERVAL_MS} and polls again.
 */
async function* pollExecutionEvents(
  executionId: string,
  {
    executionClient,
    since,
    signal,
  }: {
    executionClient: AgentExecutionClient;
    since?: number;
    signal: AbortSignal;
  }
): AsyncGenerator<ChatEvent> {
  const reader = createStoredEventReader({ executionId, executionClient, since, signal });
  // Latched across polls: a terminal timeline event (or `round_complete`) read while the status was
  // still `running` must be remembered when the terminal status arrives on a later poll. Both are
  // looked for in every event read, skipped ones included.
  let executionTerminal: ChatEvent | undefined;
  let receivedRoundComplete = false;
  let lastStatus: ExecutionStatus | undefined;
  let lastHeartbeat: string | undefined;
  let hasStartedRunning = false;
  const startTime = Date.now();
  let lastLivenessTime = startTime;

  while (!signal.aborted) {
    const now = Date.now();

    // 0. Safety timeouts
    if (now - startTime > FOLLOW_EXECUTION_TIMEOUT_MS) {
      throw createInternalError(
        `Execution ${executionId} timed out: no terminal status reached within ${FOLLOW_EXECUTION_TIMEOUT_MS}ms`
      );
    }
    if (hasStartedRunning) {
      if (now - lastLivenessTime > FOLLOW_EXECUTION_HEARTBEAT_TIMEOUT_MS) {
        throw createInternalError(
          `Execution ${executionId} timed out: no heartbeat for ${FOLLOW_EXECUTION_HEARTBEAT_TIMEOUT_MS}ms`
        );
      }
    } else if (now - lastLivenessTime > FOLLOW_EXECUTION_SCHEDULED_TIMEOUT_MS) {
      throw createInternalError(
        `Execution ${executionId} timed out: not claimed by a worker within ${FOLLOW_EXECUTION_SCHEDULED_TIMEOUT_MS}ms`
      );
    }

    // 1. Lightweight peek: status + stored events cursor + last heartbeat (no events payload)
    const peek = await executionClient.peek(executionId, signal);
    if (!peek) {
      throw new Error(`Execution ${executionId} not found`);
    }

    const { status, error, cursor: storedCursor, lastHeartbeat: heartbeat } = peek;

    // 2. Advancing heartbeat is a liveness signal
    if (heartbeat !== undefined && heartbeat !== lastHeartbeat) {
      lastHeartbeat = heartbeat;
      lastLivenessTime = Date.now();
    }

    // 3. Fetch new events only if the cursor has advanced
    if (storedCursor > reader.getCursor()) {
      const { read, fresh } = await reader.readNext();
      if (read.length > 0) {
        lastLivenessTime = Date.now();
      }
      receivedRoundComplete ||= read.some(isRoundCompleteEvent);
      executionTerminal = read.findLast(isExecutionTerminalEvent) ?? executionTerminal;
      yield* fresh;
    }

    // 4. Status changes also count as liveness
    if (status !== lastStatus) {
      lastLivenessTime = Date.now();
      lastStatus = status;
    }

    if (status === ExecutionStatus.running) {
      hasStartedRunning = true;
    }

    // 5. Handle terminal statuses
    if (status === ExecutionStatus.failed) {
      // The worker writes `failed` after its event flush settled, so the terminal event is either
      // already read or one short retry away.
      if (!executionTerminal) {
        yield* drainUntilTerminal(reader, {
          timeoutMs: FOLLOW_TERMINAL_READ_MAX_RETRIES * FOLLOW_TERMINAL_READ_RETRY_DELAY_MS,
          pollMs: FOLLOW_TERMINAL_READ_RETRY_DELAY_MS,
        });
      }
      throw error
        ? deserializeExecutionError(error)
        : createInternalError(`Execution ${executionId} failed`);
    }

    if (status === ExecutionStatus.aborted) {
      // `aborted` is flipped by the abort request before the worker has stopped: keep draining for
      // a bounded window so the `execution_aborted` terminal can be forwarded first.
      executionTerminal ??= yield* drainUntilTerminal(reader, {
        timeoutMs: FOLLOW_ABORT_DRAIN_TIMEOUT_MS,
        pollMs: FOLLOW_POLL_INTERVAL_MS,
      });
      // The worker records the abort error (with its `abort_reason`) after winding down; prefer
      // it so followers see the same attribution as live clients, else derive it from the
      // terminal event that was read.
      signal.throwIfAborted();
      const latest = await executionClient.peek(executionId, signal);
      const persistedError = latest?.error ?? error;
      if (persistedError && isRequestAbortedError(deserializeExecutionError(persistedError))) {
        throw deserializeExecutionError(persistedError);
      }
      const abortedBy =
        executionTerminal && isExecutionAbortedEvent(executionTerminal)
          ? executionTerminal.data.aborted_by
          : undefined;
      throw createRequestAbortedError(
        'request was aborted',
        abortedBy ? { abort_reason: abortedBy } : undefined
      );
    }

    if (status === ExecutionStatus.completed) {
      // The worker writes `completed` together with the final cursor: a follower that has not
      // reached it has not read everything, and must not end the stream as if it had.
      for (
        let retry = 0;
        reader.getCursor() < storedCursor && retry < FOLLOW_TERMINAL_READ_MAX_RETRIES;
        retry++
      ) {
        await delay(FOLLOW_TERMINAL_READ_RETRY_DELAY_MS);
        const { read, fresh } = await reader.readNext();
        receivedRoundComplete ||= read.some(isRoundCompleteEvent);
        yield* fresh;
      }
      if (reader.getCursor() < storedCursor) {
        throw createInternalError(
          `Execution ${executionId} completed but some of its events could not be read`
        );
      }
      if (!receivedRoundComplete) {
        yield* drainRemainingEvents(reader);
      }
      return;
    }

    // 6. Not terminal yet — wait before next poll
    await delay(FOLLOW_POLL_INTERVAL_MS);
  }
}

/**
 * Drains remaining events after execution status becomes `completed`.
 *
 * Even though GET is real-time, there can be a brief window where the status
 * update and the final event append are separate operations. This generator
 * retries a few times, stopping early once a `roundComplete` event is found.
 */
async function* drainRemainingEvents(reader: StoredEventReader): AsyncGenerator<ChatEvent> {
  for (let retry = 0; retry < FOLLOW_TERMINAL_READ_MAX_RETRIES; retry++) {
    const { read, fresh } = await reader.readNext();
    yield* fresh;
    if (read.length > 0) {
      break;
    }
    await delay(FOLLOW_TERMINAL_READ_RETRY_DELAY_MS);
  }
}

/**
 * Yields new events until a terminal timeline event (`execution_terminated` / `execution_failed` /
 * `execution_aborted`) is seen or `timeoutMs` elapses, and returns that terminal (undefined on
 * timeout). Used once the status is `failed` / `aborted`, so the terminal the executing node wrote
 * reaches the follower before the error.
 */
async function* drainUntilTerminal(
  reader: StoredEventReader,
  { timeoutMs, pollMs }: { timeoutMs: number; pollMs: number }
): AsyncGenerator<ChatEvent, ChatEvent | undefined> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const { read, fresh } = await reader.readNext();
    yield* fresh;
    const terminal = read.findLast(isExecutionTerminalEvent);
    if (terminal || Date.now() >= deadline) {
      return terminal;
    }
    await delay(pollMs);
  }
}
