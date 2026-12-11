/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ProposalsProvider } from '@kbn/context-engine-plugin/server';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import { ProposalAlreadyExistsError } from '@kbn/proposals-plugin/server';

/**
 * Creates a Context Engine proposals provider backed by the proposals plugin. A change is put up
 * as a gateless proposal, so nothing is parked on it: approving it runs its action workflow as
 * the approver.
 */
export const createProposalsProvider = (
  getProposals: () => Promise<ProposalsPluginStart>
): ProposalsProvider => ({
  async create({ proposal, spaceId, request }) {
    const { createProposal } = await getProposals();
    const { id, conversationId, title, comment, actionWorkflowId, actionInput, confidence } =
      proposal;
    try {
      await createProposal({
        request,
        spaceId,
        conversationId,
        proposal: {
          gate: 'none',
          origin: 'context_engine',
          id,
          title,
          comment,
          actionWorkflowId,
          actionInput,
          ...(confidence !== undefined && { confidence }),
        },
      });
      return true;
    } catch (error) {
      if (error instanceof ProposalAlreadyExistsError) {
        return false;
      }
      throw error;
    }
  },
});
