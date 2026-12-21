/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntUnlinkedMatchValidation } from '@kbn/alertzero-common';
import type { HuntCoordinatorCoreResult } from '../hunt_coordinator';

/** The model's words on every validation here. Only the card and the stored finding may hold them. */
export const MATCH_REASON_SENTINEL = 'reason-sentinel-5b2e9c';

/** Rows a model read in full: under the row limit, as a Suspected hit must be. */
export const VALIDATED_ROW_COUNT = 3;

export const suspectedAt = (
  severity: HuntUnlinkedMatchValidation['severity']
): HuntUnlinkedMatchValidation => ({
  outcome: 'suspected',
  severity,
  reason_code: 'attack',
  verdict: 'needs_more_work',
  reason: MATCH_REASON_SENTINEL,
});

export const READ_AS_ROUTINE: HuntUnlinkedMatchValidation = {
  outcome: 'needs_review',
  severity: 'low',
  reason_code: 'read_as_routine',
  verdict: 'not_important',
  reason: MATCH_REASON_SENTINEL,
};

const outcomeLabel = ({ outcome, severity }: HuntUnlinkedMatchValidation): string =>
  outcome === 'suspected' ? `Suspected hit, ${severity}` : 'Needs review';

/**
 * The run with a model's read on every match, each under the row limit. Each match's gap detail
 * names the outcome, so a surface that printed the detail would differ between outcomes.
 */
export const withValidatedMatches = (
  result: HuntCoordinatorCoreResult,
  validation: HuntUnlinkedMatchValidation
): HuntCoordinatorCoreResult => {
  if (!result.tier2) {
    return result;
  }
  const isMatch = (inconclusiveReason?: string) => inconclusiveReason === 'unlinked_to_report';
  return {
    ...result,
    tier2: {
      ...result.tier2,
      behaviors: result.tier2.behaviors.map((behavior) =>
        behavior.execution && isMatch(behavior.execution.inconclusive_reason)
          ? {
              ...behavior,
              execution: {
                ...behavior.execution,
                row_count: VALIDATED_ROW_COUNT,
                row_limit_reached: false,
              },
              unlinked_match: { ...behavior.unlinked_match, validation },
            }
          : behavior
      ),
      incomplete: (result.tier2.incomplete ?? []).map((gap) =>
        isMatch(gap.reason)
          ? {
              ...gap,
              detail: `${outcomeLabel(validation)}: the query for ${gap.technique_id} matched ${VALIDATED_ROW_COUNT} rows.`,
            }
          : gap
      ),
    },
  };
};
