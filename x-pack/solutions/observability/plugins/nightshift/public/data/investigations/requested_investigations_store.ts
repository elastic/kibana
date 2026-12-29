/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useSyncExternalStore } from 'react';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';

/**
 * An investigation the user started from this browser, kept until they view its result. It is
 * what the homepage marks as new once the investigation finishes.
 */
export interface RequestedInvestigation {
  id: string;
  /** When the start returned (client clock, epoch ms). */
  requestedAt: number;
  /** The list has shown it running at least once since it was requested. */
  seenRunning?: boolean;
}

/** Forget requests the user never came back for. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Bound on the stored list; the oldest requests are dropped first. */
const MAX_ENTRIES = 50;

const EMPTY: readonly RequestedInvestigation[] = [];

export const getRequestedInvestigationsStorageKey = (basePath: string): string =>
  `nightshift.requestedInvestigations:${basePath || 'default'}`;

const listeners = new Set<() => void>();
// `useSyncExternalStore` needs a stable snapshot per key until the stored value changes.
const snapshots = new Map<
  string,
  { raw: string | null; value: readonly RequestedInvestigation[] }
>();

const isRequestedInvestigation = (value: unknown): value is RequestedInvestigation => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { id, requestedAt } = value as Partial<RequestedInvestigation>;
  return typeof id === 'string' && typeof requestedAt === 'number';
};

const parse = (raw: string | null): readonly RequestedInvestigation[] => {
  if (raw == null) {
    return EMPTY;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isRequestedInvestigation) : EMPTY;
  } catch {
    return EMPTY;
  }
};

const readRaw = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const getSnapshot = (key: string): readonly RequestedInvestigation[] => {
  const raw = readRaw(key);
  const cached = snapshots.get(key);
  if (cached && cached.raw === raw) {
    return cached.value;
  }
  const value = parse(raw);
  snapshots.set(key, { raw, value });
  return value;
};

const notify = () => {
  for (const listener of listeners) {
    listener();
  }
};

const write = (
  key: string,
  update: (entries: readonly RequestedInvestigation[]) => readonly RequestedInvestigation[],
  now: number = Date.now()
) => {
  const next = update(getSnapshot(key))
    .filter(({ requestedAt }) => now - requestedAt < MAX_AGE_MS)
    .slice(-MAX_ENTRIES);
  try {
    if (next.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(next));
    }
  } catch {
    // Storage is full or blocked: the dot is a convenience, so do without it.
  }
  notify();
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  // Other tabs write the same key; their writes arrive as `storage` events.
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
};

/** Records an investigation the user just started, so its result is marked new on the homepage. */
export const markInvestigationRequested = (
  basePath: string,
  id: string,
  now: number = Date.now()
): void =>
  write(
    getRequestedInvestigationsStorageKey(basePath),
    (entries) => [...entries.filter((entry) => entry.id !== id), { id, requestedAt: now }],
    now
  );

/** Notes that the list showed these requested investigations running. */
export const markRequestedInvestigationsRunning = (basePath: string, ids: string[]): void => {
  const key = getRequestedInvestigationsStorageKey(basePath);
  const pending = new Set(ids);
  if (!getSnapshot(key).some(({ id, seenRunning }) => pending.has(id) && !seenRunning)) {
    return;
  }
  write(key, (entries) =>
    entries.map((entry) => (pending.has(entry.id) ? { ...entry, seenRunning: true } : entry))
  );
};

/**
 * Finished, and finished after the request: either the list showed it running since, or it
 * changed after the request (it finished while the homepage was not polling). A start that
 * continues an already finished investigation is not recorded at all: its run is never reported in
 * progress and bumps `updated_at` when it starts, so it would look finished right away.
 */
export const hasFinishedSinceRequest = (
  { in_progress: inProgress, updated_at: updatedAt }: InvestigationSummary,
  { requestedAt, seenRunning }: RequestedInvestigation
): boolean => !inProgress && (seenRunning === true || Date.parse(updatedAt) > requestedAt);

/**
 * Forgets a requested investigation the user opened outside the homepage list, if its result is
 * there already. Opening it while it still runs does not count.
 */
export const clearRequestedInvestigationIfFinished = (
  basePath: string,
  investigation: InvestigationSummary
): void => {
  const request = getSnapshot(getRequestedInvestigationsStorageKey(basePath)).find(
    ({ id }) => id === investigation.id
  );
  if (request != null && hasFinishedSinceRequest(investigation, request)) {
    clearRequestedInvestigation(basePath, investigation.id);
  }
};

/** Forgets a requested investigation once the user has viewed its result. */
export const clearRequestedInvestigation = (basePath: string, id: string): void => {
  const key = getRequestedInvestigationsStorageKey(basePath);
  if (!getSnapshot(key).some((entry) => entry.id === id)) {
    return;
  }
  write(key, (entries) => entries.filter((entry) => entry.id !== id));
};

/** The investigations the user started in this space and browser and has not viewed yet. */
export const useRequestedInvestigations = (basePath: string): readonly RequestedInvestigation[] => {
  const key = getRequestedInvestigationsStorageKey(basePath);
  const getKeySnapshot = useCallback(() => getSnapshot(key), [key]);
  return useSyncExternalStore(subscribe, getKeySnapshot);
};
