/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { TRAIL_NODE_UNAVAILABLE_REASONS } from '@kbn/alertzero-common';
import type { Proposal } from '@kbn/proposals-common';
import { ProposalLookupTruncatedError } from '@kbn/proposals-plugin/server';
import type { ProposalRecord, ProposalSummary } from '../build_trail';

const toAlertIds = (actionInput: Proposal['actionInput']): string[] => {
  const alertIds = actionInput?.alertIds;
  return Array.isArray(alertIds) && alertIds.every((id): id is string => typeof id === 'string')
    ? alertIds
    : [];
};

const toProposalSummary = (proposal: Proposal): ProposalSummary => ({
  id: proposal.id,
  rootProposalId: proposal.rootProposalId,
  revision: proposal.revision,
  status: proposal.status,
  decision: proposal.decision,
  category: proposal.category,
  confidence: proposal.confidence,
  expiresAt: proposal.expiresAt,
  actionWorkflowId: proposal.actionWorkflowId,
  workflowExecutionId: proposal.workflowExecutionId,
  conversationId: proposal.conversationId,
  alertIds: toAlertIds(proposal.actionInput),
});

/**
 * Reads the latest revision of each proposal chain, keyed by the id in the alert's
 * `az:proposal:<id>` tag (the chain's root id). An id with no record is left out of the map: the
 * review creates the proposal, so `buildTrail` reads that as "not created yet". A lookup that fails,
 * including `ProposalLookupTruncatedError`, marks every requested id `unavailable` instead.
 */
export const readProposals = async (
  getLatestRevisions: (rootIds: string[], spaceId: string) => Promise<Map<string, Proposal>>,
  rootProposalIds: string[],
  spaceId: string,
  logger: Logger
): Promise<Map<string, ProposalRecord>> => {
  const records = new Map<string, ProposalRecord>();
  const ids = [...new Set(rootProposalIds)];
  if (ids.length === 0) return records;

  let latest: Map<string, Proposal>;
  try {
    latest = await getLatestRevisions(ids, spaceId);
  } catch (error) {
    logger.warn(`Trail: could not read ${ids.length} proposal(s): ${error}`);
    const reason =
      error instanceof ProposalLookupTruncatedError
        ? TRAIL_NODE_UNAVAILABLE_REASONS.proposalsTruncated
        : TRAIL_NODE_UNAVAILABLE_REASONS.proposalsUnreadable;
    for (const id of ids) records.set(id, { status: 'unavailable', reason });
    return records;
  }

  for (const id of ids) {
    const proposal = latest.get(id);
    if (proposal) records.set(id, { status: 'ok', proposal: toProposalSummary(proposal) });
  }
  return records;
};
