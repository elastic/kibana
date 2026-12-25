/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntUnlinkedMatchValidation } from '@kbn/alertzero-common';
import { HUNT_MATCH_MAX_ROWS } from './validate_hunt_match';
import type { HuntMatchInput, HuntMatchValidation } from './validate_hunt_match';

type MatchVerdict = NonNullable<HuntUnlinkedMatchValidation['verdict']>;
type MatchSeverity = HuntUnlinkedMatchValidation['severity'];
type ReasonCode = HuntUnlinkedMatchValidation['reason_code'];

export type MatchOutcomeInput = {
  callFailed: boolean;
  rowLimitReached: boolean;
  rowsMatched: number;
  rowsShown: number;
} & (
  | { verdict?: undefined; severity?: undefined }
  | { verdict: MatchVerdict; severity: MatchSeverity }
);

export type MatchOutcome = Omit<HuntUnlinkedMatchValidation, 'reason'>;

const needsReview = (reasonCode: ReasonCode, verdict?: MatchVerdict): MatchOutcome => ({
  outcome: 'needs_review',
  severity: 'low',
  reason_code: reasonCode,
  ...(verdict ? { verdict } : {}),
});

/** Settles a match's outcome by the first rule that applies; no call was made when `callFailed` is false and `verdict` is unset. */
export const decideMatchOutcome = (input: MatchOutcomeInput): MatchOutcome => {
  const { callFailed, rowLimitReached, rowsMatched, rowsShown } = input;
  const callMade = callFailed || input.verdict !== undefined;
  if (!callMade && !rowLimitReached) {
    return needsReview('not_validated');
  }
  if (callFailed) {
    return needsReview('check_failed');
  }
  if (rowLimitReached || rowsMatched > rowsShown) {
    return needsReview('row_limit', input.verdict);
  }
  if (input.verdict === 'needs_more_work') {
    return {
      outcome: 'suspected',
      severity: input.severity,
      reason_code: 'attack',
      verdict: input.verdict,
    };
  }
  if (input.verdict === 'not_important') {
    return needsReview('read_as_routine', input.verdict);
  }
  return needsReview('inconclusive', input.verdict);
};

/** Settles the outcome of a match's input, reading the model's answer when the call returned one. */
export const decideInputOutcome = ({
  input,
  rowsMatched,
  callFailed,
  answer,
}: {
  input: HuntMatchInput;
  rowsMatched: number;
  callFailed: boolean;
  answer?: Pick<HuntMatchValidation, 'verdict' | 'severity'>;
}): MatchOutcome => {
  const rows = {
    callFailed,
    rowLimitReached: input.row_limit_reached,
    rowsMatched,
    rowsShown: Math.min(input.rows.length, HUNT_MATCH_MAX_ROWS),
  };
  return answer
    ? decideMatchOutcome({ ...rows, verdict: answer.verdict, severity: answer.severity })
    : decideMatchOutcome(rows);
};
