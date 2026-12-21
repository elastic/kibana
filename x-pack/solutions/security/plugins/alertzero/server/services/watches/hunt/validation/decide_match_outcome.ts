/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntUnlinkedMatchValidation } from '@kbn/alertzero-common';

type MatchVerdict = NonNullable<HuntUnlinkedMatchValidation['verdict']>;
type MatchSeverity = HuntUnlinkedMatchValidation['severity'];
type ReasonCode = HuntUnlinkedMatchValidation['reason_code'];

export type MatchOutcomeInput = {
  budgetSpent: boolean;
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
