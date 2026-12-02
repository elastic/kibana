/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReplayEvent, ReplayEventsLoader, ReplayEventsRequest } from '../types';

export interface InMemoryLoaderOptions {
  pageSize: number;
  /** 0-based request numbers that reject once with an error, then succeed on a later attempt. */
  failOnRequests?: readonly number[];
  /** Resolves each request after this many milliseconds. */
  latencyMs?: number;
  /** 0-based request numbers that wait, without depending on timing, until `release` is called. */
  holdRequests?: readonly number[];
}

export interface InMemoryLoader {
  loadEvents: ReplayEventsLoader;
  /** Cursors of every request made, including failed ones, in order. */
  readonly requestedCursors: ReadonlyArray<string | undefined>;
  /** Lets every held request carry on. */
  release: () => void;
}

/** A loader over an array: cursors are the index of the first event of the next page. */
export const createInMemoryLoader = (
  events: readonly ReplayEvent[],
  { pageSize, failOnRequests = [], latencyMs = 0, holdRequests = [] }: InMemoryLoaderOptions
): InMemoryLoader => {
  const requestedCursors: Array<string | undefined> = [];
  const failed = new Set<number>();
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });

  const loadEvents = async ({ cursor, signal }: ReplayEventsRequest) => {
    const requestNumber = requestedCursors.length;
    requestedCursors.push(cursor);
    if (latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, latencyMs));
    }
    if (holdRequests.includes(requestNumber)) {
      await Promise.race([
        released,
        new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true })),
      ]);
    }
    if (signal.aborted) {
      throw new Error('aborted');
    }
    if (failOnRequests.includes(requestNumber) && !failed.has(requestNumber)) {
      failed.add(requestNumber);
      throw new Error(`request ${requestNumber} failed`);
    }
    const start = cursor === undefined ? 0 : Number(cursor);
    const end = start + pageSize;
    return {
      events: events.slice(start, end),
      nextCursor: end < events.length ? String(end) : undefined,
    };
  };

  return { loadEvents, requestedCursors, release };
};
