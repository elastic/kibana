/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * "Learned in": which piece of Nightshift work found a piece of knowledge, next to its Source
 * (where the information lives: github, pagerduty, rootly, elasticsearch...).
 *
 * - `investigation`: an investigation conversation (id = conversation id).
 * - `scan`: a server scan of a connected source, no LLM (id = scan id).
 * - `chat`: any other agent conversation a person steers (id = conversation id).
 *
 * People are not a kind: a team or service a person added has no `learned_in`, and the UI shows
 * "Added in Nightshift".
 */

export const LEARNED_IN_KINDS = ['investigation', 'scan', 'chat'] as const;
export type LearnedInKind = (typeof LEARNED_IN_KINDS)[number];

export interface LearnedIn {
  kind: LearnedInKind;
  /** The conversation id (investigation, chat) or the scan id (scan). */
  id: string;
  /** What a person reads, e.g. "GitHub scan · 9 Dec, 10:00:00" or the investigation's title. */
  label: string;
  /** When the work wrote it (ISO). */
  at: string;
  /** For a scan: the source it read (github, pagerduty, rootly...). Older records have none. */
  source?: string;
}

/** Whether a learned_in run created the record or page, or changed one that was already there. */
export type LearnedInChangeKind = 'created' | 'updated';

/**
 * One run's effect on a record or page. A run that created it and later changed it again stays
 * `created`, so "New" and "Updated" never count the same thing twice.
 */
export interface LearnedInChange extends LearnedIn {
  change: LearnedInChangeKind;
}

/** How many runs a record or page remembers; the oldest are dropped first. */
export const MAX_LEARNED_IN_CHANGES = 20;

/** The default label when nothing better is known cheaply. */
export const LEARNED_IN_DEFAULT_LABELS: Record<LearnedInKind, string> = {
  investigation: 'Investigation',
  scan: 'Scan',
  chat: 'Chat',
};

/**
 * "9 Dec, 10:00:00": when a scan ran (UTC), day plus time to the second so two scans the same
 * day stay distinct in Recent scans.
 */
export const learnedInWhen = (at: Date): string => {
  const day = at.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  const time = at.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  });
  return `${day}, ${time}`;
};

/** @deprecated Prefer {@link learnedInWhen}; kept for callers that only needed the day. */
export const learnedInDay = learnedInWhen;

/** "GitHub scan · 9 Dec, 10:00:00". */
export const scanLearnedInLabel = (connectorName: string, at: Date): string =>
  `${connectorName.trim() || 'Source'} scan · ${learnedInWhen(at)}`;

/** Connector name from a stored scan label ("Rootly scan · 9 Dec" → "Rootly"). */
export const scanConnectorNameFromLabel = (label: string): string =>
  label.replace(/\s+scan\s*·[\s\S]*$/i, '').trim() || 'Source';

/**
 * Prefer a fresh timestamped label for scans so Recent scans stay distinct even when the stored
 * label only had the day.
 */
export const displayLearnedInLabel = (learnedIn: Pick<LearnedIn, 'kind' | 'label' | 'at'>): string =>
  learnedIn.kind === 'scan'
    ? scanLearnedInLabel(scanConnectorNameFromLabel(learnedIn.label), new Date(learnedIn.at))
    : learnedIn.label;

const isKind = (value: unknown): value is LearnedInKind =>
  typeof value === 'string' && (LEARNED_IN_KINDS as readonly string[]).includes(value);

/** A stored value as a LearnedIn, or undefined when it is not one. */
export const toLearnedIn = (value: unknown): LearnedIn | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { kind, id, label, at, source } = value as Record<string, unknown>;
  if (!isKind(kind) || typeof id !== 'string' || !id || typeof at !== 'string') {
    return undefined;
  }
  return {
    kind,
    id,
    label: typeof label === 'string' && label ? label : LEARNED_IN_DEFAULT_LABELS[kind],
    at,
    ...(typeof source === 'string' && source ? { source } : {}),
  };
};

/** Stored changes, the ones that do not parse dropped. */
export const toLearnedInChanges = (value: unknown): LearnedInChange[] =>
  (Array.isArray(value) ? value : []).flatMap((entry) => {
    const learnedIn = toLearnedIn(entry);
    const change = (entry as { change?: unknown })?.change;
    return learnedIn && (change === 'created' || change === 'updated')
      ? [{ ...learnedIn, change }]
      : [];
  });

/**
 * Adds a run's change to the list: the same run again keeps `created` and moves to the end with
 * the new time. Newest last, capped.
 */
export const addLearnedInChange = (
  changes: readonly LearnedInChange[] | undefined,
  learnedIn: LearnedIn,
  change: LearnedInChangeKind,
  max: number = MAX_LEARNED_IN_CHANGES
): LearnedInChange[] => {
  const list = [...(changes ?? [])];
  const index = list.findIndex((entry) => entry.id === learnedIn.id);
  const previous = index >= 0 ? list.splice(index, 1)[0] : undefined;
  list.push({
    ...learnedIn,
    change: previous?.change === 'created' ? 'created' : change,
  });
  return list.slice(-max);
};

/** One run that produced entries, as the Learned in filter lists it. */
export interface LearnedInRun extends LearnedIn {
  /** Wiki entries, teams and services that carry this run. */
  count: number;
  counts: { wiki: number; teams: number; services: number };
  /** Of those, how many it created; the rest it updated. */
  created: number;
}

export interface ListLearnedInRunsResponse {
  runs: LearnedInRun[];
  /** Runs that matched before `limit` cut the list. */
  total: number;
}
