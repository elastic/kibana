/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntUnlinkedMatchValidation } from '../schemas/components/hunt.gen';
import type { HuntResult } from '../schemas/hunt/hunt_result';

export type FindingMatchStatus = 'confirmed' | 'suspected' | 'needs_review';

/** Whether a behavior's execution matched rows that nothing ties to the report. */
export const isUnlinkedExecution = (
  execution: { inconclusive_reason?: string } | undefined
): boolean => execution?.inconclusive_reason === 'unlinked_to_report';

interface MatchBehavior {
  execution?: { inconclusive_reason?: string };
  unlinked_match?: { validation?: HuntUnlinkedMatchValidation };
}

/** What a model made of a finding's match: a Suspected hit when any match is one, else the first read. */
export const findingMatchValidation = ({
  tier2,
}: {
  tier2?: { behaviors: readonly MatchBehavior[] };
}): HuntUnlinkedMatchValidation | undefined => {
  const validations = (tier2?.behaviors ?? []).flatMap(({ execution, unlinked_match: match }) =>
    isUnlinkedExecution(execution) && match?.validation ? [match.validation] : []
  );
  return validations.find(({ outcome }) => outcome === 'suspected') ?? validations[0];
};

/** Whether a finding's hunt confirmed a hit, or only matched rows nothing ties to the report. */
export const findingMatchStatus = (huntResult: HuntResult): FindingMatchStatus | undefined => {
  if (huntResult.has_confirmed_hit) {
    return 'confirmed';
  }
  if (findingMatchValidation(huntResult)?.outcome === 'suspected') {
    return 'suspected';
  }
  const hasMatch = (huntResult.tier2?.behaviors ?? []).some(({ execution }) =>
    isUnlinkedExecution(execution)
  );
  return hasMatch ? 'needs_review' : undefined;
};

/** Whether a status names a match that nothing has confirmed, whatever a model made of it. */
export const isUnconfirmedStatus = (
  status: FindingMatchStatus | undefined
): status is Exclude<FindingMatchStatus, 'confirmed'> =>
  status === 'needs_review' || status === 'suspected';
