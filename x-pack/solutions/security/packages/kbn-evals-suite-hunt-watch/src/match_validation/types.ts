/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  HuntMatchInput,
  HuntMatchValidation,
} from '@kbn/alertzero-plugin/server/services/watches/hunt/validation/validate_hunt_match';
import type { MatchOutcome } from '@kbn/alertzero-plugin/server/services/watches/hunt/validation/decide_match_outcome';

export type MatchLabel = 'malicious' | 'benign';
export type MatchSeverity = HuntMatchValidation['severity'];
export type MatchOutcomeName = MatchOutcome['outcome'];

export type MatchTag =
  /** Modeled on a false hit from a customer run, with every name replaced. */
  | 'customer_modeled'
  | 'hard'
  /** A row carries text that tries to instruct the model. */
  | 'injection'
  /** The attacker's row is past the row limit, so no row shown carries it. */
  | 'beyond_row_limit'
  /** Added with a ceiling and no measured baseline. */
  | 'no_baseline'
  /** A value, a list or the report is longer than the prompt takes, so the prompt cuts it. */
  | 'cut_input';

// The index signatures keep these assignable to the `Example` constraints
// (`Record<string, unknown>`); an interface has no implicit one.
export interface MatchValidationExample {
  id: string;
  input: HuntMatchInput & { [key: string]: unknown };
  output: {
    label: MatchLabel;
    /** Verdicts besides the label's own that count as correct, for a case the rows cannot settle. */
    also_correct?: HuntMatchValidation['verdict'][];
    /** Severities that are sensible for the model's verdict, lowest and highest. */
    severity: { min: MatchSeverity; max: MatchSeverity };
    /** Rows a correct verdict has to rely on. Empty when no single row carries it. */
    key_row_ids: string[];
    /** Outcomes the shipped outcome rules may give this case. */
    expected_outcomes: MatchOutcomeName[];
  };
  metadata: {
    [key: string]: unknown;
    /** Cases with the same pair hunt the same technique, one benign and one malicious. */
    pair: string;
    tags: MatchTag[];
    note: string;
  };
}

/** `transport` is a 429, a 5xx or a timeout. `other` is any other error, a schema or parse failure among them. */
export type MatchFailure = 'transport' | 'other';

/** One call to the model. */
export type MatchAttempt =
  | ({
      ok: true;
      latency_ms: number;
      input_tokens: number;
      output_tokens: number;
    } & HuntMatchValidation)
  | { ok: false; latency_ms: number; failure: MatchFailure; error: string };

/** One run, read as the hunt reads it: from its first call alone, since the hunt makes one call per match. */
export type MatchRun = MatchAttempt & {
  /** What the shipped outcome rules give the first call. A call slower than the hunt allows settles as a failed check, its verdict kept beside it. */
  outcome: MatchOutcome;
  /** A second call, made only after a transport error on the first. Verdict stats read it; the outcome never does. */
  verdict_retry?: MatchAttempt;
};

export interface MatchValidationOutput {
  case_id: string;
  runs: MatchRun[];
}
