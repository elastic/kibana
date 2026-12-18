/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { EDITED_AT_ATTRIBUTE, EDITED_BY_ATTRIBUTE } from '../../common/dreaming';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import type { KiWriter } from '../ai_indices/ki_revision';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import { samePermissions } from '../dreaming/permissions';
import { applyMaintenanceGroups } from './apply_maintenance';
import { isUserScoped } from './gather';
import { readLinks } from './links';
import type { MaintenanceReader } from './reader';
import { decidedGroup, type MaintenanceGroup, type MaintenanceText } from './resolve_changes';
import { isStale, liveItemsOf, type ReviewItem } from './review_items';

export interface ApplyReviewDecisionParams {
  esClient: ElasticsearchClient;
  reader: Pick<MaintenanceReader, 'latestByIds' | 'citing'>;
  aiIndexId: string;
  dest: AiIndexDest;
  spaceId: string;
  writer: KiWriter;
  abortSignal?: AbortSignal;
}

export type ReviewDecisionResult =
  | { status: 'resolved'; keptId: string; tombstonedIds: string[] }
  | { status: 'stale' | 'invalid' | 'failed'; reason: string };

const problemWith = (reviewItem: ReviewItem, items: readonly DreamedKi[]): string | undefined => {
  if (items.length !== reviewItem.loserIds.length + 1) {
    return 'one of its items no longer exists';
  }
  if (items.some(isUserScoped)) {
    return 'one of its items belongs to one user';
  }
  if (!items.every(({ permissions }) => samePermissions(permissions, items[0].permissions))) {
    return 'its items have different permissions';
  }
  if (isStale(reviewItem, items)) {
    return 'one of its items changed after the change was proposed';
  }
  return undefined;
};

/** The text the kept item takes in from the others; undefined when it only supersedes them. */
const textOf = (
  { kind, text, winnerId }: ReviewItem,
  keepId: string | undefined
): MaintenanceText | undefined => {
  if (keepId !== undefined && keepId !== winnerId) {
    return kind === 'merge' ? {} : undefined;
  }
  return kind === 'merge' || text.content !== undefined ? text : undefined;
};

/** Marks the kept item as edited by a person, so automation leaves the decision alone. */
const asPersonEdit = (group: MaintenanceGroup, writer: KiWriter): MaintenanceGroup => {
  const editedAt = new Date().toISOString();
  return {
    ...group,
    writes: group.writes.map(({ id, build }) => ({
      id,
      build: (current) => {
        const built = build(current) as DreamedKi | undefined;
        return (
          built && {
            ...built,
            attributes: {
              ...built.attributes,
              [EDITED_BY_ATTRIBUTE]: writer.uri,
              [EDITED_AT_ATTRIBUTE]: editedAt,
            },
          }
        );
      },
    })),
  };
};

/**
 * Applies what a person decided for a review item. Without `keepId`, or with the winner as
 * `keepId`, the proposed change is applied; with another item, that item is kept as written and
 * the others are tombstoned.
 */
export const applyReviewDecision = async (
  { esClient, reader, aiIndexId, dest, spaceId, writer, abortSignal }: ApplyReviewDecisionParams,
  reviewItem: ReviewItem,
  keepId?: string
): Promise<ReviewDecisionResult> => {
  const itemIds = [reviewItem.winnerId, ...reviewItem.loserIds];
  const keptId = keepId ?? reviewItem.winnerId;
  if (!itemIds.includes(keptId)) {
    return { status: 'invalid', reason: 'keep_id must name one of its items' };
  }
  const kis = await reader.latestByIds(itemIds);
  const items = liveItemsOf(reviewItem, kis, spaceId);
  const kept = items.find((item) => item.id === keptId);
  const problem = problemWith(reviewItem, items);
  if (problem || !kept) {
    return { status: 'stale', reason: problem ?? 'one of its items no longer exists' };
  }

  const replaced = items.filter((item) => item.id !== keptId);
  const links = await readLinks(reader, itemIds, kis);
  if (replaced.some(({ id }) => (links.get(id) ?? []).some(isUserScoped))) {
    return {
      status: 'stale',
      reason: 'a relationship that belongs to one user links an item to remove',
    };
  }

  const group = decidedGroup({
    item: `review of ${itemIds.join(', ')}`,
    kept,
    replaced,
    text: textOf(reviewItem, keepId),
    reason: `Decided in review: ${reviewItem.reason}`,
    kis,
    links,
    spaceId,
  });
  const { tombstoned, rejected } = await applyMaintenanceGroups(
    {
      esClient,
      aiIndexId,
      dest,
      writer,
      spaceId,
      memoryPermissions: new Map(),
      audience: { permissions: kept.permissions },
      personDecided: true,
      abortSignal,
    },
    [asPersonEdit(group, writer)]
  );
  if (rejected.length > 0) {
    return {
      status: 'failed',
      reason: rejected.map(({ item, reason }) => `${item}: ${reason}`).join('; '),
    };
  }
  return { status: 'resolved', keptId: kept.id, tombstonedIds: tombstoned };
};
