/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type RefreshAwareWrite<T> = (item: T, options: { waitForRefresh: boolean }) => Promise<void>;

export interface DeferredRefreshWriter<T> {
  write: (item: T) => Promise<void>;
  flush: () => Promise<void>;
}

/**
 * Writes items without waiting for an index refresh, holding back the latest one until `flush`,
 * which writes it with a refresh wait so every earlier write is searchable when it resolves.
 */
export const createDeferredRefreshWriter = <T>(
  writeItem: RefreshAwareWrite<T>
): DeferredRefreshWriter<T> => {
  let held: { item: T } | undefined;

  return {
    write: async (item) => {
      const previous = held;
      held = { item };
      if (previous) {
        await writeItem(previous.item, { waitForRefresh: false });
      }
    },
    flush: async () => {
      const last = held;
      held = undefined;
      if (last) {
        await writeItem(last.item, { waitForRefresh: true });
      }
    },
  };
};
