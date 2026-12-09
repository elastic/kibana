/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import {
  conflictSettingsOf,
  LAST_SEEN_AT_ATTRIBUTE,
  OCCURRENCES_ATTRIBUTE,
  RELATIONSHIP_KEY_ATTRIBUTE,
  RELATIONSHIP_KI_TYPE,
  type MaintenanceConfidence,
  type ResolvedMaintenanceConflictSettings,
} from '../../common/dreaming';
import { kiUri } from '../../common/ki_uri';
import type { MaintenanceChangeSet } from '../../common/step_types/apply_maintenance_changes';
import {
  MAX_MAINTENANCE_REVIEW_REASON_LENGTH,
  type MaintenanceBatch,
  type MaintenanceChange,
  type MaintenancePendingReview,
  type MaintenanceProposedResolution,
  type MaintenanceReviewTrigger,
} from '../../common/step_types/gather_maintenance';
import { isKiDeleted } from '../ai_indices/ki_revision';
import { isPersonEdited } from '../ai_indices/ki_write';
import {
  accessPatternsOf,
  renderContent,
  withoutAccessPatternAttributes,
  withoutPatternsSection,
} from '../dreaming/access_patterns';
import {
  addReferences,
  relationshipContent,
  relationshipTitle,
  type BuildDocument,
} from '../dreaming/apply';
import {
  kindOf,
  occurrencesOf,
  type DreamedKi,
  type DreamedKiReference,
} from '../dreaming/dreamed_ki';
import { memoryUri, relationshipId, relationshipKey } from '../dreaming/ids';
import { derivedPermissions, isVisibleInSpace, samePermissions } from '../dreaming/permissions';
import { audienceOf, isUserScoped, parseRelationship, toMaintenanceItem } from './gather';

/** The writes of one change, in order: they stand or fall together. */
export interface MaintenanceGroup {
  /** Which change of the change set, for rejections. */
  item: string;
  /** Written first: the item that is kept. */
  writes: Array<{ id: string; build: BuildDocument }>;
  /** Written next: relationships moved from tombstoned items to the kept one. */
  moves: Array<{ id: string; document: Omit<DreamedKi, 'governance'> }>;
  /** Tombstoned last, with the relationships that still link them. */
  tombstones: string[];
  changes: MaintenanceChange[];
}

export interface ResolveMaintenanceContext {
  batch: MaintenanceBatch;
  /** The newest revision of each KI the batch and the change set name, and of their links' ends. */
  kis: ReadonlyMap<string, DreamedKi>;
  /** The relationships that link each item, by item id. */
  links: ReadonlyMap<string, readonly DreamedKi[]>;
  spaceId: string;
  /** Items earlier batches of the run already change. */
  plannedIds?: ReadonlySet<string>;
  /** Resolved conflict resolution settings for this run. Defaults to `balanced`. */
  conflictSettings?: ResolvedMaintenanceConflictSettings;
}

/** Leaves out merges, contradictions and relationship removals that name only items earlier batches already change. */
export const withoutRepeats = (
  changeSet: MaintenanceChangeSet,
  plannedIds: ReadonlySet<string>
): MaintenanceChangeSet => {
  const isNew = (ids: readonly string[]) => ids.some((id) => !plannedIds.has(id));
  return {
    ...changeSet,
    merges: changeSet.merges.filter(({ survivor, absorbed }) => isNew([survivor, ...absorbed])),
    contradictions: changeSet.contradictions.filter(({ ids }) => isNew(ids)),
    relationships: changeSet.relationships.filter(({ id }) => isNew([id])),
  };
};

const changesNaming = (
  changeSet: MaintenanceChangeSet,
  keep: (ids: readonly string[]) => boolean
): MaintenanceChangeSet => ({
  merges: changeSet.merges.filter(({ survivor, absorbed }) => keep([survivor, ...absorbed])),
  contradictions: changeSet.contradictions.filter(({ ids }) => keep(ids)),
  rewrites: changeSet.rewrites.filter(({ id }) => keep([id])),
  summaries: changeSet.summaries.filter(({ id }) => keep([id])),
  relationships: changeSet.relationships.filter(({ id }) => keep([id])),
});

