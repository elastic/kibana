/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Severity } from '@kbn/significant-events-schema';
import type { TriagerAnswer } from './detection_triager_answer';

/**
 * Why a case got the template instead of the triager's answer. The triage step stores it as the
 * signal's `data.triage.outcome_reason`.
 * - `budget`: no call left in the run or the day, or no time left to finish one before the deadline.
 * - `mode`: the settings turn the triager off.
 * - `circuit_open`: recent calls failed, so the space waits before asking again.
 * - `timeout`: the call outlasted the timeout.
 * - `agent_error`: the run failed or was interrupted.
 * - `invalid_answer`: the answer did not hold against the case, or a case it joins fell back.
 * - `daily_cap`: the strategy has opened its daily limit of new events.
 */
export const FALLBACK_REASONS = [
  'budget',
  'mode',
  'circuit_open',
  'timeout',
  'agent_error',
  'invalid_answer',
  'daily_cap',
] as const;

export type FallbackReason = (typeof FALLBACK_REASONS)[number];

/** `triager` asks the triager; `template` writes every case without a model. */
export const TRIAGER_MODES = ['triager', 'template'] as const;

export type TriagerMode = (typeof TRIAGER_MODES)[number];

/** The title and summary written without a model. */
export interface TemplateAnswer {
  title: string;
  summary: string;
  severity: Severity;
}

/**
 * What the triage step takes for one case. Exactly one of `answer` and `template` is set: `answer`
 * is the validated triager answer, `template` is the text written without a model, and `reason`
 * says why. `reason` is `daily_cap` when the strategy's daily limit of new events stopped the case.
 */
export interface TriagerResult {
  /** The case's `detection_id`. */
  caseId: string;
  answer?: TriagerAnswer;
  template?: TemplateAnswer;
  /** The case's severity: the answer's, or the template's. */
  severity: Severity;
  /** Why the template decided; absent when the triager's answer was used. */
  reason?: FallbackReason;
}
