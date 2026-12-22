/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import { CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW_ID } from '@kbn/workflows/managed';
import { z, lazySchema } from '@kbn/zod/v4';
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
const OUTDATED_RATIONALE =
  'One of the items changed after this was proposed. A newer proposal replaces it.';

const proposedItemsSchema = lazySchema(() =>
  z.object({
    winner_id: z.string(),
    loser_ids: z.array(z.string()),
    fingerprint: z.string(),
  })
);

const itemsKeyOf = (itemIds: readonly string[]): string => [...itemIds].sort().join('|');

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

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
  if (kind === 'lost_sources' || trigger === 'user_linked' || !proposed) {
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
  return {
    id: reviewProposalId(spaceId, aiIndexId, itemIds, fingerprint),
    conversationId: proposalAnchorFor(aiIndexId),
    title: reviewTitleOf(kind, items).slice(0, MAX_PROPOSAL_TITLE_LENGTH),
    comment: commentOf(reason, items, text.content),
    actionWorkflowId: CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW_ID,
    actionInput: {
      ai_index_id: aiIndexId,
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
    },
    ...(confidence !== undefined && { confidence }),
  };
};

const dismissOutdated = async (
  provider: Pick<ProposalsProvider, 'listPending' | 'dismiss'>,
  { aiIndexId, spaceId, request }: ProposalsProviderContext & { aiIndexId: string },
  current: readonly ActionProposal[]
): Promise<void> => {
  const fingerprints = new Map(
    current.flatMap(({ actionInput }) => {
      const { data } = proposedItemsSchema.safeParse(actionInput);
      return data
        ? [[itemsKeyOf([data.winner_id, ...data.loser_ids]), data.fingerprint] as const]
        : [];
    })
  );
  const pending = await provider.listPending({
    spaceId,
    request,
    conversationId: proposalAnchorFor(aiIndexId),
  });
  const failures: string[] = [];
  for (const { id, actionInput } of pending) {
    const { data } = proposedItemsSchema.safeParse(actionInput);
    const fingerprint = data && fingerprints.get(itemsKeyOf([data.winner_id, ...data.loser_ids]));
    if (fingerprint === undefined || fingerprint === data?.fingerprint) {
      continue;
    }
    try {
      await provider.dismiss({ spaceId, request, id, rationale: OUTDATED_RATIONALE });
    } catch (error) {
      failures.push(messageOf(error));
    }
  }
  if (failures.length > 0) {
    throw new Error(`${failures.length} were left open: ${failures[0]}`);
  }
};

/**
 * Puts each change left for a person up as a proposal, and closes the pending proposals a new one
 * replaces; a failure is logged and does not stop the others.
 */
export const proposeReviewItems = async (
  provider: Pick<ProposalsProvider, 'create' | 'listPending' | 'dismiss'>,
  context: ProposalsProviderContext & { aiIndexId: string; logger: Logger },
  held: readonly MaintenanceHeldChange[],
  kis: ReadonlyMap<string, DreamedKi>
): Promise<void> => {
  const { aiIndexId, spaceId, request, logger } = context;
  const proposals = held.flatMap(
    (heldChange) => reviewProposalOf(heldChange, kis, { aiIndexId, spaceId }) ?? []
  );
  const created: ActionProposal[] = [];
  const failures: string[] = [];
  for (const proposal of proposals) {
    try {
      if (await provider.create({ spaceId, request, proposal })) {
        created.push(proposal);
      }
    } catch (error) {
      failures.push(messageOf(error));
    }
  }
  if (failures.length > 0) {
    logger.warn(
      `Could not put ${failures.length} of ${proposals.length} changes left for review in AI index '${aiIndexId}' up as proposals: ${failures[0]}`
    );
  }
  if (created.length === 0) {
    return;
  }
  try {
    await dismissOutdated(provider, context, created);
  } catch (error) {
    logger.warn(
      `Could not close the outdated proposals of AI index '${aiIndexId}': ${messageOf(error)}`
    );
  }
};
