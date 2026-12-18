/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ProposalOutcome,
  ProposalState,
  ProposalsProvider,
} from '@kbn/context-engine-plugin/server';
import { ProposalsError } from '@kbn/context-engine-plugin/server';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import {
  ProposalAlreadyExistsError,
  ProposalConflictError,
  ProposalForbiddenError,
  ProposalNotFoundError,
} from '@kbn/proposals-plugin/server';

const ORIGIN = 'context_engine';
const PENDING_PAGE_SIZE = 100;
const MAX_PENDING_PAGES = 10;

type ProposalsService = ReturnType<ProposalsPluginStart['getProposalsService']>;
type ProposalPrivileges = ReturnType<ProposalsPluginStart['getProposalPrivileges']>;
type Proposal = Awaited<ReturnType<ProposalsService['list']>>['proposals'][number];

/** What the provider uses of the proposals plugin. */
export interface ProposalsApi {
  createProposal: ProposalsPluginStart['createProposal'];
  getProposalsService: () => Pick<ProposalsService, 'list' | 'get' | 'revise' | 'releaseGate'>;
  getProposalPrivileges: () => Pick<ProposalPrivileges, 'assertCanRead' | 'assertCanManage'>;
}

const outcomeOf = ({
  status,
  decision,
  gateReleasedAt,
}: Pick<Proposal, 'status' | 'decision' | 'gateReleasedAt'>): ProposalOutcome => {
  if (status === 'succeeded' || status === 'failed') {
    return status;
  }
  if (status === 'executing') {
    return 'deciding';
  }
  if (status !== 'pending') {
    return 'closed';
  }
  return decision !== undefined || gateReleasedAt !== undefined ? 'deciding' : 'pending';
};

const toState = (proposal: Proposal): ProposalState => ({
  id: proposal.id,
  actionInput: proposal.actionInput ?? {},
  outcome: outcomeOf(proposal),
  ...(proposal.executionError !== undefined && { error: proposal.executionError }),
});

/** Runs a proposals operation, and throws what it refused as an error Context Engine recognises. */
const orRefused = async <T>(run: () => Promise<T>): Promise<T> => {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ProposalForbiddenError) {
      throw new ProposalsError('forbidden', error.message);
    }
    if (error instanceof ProposalNotFoundError) {
      throw new ProposalsError('not_found', error.message);
    }
    if (error instanceof ProposalConflictError) {
      throw new ProposalsError('conflict', error.message);
    }
    throw error;
  }
};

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
    await orRefused(() => getProposalPrivileges().assertCanRead(request));
    const pending: ProposalState[] = [];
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
      pending.push(...proposals.map(toState));
      if ((page + 1) * PENDING_PAGE_SIZE >= total) {
        break;
      }
    }
    return pending;
  },

  async get({ id, conversationId, spaceId, request }) {
    const { getProposalPrivileges, getProposalsService } = await getProposals();
    await orRefused(() => getProposalPrivileges().assertCanRead(request));
    try {
      const proposal = await getProposalsService().get(id, spaceId, request);
      return proposal.origin === ORIGIN && proposal.conversationId === conversationId
        ? toState(proposal)
        : undefined;
    } catch (error) {
      if (error instanceof ProposalNotFoundError) {
        return undefined;
      }
      throw error;
    }
  },

  async revise({ id, actionInput, spaceId, request }) {
    const { getProposalPrivileges, getProposalsService } = await getProposals();
    await orRefused(() => getProposalPrivileges().assertCanManage(request));
    const { proposalId } = await orRefused(() =>
      getProposalsService().revise({ id, actionInput }, spaceId, request)
    );
    return proposalId;
  },

  async approve({ id, spaceId, request }) {
    const { getProposalPrivileges, getProposalsService } = await getProposals();
    await orRefused(() => getProposalPrivileges().assertCanManage(request));
    await orRefused(() =>
      getProposalsService().releaseGate(id, { approved: true, spaceId, request, fastResume: true })
    );
  },

  async dismiss({ id, rationale, spaceId, request }) {
    const { getProposalPrivileges, getProposalsService } = await getProposals();
    await orRefused(() => getProposalPrivileges().assertCanManage(request));
    await orRefused(() =>
      getProposalsService().releaseGate(id, {
        approved: false,
        dismissReason: 'other',
        rationale,
        spaceId,
        request,
      })
    );
  },
});
