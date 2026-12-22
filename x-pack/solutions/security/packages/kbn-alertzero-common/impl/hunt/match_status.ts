/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntResult } from '../schemas/hunt/hunt_result';

export type FindingMatchStatus = 'confirmed' | 'needs_review';

/** Whether a behavior's execution matched rows that nothing ties to the report. */
export const isUnlinkedExecution = (
  execution: { inconclusive_reason?: string } | undefined
): boolean => execution?.inconclusive_reason === 'unlinked_to_report';

/** Whether a finding's hunt confirmed a hit, or only matched rows nothing ties to the report. */
export const findingMatchStatus = (huntResult: HuntResult): FindingMatchStatus | undefined => {
  if (huntResult.has_confirmed_hit) {
    return 'confirmed';
  }
  const hasMatch = (huntResult.tier2?.behaviors ?? []).some(({ execution }) =>
    isUnlinkedExecution(execution)
  );
  return hasMatch ? 'needs_review' : undefined;
};
