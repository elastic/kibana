/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Writes one item and resolves to whether it indexed anything. */
export type RefreshAwareWrite<T> = (
  item: T,
  options: { waitForRefresh: boolean }
) => Promise<boolean>;

export interface DeferredRefreshWriter<T> {
  write: (item: T) => Promise<void>;
  /**
   * Resolves once every earlier write is searchable, or to `false` when the final write indexed
   * nothing, since no refresh was waited for and recent writes may not be searchable yet.
   */
  flush: () => Promise<boolean>;
}

/**
 * Writes items without waiting for an index refresh, holding back the latest one until `flush`,
 * which waits for writes still in flight and then writes it with a refresh wait.
 */
export const createDeferredRefreshWriter = <T>(
  writeItem: RefreshAwareWrite<T>
): DeferredRefreshWriter<T> => {
  let held: { item: T } | undefined;
  // Writes and flushes still running. A flush waits for all of them, including another flush,
  // so it never resolves before the refresh wait that makes its own writes searchable.
  const pending = new Set<Promise<unknown>>();

  const track = <R>(operation: Promise<R>): Promise<R> => {
    pending.add(operation);
    const untrack = () => {
      pending.delete(operation);
    };
    operation.then(untrack, untrack);
    return operation;
  };

  return {
    write: async (item) => {
      const previous = held;
      held = { item };
      if (previous) {
        await track(writeItem(previous.item, { waitForRefresh: false }));
      }
    },
    flush: () => {
      const last = held;
      held = undefined;
      const earlier = Array.from(pending);
      return track(
        Promise.allSettled(earlier).then(() =>
          last ? writeItem(last.item, { waitForRefresh: true }) : true
        )
      );
    },
  };
};
