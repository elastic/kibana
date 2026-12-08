/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useKibana } from '../../hooks/use_kibana';

/**
 * Runs Add or Dismiss for one row or many, one after another (they all change one saved object),
 * then says so in a toast. A failed write already toasts its own error and stops the run. The
 * writes refresh the lists, so nothing else is needed here.
 */
export const useRunDecisions = () => {
  const { toasts } = useKibana().services.notifications;
  return useCallback(
    async <Item>(
      items: readonly Item[],
      decide: (item: Item) => Promise<unknown>,
      successTitle: (count: number) => string
    ) => {
      let done = 0;
      try {
        for (const item of items) {
          await decide(item);
          done += 1;
        }
      } catch {
        // The write's own toast says what failed.
      }
      if (done > 0) {
        toasts.addSuccess({ title: successTitle(done) });
      }
      return done;
    },
    [toasts]
  );
};
