/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pLimit from 'p-limit';
import type { ElasticsearchClient } from '@kbn/core/server';
import { EDITED_AT_ATTRIBUTE, EDITED_BY_ATTRIBUTE } from '../../common/dreaming';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import type {
  ReviewItemResolution,
  ReviewItemResolutionResult,
} from '../../common/http_api/review_items';
import { isKiDeleted, type KiWriter } from '../ai_indices/ki_revision';
import { softDeleteKi } from '../ai_indices/ki_write';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import { isVisibleInSpace, samePermissions } from '../dreaming/permissions';
import { applyMaintenanceGroups } from './apply_maintenance';
import { isUserScoped } from './gather';
import { readLinks } from './links';
import type { MaintenanceReader } from './reader';
import { decidedGroup, type MaintenanceGroup, type MaintenanceText } from './resolve_changes';
import { isStale, liveItemsOf, parseReviewItem, type StoredReviewItem } from './review_items';

const RESOLVE_CONCURRENCY = 20;

export interface ResolveReviewItemsParams {
  esClient: ElasticsearchClient;
  reader: Pick<MaintenanceReader, 'latestByIds' | 'citing'>;
  aiIndexId: string;
  dest: AiIndexDest;
  spaceId: string;
  writer: KiWriter;
  abortSignal?: AbortSignal;
}

const problemWith = (
  stored: StoredReviewItem,
  items: readonly DreamedKi[],
  { decision }: ReviewItemResolution
): string | undefined => {
  if (items.length !== stored.loserIds.length + 1) {
    return 'one of its items no longer exists';
  }
  if (items.some(isUserScoped)) {
    return 'one of its items belongs to one user';
  }
  if (!items.every(({ permissions }) => samePermissions(permissions, items[0].permissions))) {
    return 'its items have different permissions';
  }
  if (decision === 'accept' && isStale(stored, items)) {
    return 'one of its items changed after the change was proposed';
  }
  return undefined;
};

/** The text the kept item takes in from the others; undefined when it only supersedes them. */
const textOf = (
  { kind, text }: StoredReviewItem,
  { decision }: ReviewItemResolution
): MaintenanceText | undefined => {
  if (decision === 'keep') {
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

const resolveReviewItem = async (
  { esClient, reader, aiIndexId, dest, spaceId, writer, abortSignal }: ResolveReviewItemsParams,
  resolution: ReviewItemResolution
): Promise<ReviewItemResolutionResult> => {
  const { id, decision, keep_id: keepId } = resolution;
  const reviewKi = (await reader.latestByIds([id])).get(id);
  const stored =
    reviewKi && !isKiDeleted(reviewKi) && isVisibleInSpace(reviewKi.permissions, spaceId)
      ? parseReviewItem(reviewKi)
      : undefined;
  if (!stored) {
    return { id, status: 'not_found' };
  }
  const remove = () =>
    softDeleteKi(esClient, {
      aiIndexId,
      dest,
      kiId: id,
      writer,
      deleteLinkedRelationships: false,
      abortSignal,
    });
  if (decision === 'dismiss') {
    await remove();
    return { id, status: 'dismissed' };
  }

  const itemIds = [stored.winnerId, ...stored.loserIds];
  const keptId = decision === 'keep' ? keepId : stored.winnerId;
  if (keptId === undefined || !itemIds.includes(keptId)) {
    return { id, status: 'invalid', reason: 'keep_id must name one of its items' };
  }
  const kis = await reader.latestByIds(itemIds);
  const items = liveItemsOf(stored, kis, spaceId);
  const kept = items.find((item) => item.id === keptId);
  const problem = problemWith(stored, items, resolution);
  if (problem || !kept) {
    return { id, status: 'stale', reason: problem ?? 'one of its items no longer exists' };
  }

  const text = textOf(stored, resolution);
  const group = decidedGroup({
    item: `review item ${id}`,
    kept,
    replaced: items.filter((item) => item.id !== keptId),
    text,
    reason: `Decided in review: ${stored.reason}`,
    kis,
    links: text ? await readLinks(reader, itemIds, kis) : new Map(),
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
      id,
      status: 'failed',
      reason: rejected.map(({ item, reason }) => `${item}: ${reason}`).join('; '),
      ...(tombstoned.length > 0 && { tombstoned_ids: tombstoned }),
    };
  }
  await remove();
  return { id, status: 'resolved', kept_id: kept.id, tombstoned_ids: tombstoned };
};

/** Groups the resolutions that share a review item or one of its items, each group in request order. */
const lanesOf = (keysOf: ReadonlyArray<readonly string[]>): number[][] => {
  const laneOfKey = new Map<string, number[]>();
  const lanes = new Set<number[]>();
  keysOf.forEach((keys, index) => {
    const lane = [index];
    for (const key of keys) {
      const earlier = laneOfKey.get(key);
      if (earlier && lanes.delete(earlier)) {
        lane.push(...earlier);
      }
    }
    lane.sort((a, b) => a - b);
    lanes.add(lane);
    for (const member of lane) {
      for (const key of keysOf[member]) {
        laneOfKey.set(key, lane);
      }
    }
  });
  return [...lanes];
};

/**
 * Applies what a person decided for each review item. One that fails does not stop the rest.
 * Decisions that share an item run in request order; the others run side by side.
 */
export const resolveReviewItems = async (
  params: ResolveReviewItemsParams,
  resolutions: readonly ReviewItemResolution[]
): Promise<ReviewItemResolutionResult[]> => {
  const reviewKis = await params.reader.latestByIds(resolutions.map(({ id }) => id));
  const lanes = lanesOf(
    resolutions.map(({ id }) => {
      const reviewKi = reviewKis.get(id);
      const stored = reviewKi && parseReviewItem(reviewKi);
      return [id, ...(stored ? [stored.winnerId, ...stored.loserIds] : [])];
    })
  );
  const results = new Array<ReviewItemResolutionResult>(resolutions.length);
  const limit = pLimit(RESOLVE_CONCURRENCY);
  await Promise.all(
    lanes.map((lane) =>
      limit(async () => {
        for (const index of lane) {
          const resolution = resolutions[index];
          try {
            results[index] = await resolveReviewItem(params, resolution);
          } catch (error) {
            results[index] = {
              id: resolution.id,
              status: 'failed',
              reason: error instanceof Error ? error.message : String(error),
            };
          }
        }
      })
    )
  );
  return results;
};
