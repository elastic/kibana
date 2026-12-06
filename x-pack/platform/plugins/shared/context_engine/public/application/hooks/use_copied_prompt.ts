/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useSyncExternalStore } from 'react';

// Outside React, so a panel that unmounts (Skip, another tab) doesn't forget the copy. Kept in
// memory only: a page reload starts fresh.
const copiedAiIndexIds = new Set<string>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Whether the connect prompt of an AI index was copied since the page loaded. */
export const useCopiedPrompt = (
  aiIndexId: string
): { hasCopied: boolean; markCopied: () => void } => {
  const hasCopied = useSyncExternalStore(subscribe, () => copiedAiIndexIds.has(aiIndexId));

  const markCopied = useCallback(() => {
    if (copiedAiIndexIds.has(aiIndexId)) {
      return;
    }
    copiedAiIndexIds.add(aiIndexId);
    listeners.forEach((listener) => listener());
  }, [aiIndexId]);

  return { hasCopied, markCopied };
};
