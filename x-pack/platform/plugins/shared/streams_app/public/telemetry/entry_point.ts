/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PageEntryPoint } from './unit_types';
import { toFromApp } from './unit_value_sets';

interface ResolveEntryPointInput {
  isFirstView: boolean;
  navigationType?: string;
  taggedEntryPoint?: string;
  previousAppId?: string;
}

export const resolveEntryPoint = ({
  isFirstView,
  navigationType,
  taggedEntryPoint,
  previousAppId,
}: ResolveEntryPointInput): { entry_point: PageEntryPoint; from_app?: string } => {
  if (!isFirstView) return { entry_point: 'in_app' };
  if (navigationType === 'reload' && !previousAppId) return { entry_point: 'reload' };
  if (taggedEntryPoint === 'onboarding') return { entry_point: 'onboarding' };
  if (!previousAppId) return { entry_point: 'link' };
  return { entry_point: 'navigation', from_app: toFromApp(previousAppId) };
};

interface HistoryWithState {
  location: { pathname: string; search: string; hash: string; state?: unknown };
  replace: (location: { pathname: string; search: string; hash: string; state?: unknown }) => void;
}

/** Reads the entry point tag a locator left in the location state, then clears it. */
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

export const readNavigationType = (): string | undefined => {
  const [entry] = performance.getEntriesByType?.('navigation') ?? [];
  return entry && 'type' in entry ? String(entry.type) : undefined;
};
