/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PendingProposal, ProposalsProvider } from '@kbn/context-engine-plugin/server';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import { ProposalAlreadyExistsError } from '@kbn/proposals-plugin/server';

const ORIGIN = 'context_engine';
const PENDING_PAGE_SIZE = 100;
const MAX_PENDING_PAGES = 10;

type ProposalsService = ReturnType<ProposalsPluginStart['getProposalsService']>;
type ProposalPrivileges = ReturnType<ProposalsPluginStart['getProposalPrivileges']>;

/** What the provider uses of the proposals plugin. */
export interface ProposalsApi {
  createProposal: ProposalsPluginStart['createProposal'];
  getProposalsService: () => Pick<ProposalsService, 'list' | 'releaseGate'>;
  getProposalPrivileges: () => Pick<ProposalPrivileges, 'assertCanRead' | 'assertCanManage'>;
}

/**
 * Creates a Context Engine proposals provider backed by the proposals plugin. A change is put up
 * as a gateless proposal, so nothing is parked on it: approving it runs its action workflow as
 * the approver.
 */
export const createProposalsProvider = (
  getProposals: () => Promise<ProposalsApi>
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
          origin: ORIGIN,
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

  async listPending({ conversationId, spaceId, request }) {
    const { getProposalPrivileges, getProposalsService } = await getProposals();
    await getProposalPrivileges().assertCanRead(request);
    const pending: PendingProposal[] = [];
    for (let page = 0; page < MAX_PENDING_PAGES; page++) {
      const { proposals, total } = await getProposalsService().list(
        {
          status: 'pending',
          conversationId,
          origin: ORIGIN,
          excludeSuperseded: true,
          excludeExpired: false,
          includeActionMetadata: false,
          order: 'newest',
          size: PENDING_PAGE_SIZE,
          from: page * PENDING_PAGE_SIZE,
        },
        spaceId,
        request
      );
      pending.push(...proposals.map(({ id, actionInput = {} }) => ({ id, actionInput })));
      if ((page + 1) * PENDING_PAGE_SIZE >= total) {
        break;
      }
    }
    return pending;
  },

  async dismiss({ id, rationale, spaceId, request }) {
    const { getProposalPrivileges, getProposalsService } = await getProposals();
    await getProposalPrivileges().assertCanManage(request);
    await getProposalsService().releaseGate(id, {
      approved: false,
      dismissReason: 'other',
      rationale,
      spaceId,
      request,
    });
  },
});
