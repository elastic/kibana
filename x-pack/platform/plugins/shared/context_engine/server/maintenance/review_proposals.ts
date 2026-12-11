/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW_ID } from '@kbn/workflows/managed';
import type { ReviewItemInput } from '../../common/step_types/resolve_review_item';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import { shortHash } from '../dreaming/ids';
import { samePermissions } from '../dreaming/permissions';
import {
  MAX_PROPOSAL_COMMENT_LENGTH,
  MAX_PROPOSAL_TITLE_LENGTH,
  proposalAnchorFor,
  type ActionProposal,
  type ProposalsProvider,
  type ProposalsProviderContext,
} from '../proposals/provider';
import { isUserScoped, toMaintenanceItem } from './gather';
import type { MaintenanceHeldChange } from './resolve_changes';
import { contentPartsOf, fingerprintOf, reviewTitleOf } from './review_items';

const MAX_QUOTED_LENGTH = 1200;

/**
 * A proposal's id is unique across spaces, so the space is part of it. It changes when one of the
 * items does, so a change to them is proposed again.
 */
const reviewProposalId = (
  spaceId: string,
  aiIndexId: string,
  itemIds: readonly string[],
  fingerprint: string
): string =>
  `context-engine-review-${shortHash(spaceId, aiIndexId, ...[...itemIds].sort(), fingerprint)}`;

const quoted = (text: string = ''): string =>
  (text.length > MAX_QUOTED_LENGTH ? `${text.slice(0, MAX_QUOTED_LENGTH)}…` : text)
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

const commentOf = (
  reason: string,
  [winner, ...losers]: readonly DreamedKi[],
  proposedContent?: string
): string =>
  [
    reason,
    ...[winner, ...losers].flatMap((ki, position) => {
      const { id, title, content } = toMaintenanceItem(ki);
      return [`**${position === 0 ? 'Keep' : 'Remove'}:** ${title} (\`${id}\`)`, quoted(content)];
    }),
    ...(proposedContent !== undefined
      ? ['**The kept one would say:**', quoted(proposedContent)]
      : []),
  ]
    .join('\n\n')
    .slice(0, MAX_PROPOSAL_COMMENT_LENGTH);

/** The proposal for a change left for a person; undefined when a person could not decide it. */
export const reviewProposalOf = (
  { review, text }: MaintenanceHeldChange,
  kis: ReadonlyMap<string, DreamedKi>,
  { aiIndexId, spaceId }: { aiIndexId: string; spaceId: string }
): ActionProposal | undefined => {
  const { kind, trigger, confidence, reason, proposed } = review;
  if (kind === 'lost_sources' || !proposed) {
    return undefined;
  }
  const itemIds = [proposed.winner_id, ...proposed.loser_ids];
  const items = itemIds.flatMap((itemId) => kis.get(itemId) ?? []);
  if (
    items.length !== itemIds.length ||
    items.some(isUserScoped) ||
    !items.every(({ permissions }) => samePermissions(permissions, items[0].permissions))
  ) {
    return undefined;
  }
  const fingerprint = fingerprintOf(items);
  const reviewItem: ReviewItemInput = {
    kind,
    trigger,
    ...(confidence !== undefined && { confidence }),
    reason,
    winner_id: proposed.winner_id,
    loser_ids: [...proposed.loser_ids],
    ...(text.title !== undefined && { title: text.title }),
    ...(text.description !== undefined && { description: text.description }),
    ...(text.content !== undefined && { content: contentPartsOf(text.content) }),
    fingerprint,
  };
  return {
    id: reviewProposalId(spaceId, aiIndexId, itemIds, fingerprint),
    conversationId: proposalAnchorFor(aiIndexId),
    title: reviewTitleOf(kind, items).slice(0, MAX_PROPOSAL_TITLE_LENGTH),
    comment: commentOf(reason, items, text.content),
    actionWorkflowId: CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW_ID,
    actionInput: { ai_index_id: aiIndexId, ...reviewItem },
    ...(confidence !== undefined && { confidence }),
  };
};

/** Puts each change left for a person up as a proposal. Returns how many were not proposed before. */
export const proposeReviewItems = async (
  provider: ProposalsProvider,
  { aiIndexId, spaceId, request }: ProposalsProviderContext & { aiIndexId: string },
  held: readonly MaintenanceHeldChange[],
  kis: ReadonlyMap<string, DreamedKi>
): Promise<number> => {
  let created = 0;
  for (const heldChange of held) {
    const proposal = reviewProposalOf(heldChange, kis, { aiIndexId, spaceId });
    if (proposal && (await provider.create({ spaceId, request, proposal }))) {
      created++;
    }
  }
  return created;
};
