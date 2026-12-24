/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { isLockAcquisitionError } from '@kbn/lock-manager';

/**
 * One holder at a time for a concurrency group.
 * `@kbn/lock-manager` releases when the callback returns, so this stays a mutex:
 * execution documents remain the slot and queue source of truth, and admission
 * plus queue promotion share the mutex instead of a second slot index.
 */
export interface ConcurrencyGroupLock {
  withLock<T>(
    lockId: string,
    callback: () => Promise<T>,
    options?: { metadata?: Record<string, unknown> }
  ): Promise<T>;
}

const CONCURRENCY_GROUP_LOCK_WAIT_MS = 90_000;
const LOCK_RETRY_INITIAL_MS = 25;
const LOCK_RETRY_MAX_MS = 200;

/** Group locks held by the current async context, each with whether others are known to want it. */
const heldGroupLocks = new AsyncLocalStorage<Map<string, boolean>>();

/** Callers on this Kibana node that hold or wait for a group lock, in arrival order. */
const localLines = new Map<string, { size: number; tail: Promise<void> }>();

let activeLock: ConcurrencyGroupLock | undefined;

/** Installed from plugin start so drain and task entry points share admission's mutex. */
export const setConcurrencyGroupLock = (lock: ConcurrencyGroupLock | undefined): void => {
  activeLock = lock;
};

export const getConcurrencyGroupLock = (): ConcurrencyGroupLock | undefined => activeLock;

/** Runs `fn` without the caller's held group locks, for work that can outlive the caller. */
export const withoutHeldConcurrencyGroupLocks = <T>(fn: () => T): T => heldGroupLocks.exit(fn);

/** Stable Elasticsearch id. The raw group key is user data and may not be a legal document id. */
export const concurrencyGroupLockId = (spaceId: string, concurrencyGroupKey: string): string => {
  const digest = createHash('sha256').update(`${spaceId}\0${concurrencyGroupKey}`).digest('hex');
  return `workflow-concurrency:${digest}`;
};

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Waits behind earlier callers on this node, so only one of them polls Elasticsearch per group.
 * Stops waiting at the deadline. The returned function lets the next caller in.
 */
const joinLocalLine = async (lockId: string, deadline: number): Promise<() => void> => {
  const line = localLines.get(lockId) ?? { size: 0, tail: Promise.resolve() };
  localLines.set(lockId, line);
  line.size += 1;

  const turn = line.tail;
  let markDone: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    markDone = resolve;
  });
  line.tail = turn.then(() => done);

  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, deadline - Date.now());
    void turn.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });

  return () => {
    line.size -= 1;
    if (line.size === 0) {
      localLines.delete(lockId);
    }
    markDone();
  };
};

/**
 * Refresh for a write that takes a slot or a queue place, which the next holder must be able to
 * count. While others want the lock, a forced refresh keeps it for milliseconds instead of up to a
 * refresh interval. Otherwise the write shares the scheduled refresh.
 */
export const getConcurrencyGroupWriteRefresh = (
  spaceId: string,
  concurrencyGroupKey: string | null | undefined
): true | 'wait_for' => {
  if (!concurrencyGroupKey) {
    return 'wait_for';
  }
  const lockId = concurrencyGroupLockId(spaceId, concurrencyGroupKey);
  const isContended =
    heldGroupLocks.getStore()?.get(lockId) || (localLines.get(lockId)?.size ?? 0) > 1;
  return isContended ? true : 'wait_for';
};

/**
 * Runs `fn` while this Kibana node holds the group's distributed lock.
 * A nested call for the same group in this async context runs directly, so queue
 * promotion inside admission does not wait on a lock it already holds.
 * Callers on one node take turns in arrival order; the one whose turn it is retries until a holder
 * on another node releases the lock. Set `contended` when the caller itself needs the lock again.
 */
export const withConcurrencyGroupLock = async <T>(
  lock: ConcurrencyGroupLock | undefined,
  spaceId: string,
  concurrencyGroupKey: string | null | undefined,
  fn: () => Promise<T>,
  { contended = false }: { contended?: boolean } = {}
): Promise<T> => {
  if (!lock || !concurrencyGroupKey) {
    return fn();
  }

  const lockId = concurrencyGroupLockId(spaceId, concurrencyGroupKey);
  const held = heldGroupLocks.getStore();
  if (held?.has(lockId)) {
    return fn();
  }

  const deadline = Date.now() + CONCURRENCY_GROUP_LOCK_WAIT_MS;
  const leaveLocalLine = await joinLocalLine(lockId, deadline);
  let failedAttempt = 0;
  try {
    while (true) {
      try {
        return await lock.withLock(
          lockId,
          () => {
            const next = new Map(held);
            next.set(lockId, contended || failedAttempt > 0);
            return heldGroupLocks.run(next, fn);
          },
          { metadata: { purpose: 'workflow-concurrency-admission', spaceId } }
        );
      } catch (error) {
        if (!isLockAcquisitionError(error) || Date.now() >= deadline) {
          throw error;
        }
        failedAttempt += 1;
        await delay(Math.min(LOCK_RETRY_INITIAL_MS * 2 ** (failedAttempt - 1), LOCK_RETRY_MAX_MS));
      }
    }
  } finally {
    leaveLocalLine();
  }
};
