/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ABOUT_RELATIONSHIP_TYPE,
  DREAMING_MEMORY_KI_TYPES,
  LAST_SEEN_AT_ATTRIBUTE,
  MAX_DREAMING_ACCESS_PATTERNS,
  MIN_MAINTENANCE_BATCH_REMOVALS,
  MIN_MAINTENANCE_STALE_REMOVALS,
  RELATIONSHIP_FROM_ATTRIBUTE,
  RELATIONSHIP_KI_TYPE,
  RELATIONSHIP_RELATION_ATTRIBUTE,
  RELATIONSHIP_TO_ATTRIBUTE,
} from '../../common/dreaming';
import {
  MAINTENANCE_BATCH_SIZE,
  MAX_BATCH_RELATED,
  MAX_MAINTENANCE_ABOUT_FACTS,
  MAX_MAINTENANCE_BATCHES,
  MAX_MAINTENANCE_LISTED_CHANGES,
  MAX_MAINTENANCE_REMAINING_MEMORIES,
  MAX_MAINTENANCE_REVIEW_REASON_LENGTH,
  type GatherMaintenanceOutput,
  type MaintenanceBatch,
  type MaintenanceChange,
  type MaintenanceHeldBack,
  type MaintenanceItem,
  type MaintenancePendingReview,
  type MaintenanceRelationship,
  type MaintenanceReviewItem,
  type MaintenanceReviewReason,
} from '../../common/step_types/gather_maintenance';
import { accessPatternsSchema } from '../../common/step_types/apply_dream_changes';
import { isKiDeleted } from '../ai_indices/ki_revision';
import { isPersonEdited } from '../ai_indices/ki_write';
import { accessPatternsOf, withoutPatternsSection } from '../dreaming/access_patterns';
import { kindOf, occurrencesOf, type DreamedKi } from '../dreaming/dreamed_ki';
import { isMemoryKiId, memoryUri } from '../dreaming/ids';
import {
  audienceKeyOf,
  derivedPermissions,
  isVisibleInSpace,
  samePermissions,
} from '../dreaming/permissions';
import { removalLimitOf, withListedReasons } from './limits';
import type { ChangeCursor, MaintenanceReader } from './reader';
import { citedReadableMemoryIds, sourceVerdictOf } from './sources';

const OPEN_AUDIENCE = 'open';

export interface GatherOptions {
  spaceId: string;
  /** This workflow's writer URI: items it wrote last are not reviewed again as changed. */
  writerUri: string;
  neighbors: number;
  sweepSize: number;
  maxStaleRemovalsPercent: number;
  maxModelRemovalsPercent: number;
  since: string;
  afterId?: string;
  sweepAfterId?: string;
  retryIds?: readonly string[];
}

interface ParsedRelationship extends MaintenanceRelationship {
  ki: DreamedKi;
}

export const parseRelationship = (ki: DreamedKi): ParsedRelationship | undefined => {
  const from = ki.attributes?.[RELATIONSHIP_FROM_ATTRIBUTE];
  const relation = ki.attributes?.[RELATIONSHIP_RELATION_ATTRIBUTE];
  const to = ki.attributes?.[RELATIONSHIP_TO_ATTRIBUTE];
  if (
    ki.type !== RELATIONSHIP_KI_TYPE ||
    typeof from !== 'string' ||
    typeof relation !== 'string' ||
    typeof to !== 'string'
  ) {
    return undefined;
  }
  return {
    ki,
    id: ki.id,
    from,
    relation,
    to,
    ...(ki.description !== undefined && { description: ki.description }),
  };
};

export const toMaintenanceItem = (ki: DreamedKi): MaintenanceItem => {
  const lastSeenAt = ki.attributes?.[LAST_SEEN_AT_ATTRIBUTE];
  const stored = accessPatternsOf(ki);
  const patterns = accessPatternsSchema.safeParse(stored.slice(0, MAX_DREAMING_ACCESS_PATTERNS));
  return {
    id: ki.id,
    kind: kindOf(ki) ?? 'fact',
    type: ki.type,
    title: ki.title,
    ...(ki.description !== undefined && { description: ki.description }),
    ...(ki.content !== undefined && { content: withoutPatternsSection(ki.content, stored) }),
    ...(patterns.success && patterns.data.length > 0 && { access_patterns: patterns.data }),
    occurrences: occurrencesOf(ki),
    ...(typeof lastSeenAt === 'string' && { last_seen_at: lastSeenAt }),
    ...(isPersonEdited(ki) && { person_edited: true }),
  };
};