/** Splits off the changes that name an item earlier batches already change. */
export const splitByPlanned = (
  changeSet: MaintenanceChangeSet,
  plannedIds: ReadonlySet<string>
): { unplanned: MaintenanceChangeSet; overlapping: MaintenanceChangeSet } => {
  const isUnplanned = (ids: readonly string[]) => ids.every((id) => !plannedIds.has(id));
  return {
    unplanned: changesNaming(changeSet, isUnplanned),
    overlapping: changesNaming(changeSet, (ids) => !isUnplanned(ids)),
  };
};

export interface ResolvedMaintenance {
  groups: MaintenanceGroup[];
  needsReview: MaintenanceChange[];
  reviewItems: MaintenancePendingReview[];
  rejected: Array<{ item: string; reason: string }>;
}

interface Text {
  title?: string;
  description?: string;
  content?: string;
}

const CONFIDENCE_RANK: Readonly<Record<MaintenanceConfidence, number>> = {
  low: 0,
  medium: 1,
  high: 2,
};

const timeOf = (value: unknown): number => {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? 0 : time;
};

const lastSeenOf = (ki: DreamedKi): number =>
  timeOf(ki.attributes?.[LAST_SEEN_AT_ATTRIBUTE] ?? ki.updated_at);

const tieBreak = (a: DreamedKi, b: DreamedKi): number =>
  timeOf(b.updated_at) - timeOf(a.updated_at) || a.id.localeCompare(b.id);

const byRecency = (a: DreamedKi, b: DreamedKi): number =>
  lastSeenOf(b) - lastSeenOf(a) || occurrencesOf(b) - occurrencesOf(a) || tieBreak(a, b);

const byOccurrences = (a: DreamedKi, b: DreamedKi): number =>
  occurrencesOf(b) - occurrencesOf(a) || lastSeenOf(b) - lastSeenOf(a) || tieBreak(a, b);

const latestSeen = (kis: readonly DreamedKi[]): string | undefined => {
  const newest = Math.max(...kis.map(lastSeenOf));
  return newest > 0 ? new Date(newest).toISOString() : undefined;
};

const withText = (
  current: DreamedKi,
  { title, description, content }: Text,
  patterns = accessPatternsOf(current)
) => ({
  ...(title !== undefined && { title }),
  ...(description !== undefined && { description }),
  ...(content !== undefined && {
    content: renderContent(withoutPatternsSection(content, accessPatternsOf(current)), patterns),
  }),
});

const sameText = (a: Text, b: Text): boolean =>
  a.title === b.title && a.description === b.description && a.content === b.content;

const memoryUrisOf = (ki: DreamedKi): string[] =>
  (ki.references ?? []).filter(({ relation }) => relation === 'derived_from').map(({ uri }) => uri);

/** Sums the sightings, counting a memory more than one of them came from only once. */
const mergedOccurrences = (current: DreamedKi, absorbed: readonly DreamedKi[]): number => {
  const seen = new Set(memoryUrisOf(current));
  let total = occurrencesOf(current);
  for (const ki of absorbed) {
    const uris = memoryUrisOf(ki);
    total += Math.max(occurrencesOf(ki) - uris.filter((uri) => seen.has(uri)).length, 0);
    uris.forEach((uri) => seen.add(uri));
  }
  return total;
};

/** The kept item takes the memories and sightings of the others, and supersedes each. */
const mergeInto =
  (absorbed: readonly DreamedKi[], text: Text): BuildDocument =>
  (current) => {
    if (!current) {
      return undefined;
    }
    const lastSeenAt = latestSeen([current, ...absorbed]);
    return {
      ...current,
      ...withText(current, text),
      attributes: {
        ...Object.assign(
          {},
          ...absorbed.map(({ attributes }) => withoutAccessPatternAttributes(attributes))
        ),
        ...current.attributes,
        [OCCURRENCES_ATTRIBUTE]: mergedOccurrences(current, absorbed),
        ...(lastSeenAt !== undefined && { [LAST_SEEN_AT_ATTRIBUTE]: lastSeenAt }),
      },
      references: addReferences(current.references, [
        ...absorbed.flatMap(({ references }) =>
          (references ?? []).filter(({ relation }) => relation === 'derived_from')
        ),
        ...absorbed.map(({ id }): DreamedKiReference => ({
          uri: kiUri(id),
          relation: 'supersedes',
        })),
      ]),
    };
  };

