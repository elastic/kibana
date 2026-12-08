/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KeepCurrent, Observation } from '.';

/** Last agreement up to this many days ago is current. One place, so the numbers are easy to tune. */
export const CURRENT_DAYS = 30;
/** Up to this many days is ageing; after that the value is out of date. */
export const AGEING_DAYS = 90;
/** A "Keep current" answer hides a disagreement from that source for this long. */
export const KEEP_CURRENT_DAYS = 90;

export type Freshness = 'current' | 'ageing' | 'out_of_date' | 'differs' | 'not_seen';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface FreshnessInput {
  /** The accepted value; a list for fields that hold several. */
  value: string | readonly string[] | undefined;
  /** The latest observation of the field. */
  observation?: Observation;
  keep_current?: readonly KeepCurrent[];
}

export interface FreshnessResult {
  state: Freshness;
  /** The observation the state rests on. */
  basis?: Observation;
  /** Set for `differs`: the value the latest observation reports. */
  differing_value?: string;
}

const agrees = (value: FreshnessInput['value'], observed: string) =>
  Array.isArray(value) ? value.includes(observed) : value === observed;

const time = (iso: string) => Date.parse(iso);

/**
 * How current a field is, from the latest thing a source reported. `differs` when it reports
 * another value (unless Keep current silenced it); otherwise by the age of the observation.
 */
export const freshness = (field: FreshnessInput, now: Date = new Date()): FreshnessResult => {
  const latest = field.observation;
  const silenced =
    latest !== undefined &&
    (field.keep_current ?? []).some(
      (kept) =>
        kept.source === latest.source &&
        kept.value === latest.value &&
        time(kept.until) > now.getTime()
    );
  if (!latest || silenced) {
    return { state: 'not_seen' };
  }
  if (!agrees(field.value, latest.value)) {
    return { state: 'differs', basis: latest, differing_value: latest.value };
  }
  const days = (now.getTime() - time(latest.seen_at)) / DAY_MS;
  return {
    state: days <= CURRENT_DAYS ? 'current' : days <= AGEING_DAYS ? 'ageing' : 'out_of_date',
    basis: latest,
  };
};