export const audienceOf = (ki: Pick<DreamedKi, 'permissions'>): string =>
  audienceKeyOf([ki.permissions]) ?? OPEN_AUDIENCE;

/** Whether a KI belongs to one user. Maintenance leaves those alone. */
export const isUserScoped = (ki: DreamedKi): boolean =>
  ki.user_id !== undefined && ki.user_id !== null;

const isMemory = (ki: DreamedKi): boolean => DREAMING_MEMORY_KI_TYPES.includes(ki.type);

const newestFirst = (a: DreamedKi, b: DreamedKi): number =>
  Date.parse(String(b.updated_at ?? '')) - Date.parse(String(a.updated_at ?? ''));

const pairOf = (id: string, otherId: string): string => JSON.stringify([id, otherId].sort());

const compareCursors = (cursor: ChangeCursor, other: ChangeCursor): number =>
  Date.parse(cursor.from) - Date.parse(other.from) ||
  (cursor.afterId < other.afterId ? -1 : cursor.afterId > other.afterId ? 1 : 0);

/** The earliest cursor: changes and forgets are both read on from the one a run resumes at. */
const earliestOf = (...cursors: Array<ChangeCursor | undefined>): ChangeCursor | undefined =>
  cursors
    .filter((cursor): cursor is ChangeCursor => cursor !== undefined)
    .reduce<ChangeCursor | undefined>(
      (earliest, cursor) => (earliest && compareCursors(earliest, cursor) <= 0 ? earliest : cursor),
      undefined
    );

