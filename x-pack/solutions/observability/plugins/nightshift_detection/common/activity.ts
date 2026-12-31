/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Every step of a run that records activity, in run order. `rules`, `generate` and `write` record
 * today, and `cap` records the evidence a case lost to the query cap and the new events a
 * strategy's daily cap stopped (`new_event_cap`); `triager` records the triager's answers and the
 * cases that got the template (`template_fallback`). Each later step records its own entries from
 * the PR that builds it.
 */
export const ACTIVITY_STEPS = [
  'rules',
  'generate',
  'compare',
  'identity',
  'join',
  'triager',
  'severity',
  'cap',
  'lifecycle',
  'write',
  'maintenance',
] as const;

/** A step of a run; clients should tolerate steps added later. */
export type ActivityStep = (typeof ACTIVITY_STEPS)[number];

/** What the triager was asked and answered, filled by the triager's PR. */
export interface ActivityTriager {
  case_kind: string;
  instructions_version?: string;
  shipped_instructions_version?: string;
  /** The validated answer. Stored, never searched. */
  answer: Record<string, unknown>;
  corrections: string[];
}

/** What a call to a model cost; `usd` is absent when the model has no known price. */
export interface ActivityCost {
  model: string;
  prompt_tokens: number;
  cached_tokens: number;
  completion_tokens: number;
  usd?: number;
}

/** What a step records: one decision of a run, in words for people. */
export interface ActivityRecord {
  step: ActivityStep;
  /** The decision within the step, such as `covered` or `created`. */
  action: string;
  message: string;
  strategy?: string;
  signal_group_hash?: string;
  event_id?: string;
  rule_id?: string;
  /** The window a strategy covered, `[from, to)` in epoch milliseconds. */
  window?: { from: number; to: number };
  /** How many items the decision is about: readings generated, signals stored or dropped. */
  count?: number;
  notes?: string[];
  triager?: ActivityTriager;
  cost?: ActivityCost;
}

/** One stored entry of the activity log. */
export interface ActivityEntry extends ActivityRecord {
  '@timestamp': string;
  space_id: string;
  run_id: string;
  /** Order within the run, set by the recorder, so the order does not rest on timestamps. */
  sequence: number;
}