const supersede =
  (loser: DreamedKi): BuildDocument =>
  (current) =>
    current && {
      ...current,
      references: addReferences(current.references, [
        { uri: kiUri(loser.id), relation: 'supersedes' },
      ]),
    };

const rewrite =
  (text: Text, lostIds: readonly string[]): BuildDocument =>
  (current) => {
    if (!current) {
      return undefined;
    }
    if (lostIds.length === 0) {
      return { ...current, ...withText(current, text) };
    }
    const lost = new Set(lostIds.map(memoryUri));
    return {
      ...current,
      ...withText(current, text, []),
      attributes: withoutAccessPatternAttributes(current.attributes),
      references: (current.references ?? []).filter(
        ({ uri, relation }) => !(relation === 'derived_from' && lost.has(uri))
      ),
    };
  };

/** Resolves a maintenance change set against the batch it was proposed for. */
export const resolveMaintenanceChanges = (
  changeSet: MaintenanceChangeSet,
  {
    batch,
    kis,
    links,
    spaceId,
    plannedIds = new Set(),
    conflictSettings = conflictSettingsOf(),
  }: ResolveMaintenanceContext
): ResolvedMaintenance => {
  const groups: MaintenanceGroup[] = [];
  const needsReview: MaintenanceChange[] = [];
  const reviewItems: MaintenancePendingReview[] = [];
  const rejected: Array<{ item: string; reason: string }> = [];
  const reviewed = new Map(batch.items.map((item) => [item.id, item]));
  const shown = new Map([...batch.items, ...batch.neighbors].map((item) => [item.id, item]));
  const claimed = new Set<string>(plannedIds);

  const problemWith = (ids: readonly string[]): string | undefined => {
    for (const id of ids) {
      const ki = kis.get(id);
      const shownItem = shown.get(id);
      if (!shownItem) {
        return `${id} is not in the batch`;
      }
      if (claimed.has(id)) {
        return `${id} is already changed by another change`;
      }
      if (
        !ki ||
        isKiDeleted(ki) ||
        kindOf(ki) === undefined ||
        !isVisibleInSpace(ki.permissions, spaceId)
      ) {
        return `${id} no longer exists`;
      }
      if (audienceOf(ki) !== batch.audience) {
        return `${id} has different permissions than the batch`;
      }
      if (isUserScoped(ki)) {
        return `${id} belongs to one user`;
      }
      const current = toMaintenanceItem(ki);
      if (
        !sameText(current, shownItem) ||
        !isEqual(current.access_patterns, shownItem.access_patterns)
      ) {
        return `${id} changed after it was reviewed`;
      }
    }
    if (new Set(ids).size !== ids.length) {
      return 'an item is named twice';
    }
    if (!ids.some((id) => reviewed.has(id))) {
      return 'it names none of the reviewed items';
    }
    return undefined;
  };
  const lostMemoriesIn = (ids: readonly string[]): string | undefined => {
    const id = ids.find((itemId) => reviewed.get(itemId)?.lost_source_ids);
    return id && `${id} lost memories, so it can only be rewritten or summarized`;
  };

  const kiOf = (id: string): DreamedKi => kis.get(id) as DreamedKi;
  const userLinked = (tombstoned: readonly DreamedKi[]): boolean =>
    tombstoned.some(({ id }) => (links.get(id) ?? []).some(isUserScoped));

  const absorbedInto = new Map<string, string>();
  const retitled = new Map<string, string>();
  const discarded = new Set<string>();
  const pendingMoves: Array<{ group: MaintenanceGroup; absorbed: readonly DreamedKi[] }> = [];

  /** Relationships of the absorbed items, re-pointed at what is kept of each end. */
  const movesOf = (absorbed: readonly DreamedKi[]) => {
    const moves = new Map<string, Omit<DreamedKi, 'governance'>>();
    const keptKiOf = (id: string): DreamedKi | undefined => {
      const ki = kis.get(id);
      const title = retitled.get(id);
      return ki && title !== undefined ? { ...ki, title } : ki;
    };
    for (const link of absorbed.flatMap(({ id }) => links.get(id) ?? [])) {
      const parsed = parseRelationship(link);
      if (!parsed) {
        continue;
      }
      const fromId = absorbedInto.get(parsed.from) ?? parsed.from;
      const toId = absorbedInto.get(parsed.to) ?? parsed.to;
      const from = keptKiOf(fromId);
      const to = keptKiOf(toId);
      const key = relationshipKey(fromId, parsed.relation, toId);
      const id = relationshipId(key);
      if (
        fromId === toId ||
        !from ||
        !to ||
        isKiDeleted(from) ||
        isKiDeleted(to) ||
        discarded.has(fromId) ||
        discarded.has(toId) ||
        id === link.id ||
        moves.has(id)
      ) {
        continue;
      }
      const permissions = derivedPermissions([from.permissions, to.permissions], spaceId);
      if (!samePermissions(link.permissions, permissions)) {
        continue;
      }
      const title = relationshipTitle({ from, relation: parsed.relation, to });
      moves.set(id, {
        id,
        type: RELATIONSHIP_KI_TYPE,
        title,
        ...(link.description !== undefined && { description: link.description }),
        content: relationshipContent(title, link.description),
        attributes: { ...link.attributes, [RELATIONSHIP_KEY_ATTRIBUTE]: key },
        references: addReferences(
          [
            { uri: kiUri(fromId), relation: 'relates_to', description: 'from' },
            { uri: kiUri(toId), relation: 'relates_to', description: 'to' },
          ],
          (link.references ?? []).filter(({ relation }) => relation === 'derived_from')
        ),
        ...(permissions && { permissions }),
      });
    }
    return [...moves].map(([id, document]) => ({ id, document }));
  };

  const merge = (
    item: string,
    survivor: DreamedKi,
    absorbed: DreamedKi[],
    text: Text,
    reason: string
  ) => {
    [survivor, ...absorbed].forEach(({ id }) => claimed.add(id));
    absorbed.forEach(({ id }) => absorbedInto.set(id, survivor.id));
    if (text.title !== undefined) {
      retitled.set(survivor.id, text.title);
    }
    const group: MaintenanceGroup = {
      item,
      writes: [{ id: survivor.id, build: mergeInto(absorbed, text) }],
      moves: [],
      tombstones: absorbed.map(({ id }) => id),
      changes: [
        { id: survivor.id, change: 'merged', reason },
        ...absorbed.map(({ id }): MaintenanceChange => ({
          id,
          change: 'superseded',
          reason: `Merged into ${survivor.id}: ${reason}`,
        })),
      ],
    };
    groups.push(group);
    pendingMoves.push({ group, absorbed });
  };

  const leaveForReview = ({
    kind,
    ids,
    trigger,
    confidence,
    reason,
    proposed,
  }: {
    kind: MaintenancePendingReview['kind'];
    ids: readonly string[];
    trigger: MaintenanceReviewTrigger;
    confidence?: MaintenanceConfidence;
    reason: string;
    proposed?: MaintenanceProposedResolution;
  }) => {
    ids.forEach((id) => claimed.add(id));
    needsReview.push(
      ...ids.map((id): MaintenanceChange => ({ id, change: 'needs_review', reason }))
    );
    reviewItems.push({
      kind,
      ids: [...ids],
      trigger,
      ...(confidence !== undefined && { confidence }),
      reason: reason.slice(0, MAX_MAINTENANCE_REVIEW_REASON_LENGTH),
      ...(proposed !== undefined && { proposed }),
    });
  };

  for (const { survivor: survivorId, absorbed: absorbedIds, reason, ...text } of changeSet.merges) {
    const item = `merge into ${survivorId}`;
    const ids = [survivorId, ...absorbedIds];
    const problem = problemWith(ids) ?? lostMemoriesIn(ids);
    if (problem) {
      rejected.push({ item, reason: problem });
      continue;
    }
    const group = ids.map(kiOf);
    if (new Set(group.map(kindOf)).size > 1) {
      rejected.push({ item, reason: 'facts and entities cannot be merged together' });
      continue;
    }
    const proposedMerge = (): MaintenanceProposedResolution => ({
      action: 'merge',
      winner_id: survivorId,
      loser_ids: [...absorbedIds],
      ...(text.title !== undefined && { title: text.title }),
      ...(text.description !== undefined && { description: text.description }),
      ...(text.content !== undefined && { content: text.content }),
    });
    if (group.some((ki) => isPersonEdited(ki))) {
      leaveForReview({
        kind: 'merge',
        ids,
        trigger: 'person_edited',
        reason: `They look like duplicates, but a person edited one, so its text cannot take in the others: ${reason}`,
        proposed: proposedMerge(),
      });
      continue;
    }
    const survivor = kiOf(survivorId);
    const absorbed = group.filter(({ id }) => id !== survivorId);
    if (userLinked(absorbed)) {
      leaveForReview({
        kind: 'merge',
        ids,
        trigger: 'user_linked',
        reason: `They look like duplicates, but a relationship that belongs to one user links an item to absorb: ${reason}`,
        proposed: proposedMerge(),
      });
      continue;
    }
    merge(item, survivor, absorbed, text, reason);
  }

  for (const { ids, label, confidence, content, reason } of changeSet.contradictions) {
    const item = `contradiction between ${ids[0]} and ${ids[1]}`;
    const problem = problemWith(ids) ?? lostMemoriesIn(ids);
    if (problem) {
      rejected.push({ item, reason: problem });
      continue;
    }
    const pair = ids.map(kiOf);
    if (pair.some((ki) => kindOf(ki) !== 'fact')) {
      rejected.push({ item, reason: 'only facts can contradict each other' });
      continue;
    }
    if (label === 'changed' && content === undefined) {
      rejected.push({ item, reason: 'a changed fact needs the content the newer one keeps' });
      continue;
    }
    const singlePersonEdited =
      label === 'conflict' &&
      conflictSettings.person_edited_wins_conflict &&
      isPersonEdited(pair[0]) !== isPersonEdited(pair[1]);
    const [winner, loser] = singlePersonEdited
      ? isPersonEdited(pair[0])
        ? [pair[0], pair[1]]
        : [pair[1], pair[0]]
      : [...pair].sort(
          label === 'conflict' && conflictSettings.conflict_winner === 'occurrences'
            ? byOccurrences
            : byRecency
        );
    const isExactTie =
      !singlePersonEdited &&
      lastSeenOf(winner) === lastSeenOf(loser) &&
      occurrencesOf(winner) === occurrencesOf(loser);
    const disagreesOnOccurrences =
      label === 'conflict' &&
      !singlePersonEdited &&
      !isExactTie &&
      conflictSettings.conflict_winner === 'consistent' &&
      occurrencesOf(loser) > occurrencesOf(winner);
    const proposed: MaintenanceProposedResolution =
      label === 'changed'
        ? {
            action: 'merge',
            winner_id: winner.id,
            loser_ids: [loser.id],
            content,
          }
        : {
            action: 'supersede',
            winner_id: winner.id,
            loser_ids: [loser.id],
          };
    const loserLabel =
      lastSeenOf(loser) < lastSeenOf(winner) ? 'the older one' : 'the one to replace';
    if (isPersonEdited(loser)) {
      leaveForReview({
        kind: label,
        ids,
        trigger: 'person_edited',
        ...(confidence !== undefined && { confidence }),
        reason: `They contradict each other, and a person edited ${loserLabel}: ${reason}`,
        proposed,
      });
      continue;
    }
    if (userLinked([loser])) {
      leaveForReview({
        kind: label,
        ids,
        trigger: 'user_linked',
        ...(confidence !== undefined && { confidence }),
        reason: `They contradict each other, but a relationship that belongs to one user links ${loserLabel}: ${reason}`,
        proposed,
      });
      continue;
    }
    if (label === 'changed' && isPersonEdited(winner)) {
      leaveForReview({
        kind: 'changed',
        ids,
        trigger: 'person_edited',
        ...(confidence !== undefined && { confidence }),
        reason: `The value changed, but a person edited the newer one, so it cannot keep the earlier value: ${reason}`,
        proposed,
      });
      continue;
    }
    if (
      conflictSettings.conflict_policy === 'review_all' ||
      (conflictSettings.conflict_policy === 'changed_only' && label === 'conflict')
    ) {
      leaveForReview({
        kind: label,
        ids,
        trigger: 'policy',
        ...(confidence !== undefined && { confidence }),
        reason:
          label === 'changed'
            ? `The value changed, and conflict resolution is set to review changes: ${reason}`
            : `They conflict, and conflict resolution is set to review conflicts: ${reason}`,
        proposed,
      });
      continue;
    }
    const effectiveConfidence: MaintenanceConfidence = confidence ?? 'high';
    if (CONFIDENCE_RANK[effectiveConfidence] < CONFIDENCE_RANK[conflictSettings.min_confidence]) {
      leaveForReview({
        kind: label,
        ids,
        trigger: 'low_confidence',
        confidence: effectiveConfidence,
        reason: `They may contradict each other (${effectiveConfidence} confidence), so a person should check: ${reason}`,
        proposed,
      });
      continue;
    }
    if (disagreesOnOccurrences) {
      leaveForReview({
        kind: 'conflict',
        ids,
        trigger: 'corroboration',
        ...(confidence !== undefined && { confidence }),
        reason: `They conflict, and the older one was seen in more memories: ${reason}`,
        proposed,
      });
      continue;
    }
    if (isExactTie && conflictSettings.on_tie === 'needs_review') {
      leaveForReview({
        kind: label,
        ids,
        trigger: 'tie',
        ...(confidence !== undefined && { confidence }),
        reason: `They contradict each other, and neither was seen later or in more memories: ${reason}`,
        proposed,
      });
      continue;
    }
    if (label === 'changed') {
      merge(item, winner, [loser], { content }, reason);
      continue;
    }
    claimed.add(winner.id);
    claimed.add(loser.id);
    discarded.add(loser.id);
    groups.push({
      item,
      writes: [{ id: winner.id, build: supersede(loser) }],
      moves: [],
      tombstones: [loser.id],
      changes: [
        { id: loser.id, change: 'superseded', reason: `Conflicts with ${winner.id}: ${reason}` },
      ],
    });
  }

  for (const { id, title, content, reason } of changeSet.rewrites) {
    const item = `rewrite of ${id}`;
    const lostIds = reviewed.get(id)?.lost_source_ids;
    const problem = lostIds ? problemWith([id]) : `${id} did not lose any memories`;
    if (problem) {
      rejected.push({ item, reason: problem });
      continue;
    }
    if (isPersonEdited(kiOf(id))) {
      rejected.push({ item, reason: 'a person edited it' });
      continue;
    }
    claimed.add(id);
    groups.push({
      item,
      writes: [{ id, build: rewrite({ title, content }, lostIds ?? []) }],
      moves: [],
      tombstones: [],
      changes: [{ id, change: 'rewritten', reason }],
    });
  }

  for (const { id, description, content, reason } of changeSet.summaries) {
    const item = `summary of ${id}`;
    const problem =
      reviewed.get(id)?.kind === 'entity' ? problemWith([id]) : `${id} is not a reviewed entity`;
    if (problem) {
      rejected.push({ item, reason: problem });
      continue;
    }
    if (isPersonEdited(kiOf(id))) {
      rejected.push({ item, reason: 'a person edited it' });
      continue;
    }
    claimed.add(id);
    groups.push({
      item,
      writes: [
        { id, build: rewrite({ description, content }, reviewed.get(id)?.lost_source_ids ?? []) },
      ],
      moves: [],
      tombstones: [],
      changes: [{ id, change: 'summarized', reason }],
    });
  }

  const listed = new Map(batch.relationships.map((link) => [link.id, link]));
  const removed = new Set<string>();
  const pairOf = ({ from, to }: { from: string; to: string }) => [from, to].sort().join('|');
  const isLive = (linkId: string) => {
    const stored = kis.get(linkId);
    return stored !== undefined && !isKiDeleted(stored);
  };
  for (const { id, reason } of changeSet.relationships) {
    const item = `relationship ${id}`;
    const link = listed.get(id);
    if (!link || !isLive(id) || removed.has(id)) {
      rejected.push({ item, reason: `${id} is not a relationship in the batch` });
      continue;
    }
    const twin = batch.relationships.find(
      (other) =>
        other.id !== id &&
        !removed.has(other.id) &&
        !plannedIds.has(other.id) &&
        isLive(other.id) &&
        pairOf(other) === pairOf(link)
    );
    if (!twin) {
      rejected.push({ item, reason: 'it is neither a duplicate nor the inverse of another' });
      continue;
    }
    removed.add(id);
    groups.push({
      item,
      writes: [],
      moves: [],
      tombstones: [id],
      changes: [{ id, change: 'tombstoned', reason }],
    });
  }

  for (const { group, absorbed } of pendingMoves) {
    group.moves = movesOf(absorbed);
  }

  return { groups, needsReview, reviewItems, rejected };
};
