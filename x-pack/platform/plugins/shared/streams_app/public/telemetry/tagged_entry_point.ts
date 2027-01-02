/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Apart from entry_point.ts, which loads lazily. This runs at mount, before a redirect drops the state.
interface HistoryWithState {
  location: { pathname: string; search: string; hash: string; state?: unknown };
  replace: (location: { pathname: string; search: string; hash: string; state?: unknown }) => void;
}

export const takeTaggedEntryPoint = (history: HistoryWithState): string | undefined => {
  const { state } = history.location;
  if (typeof state !== 'object' || state === null || !('entryPoint' in state)) return undefined;
  const { entryPoint, ...rest } = state;
  if (typeof entryPoint !== 'string') return undefined;

  history.replace({
    ...history.location,
    state: Object.keys(rest).length > 0 ? rest : undefined,
  });
  return entryPoint;
};
