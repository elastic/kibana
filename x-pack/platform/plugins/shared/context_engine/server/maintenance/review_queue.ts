/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  MAX_LISTED_REVIEW_ITEMS,
  type ListReviewItemsResponse,
  type ResolveReviewItemResponse,
  type ReviewItemCandidate,
  type ReviewItemOutcome,
  type ReviewItemOutcomeResponse,
  type ReviewItemStatus,
} from '../../common/http_api/review_items';
import {
  reviewItemInputSchema,
  type ReviewItemInput,
} from '../../common/step_types/resolve_review_item';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import {
  proposalAnchorFor,
  ProposalsError,
  type ProposalOutcome,
  type ProposalState,
  type ProposalsProvider,
  type ProposalsProviderContext,
} from '../proposals/provider';
import { toMaintenanceItem } from './gather';
import type { MaintenanceReader } from './reader';
import { isStale, liveItemsOf } from './review_items';

/** The AI index whose review items are read or resolved, as the user behind the request. */
export interface ReviewQueueContext extends ProposalsProviderContext {
  provider: ProposalsProvider;
  aiIndexId: string;
}

interface QueuedReview {
  proposal: ProposalState;
  input: ReviewItemInput;
}

const OUTCOMES: Readonly<Record<ProposalOutcome, ReviewItemOutcome>> = {
  pending: 'pending',
  deciding: 'resolving',
  succeeded: 'resolved',
  failed: 'failed',
  closed: 'closed',
};

const aiIndexOfInputSchema = lazySchema(() => z.object({ ai_index_id: z.string() }));

/** The changed value or conflict of the AI index a proposal carries; merges are not listed. */
const queuedReviewOf = (proposal: ProposalState, aiIndexId: string): QueuedReview | undefined => {
  const aiIndex = aiIndexOfInputSchema.safeParse(proposal.actionInput);
  const input = reviewItemInputSchema.safeParse(proposal.actionInput);
  return aiIndex.success &&
    input.success &&
    aiIndex.data.ai_index_id === aiIndexId &&
    input.data.kind !== 'merge'
    ? { proposal, input: input.data }
    : undefined;
};

const findQueuedReview = async (
  { provider, aiIndexId, spaceId, request }: ReviewQueueContext,
  reviewItemId: string
): Promise<QueuedReview | undefined> => {
  const proposal = await provider.get({
    spaceId,
    request,
    id: reviewItemId,
    conversationId: proposalAnchorFor(aiIndexId),
  });
  return proposal && queuedReviewOf(proposal, aiIndexId);
};

const candidateOf = (ki: DreamedKi): ReviewItemCandidate => {
  const { id, title, content } = toMaintenanceItem(ki);
  return {
    id,
    title,
    ...(content !== undefined && { content }),
    ...(typeof ki.updated_at === 'string' && { updated_at: ki.updated_at }),
  };
};

const statusOf = (outcome: ProposalOutcome, isOutdated: boolean): ReviewItemStatus => {
  if (outcome === 'deciding') {
    return 'resolving';
  }
  return isOutdated ? 'outdated' : 'pending';
};

/** The changed values and conflicts of an AI index that wait for a person, with the facts as stored now. */
export const listReviewItems = async (
  { provider, aiIndexId, spaceId, request }: ReviewQueueContext,
  reader: Pick<MaintenanceReader, 'latestByIds'>
): Promise<ListReviewItemsResponse> => {
  const pending = await provider.listPending({
    spaceId,
    request,
    conversationId: proposalAnchorFor(aiIndexId),
  });
  const queued = pending.flatMap((proposal) => queuedReviewOf(proposal, aiIndexId) ?? []);
  const listed = queued.slice(0, MAX_LISTED_REVIEW_ITEMS);
  const kis = await reader.latestByIds(
    listed.flatMap(({ input }) => [input.winner_id, ...input.loser_ids])
  );
  return {
    total: queued.length,
    items: listed.map(({ proposal, input }) => {
      const review = {
        winnerId: input.winner_id,
        loserIds: input.loser_ids,
        fingerprint: input.fingerprint,
      };
      const items = liveItemsOf(review, kis, spaceId);
      return {
        id: proposal.id,
        kind: input.kind === 'changed' ? 'changed' : 'conflict',
        reason: input.reason,
        status: statusOf(proposal.outcome, isStale(review, items)),
        suggested_id: input.winner_id,
        ...(input.content !== undefined && { suggested_content: input.content.join('') }),
        items: items.map(candidateOf),
      };
    }),
  };
};

/** Where a review item stands; undefined when the AI index has no such review item. */
export const getReviewItemOutcome = async (
  context: ReviewQueueContext,
  reviewItemId: string
): Promise<ReviewItemOutcomeResponse | undefined> => {
  const queued = await findQueuedReview(context, reviewItemId);
  if (!queued) {
    return undefined;
  }
  const { outcome, error } = queued.proposal;
  return { outcome: OUTCOMES[outcome], ...(error !== undefined && { error }) };
};

/**
 * Starts the change that keeps the picked fact of a review item. Picking the suggested fact
 * applies what maintenance proposed; picking another keeps that fact as written.
 */
export const resolveReviewItem = async (
  context: ReviewQueueContext,
  reviewItemId: string,
  keepId: string
): Promise<ResolveReviewItemResponse> => {
  const { provider, aiIndexId, spaceId, request } = context;
  const queued = await findQueuedReview(context, reviewItemId);
  if (!queued) {
    throw new ProposalsError(
      'not_found',
      `AI index '${aiIndexId}' has no review item '${reviewItemId}'`
    );
  }
  const { proposal, input } = queued;
  if (![input.winner_id, ...input.loser_ids].includes(keepId)) {
    throw new ProposalsError('invalid', 'keep_id must name one of the facts of the review item');
  }
  if (proposal.outcome !== 'pending') {
    throw new ProposalsError(
      'conflict',
      `Review item '${reviewItemId}' no longer waits for a decision`
    );
  }
  const isPicked =
    input.keep_id === undefined ? keepId === input.winner_id : keepId === input.keep_id;
  const id = isPicked
    ? reviewItemId
    : await provider.revise({
        spaceId,
        request,
        id: reviewItemId,
        actionInput: { keep_id: keepId },
      });
  await provider.approve({ spaceId, request, id });
  return { id };
};