/** Collects what memory maintenance reviews in one run, as batches for the model and fixes. */
export const gatherMaintenance = async (
  reader: MaintenanceReader,
  {
    spaceId,
    writerUri,
    neighbors,
    sweepSize,
    maxStaleRemovalsPercent,
    maxModelRemovalsPercent,
    since,
    afterId,
    sweepAfterId,
    retryIds = [],
  }: GatherOptions
): Promise<GatherMaintenanceOutput> => {
  const isLiveItem = (ki: DreamedKi | undefined): ki is DreamedKi =>
    ki !== undefined &&
    kindOf(ki) !== undefined &&
    !isKiDeleted(ki) &&
    isVisibleInSpace(ki.permissions, spaceId);
  const isReviewable = (ki: DreamedKi | undefined): ki is DreamedKi =>
    isLiveItem(ki) && !isUserScoped(ki);

  const review = new Map<string, { ki: DreamedKi; reasons: Set<MaintenanceReviewReason> }>();
  const causeOf = new Map<string, number>();
  const add = (ki: DreamedKi, reason: MaintenanceReviewReason, cause?: number) => {
    const entry = review.get(ki.id) ?? { ki, reasons: new Set() };
    entry.reasons.add(reason);
    review.set(ki.id, entry);
    if (cause !== undefined) {
      causeOf.set(ki.id, Math.min(causeOf.get(ki.id) ?? cause, cause));
    }
  };

  const changed = await reader.changedSince(since, afterId);
  const forgotten = await reader.forgottenSessionMemories(since, afterId);
  const timeline = [
    ...changed.kis.map(({ id }, index) => ({ id, cursor: changed.cursors[index] })),
    ...forgotten.memoryIds.map((id, index) => ({ id, cursor: forgotten.cursors[index] })),
  ].sort((a, b) => compareCursors(a.cursor, b.cursor));
  const positionOf = new Map(timeline.map(({ id }, position) => [id, position]));
  changed.kis.forEach((ki) => {
    if (isReviewable(ki) && ki.governance?.provenance?.updated_by?.uri !== writerUri) {
      add(ki, 'changed', positionOf.get(ki.id));
    }
  });

  const deletedMemoryIds = [
    ...changed.kis.filter((ki) => isMemory(ki) && isKiDeleted(ki)).map(({ id }) => id),
    ...forgotten.memoryIds,
  ];
  const citingDeleted = deletedMemoryIds.length
    ? await reader.citing(deletedMemoryIds.map(memoryUri))
    : [];
  for (const ki of citingDeleted.filter(isReviewable)) {
    const cited = new Set(citedReadableMemoryIds(ki));
    const causes = deletedMemoryIds
      .filter((id) => cited.has(id))
      .map((id) => positionOf.get(id) ?? timeline.length);
    add(ki, 'lost_sources', Math.min(...causes, timeline.length));
  }

  const changedFacts = new Map(
    [...changed.kis, ...citingDeleted.filter(isReviewable)]
      .filter((ki) => kindOf(ki) === 'fact')
      .map((ki) => [ki.id, ki])
  );
  const factLinks = changedFacts.size ? await reader.linking([...changedFacts.keys()]) : [];
  const aboutLinks = (kis: readonly DreamedKi[]) =>
    kis
      .map(parseRelationship)
      .filter((link): link is ParsedRelationship => link?.relation === ABOUT_RELATIONSHIP_TYPE);
  const factChanges = [
    ...aboutLinks(changed.kis).map(({ to, ki }) => ({
      entityId: to,
      permissions: ki.permissions,
      cause: positionOf.get(ki.id) ?? 0,
    })),
    ...aboutLinks(factLinks).flatMap(({ from, to }) => {
      const changedFact = changedFacts.get(from);
      return changedFact
        ? [
            {
              entityId: to,
              permissions: changedFact.permissions,
              cause: positionOf.get(from) ?? causeOf.get(from) ?? 0,
            },
          ]
        : [];
    }),
  ];
  const aboutEntities = factChanges.length
    ? await reader.latestByIds([...new Set(factChanges.map(({ entityId }) => entityId))])
    : new Map<string, DreamedKi>();
  for (const ki of aboutEntities.values()) {
    const causes = factChanges
      .filter(
        ({ entityId, permissions }) =>
          entityId === ki.id && samePermissions(permissions, ki.permissions)
      )
      .map(({ cause }) => cause);
    if (causes.length > 0 && isReviewable(ki) && kindOf(ki) === 'entity') {
      add(ki, 'about_facts_changed', Math.min(...causes));
    }
  }

  const swept = await reader.sweep(sweepAfterId, sweepSize);
  swept.filter(isReviewable).forEach((ki) => add(ki, 'sweep'));

  const retried = retryIds.length
    ? await reader.latestByIds(retryIds)
    : new Map<string, DreamedKi>();
  [...retried.values()].filter(isReviewable).forEach((ki) => add(ki, 'retry'));

  const fixes: MaintenanceChange[] = [];
  const needsReview: MaintenanceChange[] = [];
  const reviewItems: MaintenancePendingReview[] = [];
  const addLostSourceReview = (
    id: string,
    reason: string,
    trigger: 'person_edited' | 'unreadable_sources' = 'unreadable_sources'
  ) => {
    needsReview.push({ id, change: 'needs_review', reason });
    reviewItems.push({
      kind: 'lost_sources',
      ids: [id],
      trigger,
      reason: reason.slice(0, MAX_MAINTENANCE_REVIEW_REASON_LENGTH),
    });
  };
  const citedIds = [...review.values()].flatMap(({ ki }) => citedReadableMemoryIds(ki));
  const memories = new Map([
    ...(await reader.latestByIds(citedIds.filter(isMemoryKiId))),
    ...(await reader.sessionMemories(citedIds.filter((id) => !isMemoryKiId(id)))),
  ]);
  const visibleMemoryOf = (memoryId: string): DreamedKi | undefined => {
    const memory = memories.get(memoryId);
    return memory &&
      typeof memory.content === 'string' &&
      isVisibleInSpace(memory.permissions, spaceId)
      ? memory
      : undefined;
  };
  const rewrites = new Map<
    string,
    Required<Pick<MaintenanceReviewItem, 'lost_source_ids' | 'remaining_memories'>>
  >();
  for (const { ki } of [...review.values()]) {
    const verdict = sourceVerdictOf(ki, memories);
    if (verdict.verdict === 'intact') {
      continue;
    }
    if (verdict.verdict === 'tombstone') {
      fixes.push({ id: ki.id, change: 'tombstoned', reason: verdict.reason });
      review.delete(ki.id);
      continue;
    }
    const remaining =
      verdict.verdict === 'rewrite'
        ? verdict.remainingIds
            .map(visibleMemoryOf)
            .filter((memory): memory is DreamedKi => memory !== undefined)
        : [];
    if (remaining.length > MAX_MAINTENANCE_REMAINING_MEMORIES) {
      addLostSourceReview(
        ki.id,
        `Some of the memories it came from were deleted, and more remain than the ${MAX_MAINTENANCE_REMAINING_MEMORIES} a rewrite can read.`
      );
      review.delete(ki.id);
      continue;
    }
    if (verdict.verdict === 'rewrite' && (remaining.length > 0 || kindOf(ki) === 'entity')) {
      rewrites.set(ki.id, {
        lost_source_ids: verdict.lostIds,
        remaining_memories: remaining.map(({ id, title, content }) => ({
          id,
          ...(title && { title }),
          content: content ?? '',
        })),
      });
      continue;
    }
    addLostSourceReview(
      ki.id,
      verdict.verdict === 'needs_review'
        ? verdict.reason
        : 'Some of the memories it came from were deleted, and those that remain are not visible in this space.',
      isPersonEdited(ki) ? 'person_edited' : 'unreadable_sources'
    );
    review.delete(ki.id);
  }

  const staleIds = new Set(fixes.map(({ id }) => id));
  const heldBack: MaintenanceHeldBack[] = [];
  if (fixes.length > MIN_MAINTENANCE_STALE_REMOVALS) {
    const liveItems = await reader.countLiveItems();
    const limit = removalLimitOf(
      liveItems,
      maxStaleRemovalsPercent,
      MIN_MAINTENANCE_STALE_REMOVALS
    );
    if (fixes.length > limit) {
      const stale = fixes.length;
      const held = fixes.splice(limit);
      heldBack.push({
        reason: `${stale} items lost all their memories, more than the ${limit} one run may remove (${maxStaleRemovalsPercent}% of ${liveItems} facts and entities). The others wait for the next runs.`,
        count: held.length,
        changes: withListedReasons(held.slice(0, MAX_MAINTENANCE_LISTED_CHANGES)),
      });
    }
  }

  const chunksOf = new Map<string, DreamedKi[][]>();
  const dropped = new Set<string>();
  let batchCount = 0;
  for (const { ki } of review.values()) {
    const audience = audienceOf(ki);
    const chunks = chunksOf.get(audience) ?? [];
    const last = chunks.at(-1);
    if (last && last.length < MAINTENANCE_BATCH_SIZE) {
      last.push(ki);
    } else if (batchCount < MAX_MAINTENANCE_BATCHES) {
      chunksOf.set(audience, [...chunks, [ki]]);
      batchCount += 1;
    } else {
      dropped.add(ki.id);
    }
  }
  const reviewed = [...chunksOf.values()].flat(2);
  const comparable = reviewed.filter(({ id }) => !rewrites.has(id));
  const similar = comparable.length
    ? await reader.similar(comparable, neighbors)
    : new Map<string, DreamedKi[]>();
  const neighborsOf = new Map<string, DreamedKi[]>(
    reviewed.map((ki) => [
      ki.id,
      (similar.get(ki.id) ?? [])
        .filter(
          (neighbor) =>
            neighbor.id !== ki.id &&
            !staleIds.has(neighbor.id) &&
            !rewrites.has(neighbor.id) &&
            isReviewable(neighbor) &&
            kindOf(neighbor) === kindOf(ki) &&
            samePermissions(neighbor.permissions, ki.permissions)
        )
        .slice(0, neighbors),
    ])
  );
  const known = new Map<string, DreamedKi>();
  for (const ki of [...reviewed, ...[...neighborsOf.values()].flat()]) {
    known.set(ki.id, ki);
  }
  const links = known.size
    ? (await reader.linking([...known.keys()]))
        .filter(
          (ki) => !isKiDeleted(ki) && !isUserScoped(ki) && isVisibleInSpace(ki.permissions, spaceId)
        )
        .map(parseRelationship)
        .filter((link): link is ParsedRelationship => link !== undefined)
    : [];

  const unknownEnds = links
    .flatMap(({ from, to }) => [from, to])
    .filter((endId) => !known.has(endId));
  for (const [endId, end] of await reader.latestByIds(unknownEnds)) {
    known.set(endId, end);
  }

  const brokenLinks = new Set<string>();
  for (const link of links) {
    const from = known.get(link.from);
    const to = known.get(link.to);
    if (!isLiveItem(from) || !isLiveItem(to)) {
      fixes.push({
        id: link.id,
        change: 'tombstoned',
        reason: 'It links an item that was deleted.',
      });
      brokenLinks.add(link.id);
    } else if (
      !samePermissions(
        link.ki.permissions,
        derivedPermissions([from.permissions, to.permissions], spaceId)
      )
    ) {
      fixes.push({
        id: link.id,
        change: 'tombstoned',
        reason: 'Its permissions differ from those of the items it links.',
      });
      brokenLinks.add(link.id);
    }
  }
  const liveLinks = links.filter(
    ({ id, from, to }) =>
      !brokenLinks.has(id) &&
      ![known.get(from), known.get(to)].some((linked) => linked && isUserScoped(linked))
  );

  const reviewedIds = new Set(reviewed.map(({ id }) => id));
  const unsettledIds = new Set([...staleIds, ...fixes.map(({ id }) => id), ...rewrites.keys()]);
  const aboutFactIdsOf = new Map<string, string[]>();
  for (const link of liveLinks) {
    if (link.relation === ABOUT_RELATIONSHIP_TYPE && reviewedIds.has(link.to)) {
      aboutFactIdsOf.set(link.to, [...(aboutFactIdsOf.get(link.to) ?? []), link.from]);
    }
  }
  for (const [entityId, factIds] of aboutFactIdsOf) {
    const entityPermissions = known.get(entityId)?.permissions;
    aboutFactIdsOf.set(
      entityId,
      factIds
        .map((factId) => known.get(factId))
        .filter(isReviewable)
        .filter(
          (factKi) =>
            !unsettledIds.has(factKi.id) && samePermissions(factKi.permissions, entityPermissions)
        )
        .sort(newestFirst)
        .slice(0, MAX_MAINTENANCE_ABOUT_FACTS)
        .map(({ id }) => id)
    );
  }
  const unsummarizable = new Set(
    [...rewrites]
      .filter(
        ([id, { remaining_memories: remainingMemories }]) =>
          reviewedIds.has(id) && remainingMemories.length === 0 && !aboutFactIdsOf.get(id)?.length
      )
      .map(([id]) => id)
  );
  for (const id of unsummarizable) {
    addLostSourceReview(
      id,
      'Some of the memories it came from were deleted, and nothing maintenance can read is left to summarize it from.'
    );
  }
  const batched = reviewed.filter(({ id }) => !unsummarizable.has(id));

  const itemsOf = (ids: Iterable<string>): MaintenanceItem[] =>
    [...ids].flatMap((id) => {
      const ki = known.get(id);
      return ki ? [toMaintenanceItem(ki)] : [];
    });

  const batchedChunksOf = [...chunksOf].map(
    ([audience, chunks]) =>
      [
        audience,
        chunks
          .map((chunk) => chunk.filter(({ id }) => !unsummarizable.has(id)))
          .filter((chunk) => chunk.length > 0),
      ] as const
  );

  const shownPairs = new Set<string>();
  const batches: MaintenanceBatch[] = batchedChunksOf.flatMap(([audience, chunks]) =>
    chunks.map((part) => {
      const ids = new Set(part.map(({ id }) => id));
      const unshownNeighborIdsOf = new Map(
        part.map((ki) => [
          ki.id,
          (neighborsOf.get(ki.id) ?? [])
            .map(({ id }) => id)
            .filter((id) => !shownPairs.has(pairOf(ki.id, id))),
        ])
      );
      const neighborIds = new Set(
        [...unshownNeighborIdsOf.values()]
          .flat()
          .filter((id) => !ids.has(id) && !unsummarizable.has(id))
          .slice(0, MAX_BATCH_RELATED)
      );
      const shownItems = new Set([...ids, ...neighborIds]);
      for (const id of ids) {
        shownItems.forEach((shownId) => shownPairs.add(pairOf(id, shownId)));
      }
      const aboutFactIds = new Set(
        [...new Set(part.flatMap((ki) => aboutFactIdsOf.get(ki.id) ?? []))]
          .filter((id) => !shownItems.has(id))
          .slice(0, MAX_BATCH_RELATED)
      );
      const shown = new Set([...shownItems, ...aboutFactIds]);
      const touches = ({ from, to }: MaintenanceRelationship, within: ReadonlySet<string>) =>
        within.has(from) || within.has(to);
      const batchLinks = liveLinks.filter(
        (link) => audienceOf(link.ki) === audience && touches(link, shownItems)
      );
      return {
        audience,
        items: part.map((ki) => {
          const itemNeighborIds = (unshownNeighborIdsOf.get(ki.id) ?? []).filter((id) =>
            shownItems.has(id)
          );
          const itemAboutFactIds = (aboutFactIdsOf.get(ki.id) ?? []).filter((id) => shown.has(id));
          return {
            ...toMaintenanceItem(ki),
            reasons: [...(review.get(ki.id)?.reasons ?? [])],
            ...(itemNeighborIds.length > 0 && { neighbor_ids: itemNeighborIds }),
            ...(itemAboutFactIds.length > 0 && { about_fact_ids: itemAboutFactIds }),
            ...rewrites.get(ki.id),
          };
        }),
        neighbors: itemsOf(neighborIds),
        about_facts: itemsOf(aboutFactIds),
        relationships: [
          ...batchLinks.filter((link) => touches(link, ids)),
          ...batchLinks.filter((link) => !touches(link, ids)),
        ]
          .slice(0, MAX_BATCH_RELATED)
          .map(({ ki: _ki, ...link }) => link),
      };
    })
  );

  const countOf = (reason: MaintenanceReviewReason) =>
    batched.filter(({ id }) => review.get(id)?.reasons.has(reason)).length;
  const droppedCauses = [...dropped].flatMap((id) => {
    const cause = causeOf.get(id);
    return cause === undefined ? [] : [cause];
  });
  // Resumes before the first change whose items did not fit, but always past the first change.
  const resume = earliestOf(
    droppedCauses.length > 0
      ? timeline[Math.max(Math.min(...droppedCauses), 1) - 1]?.cursor
      : undefined,
    changed.resume,
    forgotten.resume
  );
  const firstDroppedSweep = swept.findIndex(({ id }) => dropped.has(id));
  const lastSwept = swept.at(-1)?.id;
  const sweepAfter =
    firstDroppedSweep === -1
      ? swept.length === sweepSize && lastSwept !== undefined
        ? lastSwept
        : ''
      : firstDroppedSweep === 0
        ? (sweepAfterId ?? '')
        : swept[firstDroppedSweep - 1].id;

  return {
    reviewed: batched.length,
    batches,
    fixes: withListedReasons(fixes.slice(0, MAX_MAINTENANCE_LISTED_CHANGES)),
    needs_review: withListedReasons(needsReview.slice(0, MAX_MAINTENANCE_LISTED_CHANGES)),
    review_items: reviewItems.slice(0, MAX_MAINTENANCE_LISTED_CHANGES),
    held_back: heldBack,
    retried: retryIds.filter((id) => !dropped.has(id)),
    retry_next: retryIds.filter((id) => dropped.has(id)),
    max_model_removals: removalLimitOf(
      batched.length,
      maxModelRemovalsPercent,
      MIN_MAINTENANCE_BATCH_REMOVALS
    ),
    counts: {
      changed: countOf('changed'),
      lost_sources: countOf('lost_sources'),
      about_facts_changed: countOf('about_facts_changed'),
      sweep: countOf('sweep'),
      retry: countOf('retry'),
    },
    resume_from: resume?.from ?? '',
    resume_after_id: resume?.afterId ?? '',
    sweep_after_id: sweepAfter,
  };
};
