/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationSummary } from './investigation';

/**
 * How an investigation whose latest run did not succeed reads to a user. `incomplete`: the agent
 * recorded some output before it stopped, so that output is shown but cannot be trusted as whole.
 * `failed`: it recorded nothing. A proposed action still waiting for a decision counts as output:
 * the agent proposes during its round, before its findings are recorded, and the proposal must stay
 * reachable to be decided.
 */
export type InvestigationFailure = 'failed' | 'incomplete';

/** The failure to show for an investigation, or undefined when its latest run did not fail. */
export const getInvestigationFailure = ({
  last_run_status: lastRunStatus,
  metadata,
  impact,
  pending_proposal_count: pendingProposalCount,
}: Pick<
  InvestigationSummary,
  'last_run_status' | 'metadata' | 'impact' | 'pending_proposal_count'
>): InvestigationFailure | undefined => {
  if (!lastRunStatus) {
    return undefined;
  }
  const hasOutput = Boolean(
    metadata.summary?.trim() ||
    metadata.verdict?.trim() ||
    impact ||
    (pendingProposalCount ?? 0) > 0
  );
  return hasOutput ? 'incomplete' : 'failed';
};
