/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { FetchStatus } from '../application/types';
import type { DiscoverToolData } from './tool_context';

/**
 * The R5 seam, shared by every tool that starts a fetch: the container creates
 * one `AbortController` per fetch (asynchronously, after dispatch), so a tool
 * captures the controller once it changes and accepts a completion only while
 * that controller is still the live one. Measured in the G0 spike; see the
 * research notes for why "wait for the next COMPLETE" is not enough.
 */

export const POLL_MS = 25;
export const REPLACEMENT_GRACE_MS = 50;

/** One in-flight fetch-starting tool per tab, keyed by the tab's container. */
const inFlight = new WeakSet<DiscoverToolData>();

export const tryAcquireTab = (data: DiscoverToolData): boolean => {
  if (inFlight.has(data)) return false;
  inFlight.add(data);
  return true;
};

export const releaseTab = (data: DiscoverToolData): void => {
  inFlight.delete(data);
};

export const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });

/** Poll until `read()` returns a value, the signal aborts, or `timeoutMs` passes. */
export const waitFor = async <T>(
  read: () => T | undefined,
  signal: AbortSignal,
  timeoutMs = Infinity
): Promise<T | undefined> => {
  const started = Date.now();
  while (!signal.aborted && Date.now() - started < timeoutMs) {
    const value = read();
    if (value !== undefined) return value;
    await sleep(POLL_MS, signal);
  }
  return undefined;
};

/** Wait for the fetch started after `before` to get its own controller. */
export const captureController = (
  data: DiscoverToolData,
  before: AbortController | undefined,
  signal: AbortSignal
): Promise<AbortController | undefined> =>
  waitFor(() => {
    const current = data.getAbortController();
    return current && current !== before ? current : undefined;
  }, signal);

export type Terminal = 'complete' | 'error' | 'superseded' | 'aborted' | 'signal';

/**
 * Wait for the captured request's terminal state. On a controller abort, give
 * the container a moment to install a replacement before deciding between
 * "superseded by another query" and "cancelled".
 */
export const awaitTerminal = (
  data: DiscoverToolData,
  controller: AbortController,
  signal: AbortSignal
): Promise<Terminal> =>
  new Promise((resolve) => {
    let settled = false;
    const finish = (terminal: Terminal) => {
      if (settled) return;
      settled = true;
      subscription.unsubscribe();
      signal.removeEventListener('abort', onSignal);
      controller.signal.removeEventListener('abort', onControllerAbort);
      resolve(terminal);
    };
    const onSignal = () => finish('signal');
    const onControllerAbort = () => {
      setTimeout(
        () => finish(data.getAbortController() === controller ? 'aborted' : 'superseded'),
        REPLACEMENT_GRACE_MS
      );
    };
    signal.addEventListener('abort', onSignal, { once: true });
    controller.signal.addEventListener('abort', onControllerAbort, { once: true });
    const subscription = data.data$.main$.subscribe(({ fetchStatus }) => {
      if (data.getAbortController() !== controller) return finish('superseded');
      if (controller.signal.aborted) return finish('aborted');
      if (fetchStatus === FetchStatus.ERROR) return finish('error');
      if (fetchStatus === FetchStatus.COMPLETE) return finish('complete');
    });
    if (signal.aborted) finish('signal');
  });
