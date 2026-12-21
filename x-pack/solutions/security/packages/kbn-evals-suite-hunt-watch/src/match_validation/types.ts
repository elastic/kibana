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
  | 'no_baseline';

// The index signatures keep these assignable to the `Example` constraints
// (`Record<string, unknown>`); an interface has no implicit one.
export interface MatchValidationExample {
  id: string;
  input: HuntMatchInput & { [key: string]: unknown };
  output: {
    label: MatchLabel;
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
