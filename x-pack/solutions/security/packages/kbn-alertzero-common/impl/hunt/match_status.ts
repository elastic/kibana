/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntResult } from '../schemas/hunt/hunt_result';

export type FindingMatchStatus = 'confirmed' | 'suspected' | 'needs_review';

/** Whether a behavior's execution matched rows that nothing ties to the report. */
export const isUnlinkedExecution = (
  execution: { inconclusive_reason?: string } | undefined
): boolean => execution?.inconclusive_reason === 'unlinked_to_report';

/** Whether a finding's hunt confirmed a hit, or only matched rows nothing ties to the report. */
export const findingMatchStatus = (huntResult: HuntResult): FindingMatchStatus | undefined => {
  if (huntResult.has_confirmed_hit) {
    return 'confirmed';
  }
  const matches = (huntResult.tier2?.behaviors ?? []).filter(({ execution }) =>
    isUnlinkedExecution(execution)
  );
  if (matches.some(({ unlinked_match: match }) => match?.validation?.outcome === 'suspected')) {
    return 'suspected';
  }
  return matches.length > 0 ? 'needs_review' : undefined;
};

/** Whether a status names a match that nothing has confirmed, whatever a model made of it. */
export const isUnconfirmedStatus = (
  status: FindingMatchStatus | undefined
): status is Exclude<FindingMatchStatus, 'confirmed'> =>
  status === 'needs_review' || status === 'suspected';
