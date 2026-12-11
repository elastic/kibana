/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk, isEqual, pick } from 'lodash';
import {
  MAINTENANCE_CONFIDENCE_LEVELS,
  REVIEW_ITEM_KI_TYPE,
  type MaintenanceConfidence,
} from '../../common/dreaming';
import {
  REVIEW_ITEM_KINDS,
  type ListReviewItemsResponse,
  type ReviewItem,
  type ReviewItemKind,
} from '../../common/http_api/review_items';
import { kiUri } from '../../common/ki_uri';
import {
  MAINTENANCE_REVIEW_TRIGGERS,
  type MaintenanceReviewTrigger,
} from '../../common/step_types/gather_maintenance';
import { MAX_KI_TITLE_LENGTH } from '../../common/step_types/ki';
import { isKiDeleted } from '../ai_indices/ki_revision';
import { writeKi, type ApplyContext, type BuildDocument } from '../dreaming/apply';
import { kindOf, type DreamedKi } from '../dreaming/dreamed_ki';
import { shortHash } from '../dreaming/ids';
import { derivedPermissions, isVisibleInSpace } from '../dreaming/permissions';
import { toMaintenanceItem } from './gather';
import type { MaintenanceReader } from './reader';
import type { MaintenanceHeldChange, MaintenanceText } from './resolve_changes';

const KIND_ATTRIBUTE = 'review.kind';
const TRIGGER_ATTRIBUTE = 'review.trigger';
const CONFIDENCE_ATTRIBUTE = 'review.confidence';
const WINNER_ID_ATTRIBUTE = 'review.winner_id';
const LOSER_IDS_ATTRIBUTE = 'review.loser_ids';
const PROPOSED_TITLE_ATTRIBUTE = 'review.proposed_title';
const PROPOSED_DESCRIPTION_ATTRIBUTE = 'review.proposed_description';
/** Kept out of `content`, which search and recall read as knowledge. */
const PROPOSED_CONTENT_ATTRIBUTE = 'review.proposed_content';
/** Characters of proposed content one attribute value holds, so each stays small enough to index. */
const CONTENT_CHUNK_LENGTH = 5000;
const FINGERPRINT_ATTRIBUTE = 'review.fingerprint';

const READ_PAGE_SIZE = 200;

const KIND_TITLES: Readonly<Record<ReviewItemKind, string>> = {
  merge: 'Possible duplicates',
  changed: 'Changed value',
  conflict: 'Conflict',
};

const COMPARED_FIELDS = [
  'type',
  'title',
  'description',
  'attributes',
  'references',
  'permissions',
] as const;

/** A review item as it is stored in the AI index. */
export interface StoredReviewItem {
  id: string;
  kind: ReviewItemKind;
  trigger: MaintenanceReviewTrigger;
  confidence?: MaintenanceConfidence;
  reason: string;
  winnerId: string;
  loserIds: string[];
  /** The text the kept item would get. */
  text: MaintenanceText;
  fingerprint: string;
  updatedAt?: string;
}

const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (values as readonly string[]).includes(value);

/** The KI id of the review item of a set of facts or entities, whatever the change proposed for them. */
export const reviewItemId = (itemIds: readonly string[]): string =>
  `review-${shortHash(...[...itemIds].sort())}`;

/** Changes when what one of the items says does. */
export const fingerprintOf = (items: readonly DreamedKi[]): string =>
  shortHash(
    ...items
      .map(toMaintenanceItem)
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .flatMap(({ id, title, description = '', content = '' }) => [id, title, description, content])
  );

/** The review item to store for a change left for a person; undefined when it has no proposal. */
export const reviewItemOf = (
  { review, text }: MaintenanceHeldChange,
  kis: ReadonlyMap<string, DreamedKi>,
  spaceId: string
): { id: string; build: BuildDocument } | undefined => {
  const { kind, trigger, confidence, reason, proposed } = review;
  if (kind === 'lost_sources' || !proposed) {
    return undefined;
  }
  const itemIds = [proposed.winner_id, ...proposed.loser_ids];
  const items = itemIds.flatMap((itemId) => kis.get(itemId) ?? []);
  if (items.length !== itemIds.length) {
    return undefined;
  }
  const id = reviewItemId(itemIds);
  const permissions = derivedPermissions(
    items.map((item) => item.permissions),
    spaceId
  );
  const document: Omit<DreamedKi, 'governance'> = {
    id,
    type: REVIEW_ITEM_KI_TYPE,
    title: `${KIND_TITLES[kind]}: ${items.map(({ title }) => title).join(' / ')}`.slice(
      0,
      MAX_KI_TITLE_LENGTH
    ),
    description: reason,
    attributes: {
      [KIND_ATTRIBUTE]: kind,
      [TRIGGER_ATTRIBUTE]: trigger,
      ...(confidence !== undefined && { [CONFIDENCE_ATTRIBUTE]: confidence }),
      [WINNER_ID_ATTRIBUTE]: proposed.winner_id,
      [LOSER_IDS_ATTRIBUTE]: [...proposed.loser_ids],
      ...(text.title !== undefined && { [PROPOSED_TITLE_ATTRIBUTE]: text.title }),
      ...(text.description !== undefined && {
        [PROPOSED_DESCRIPTION_ATTRIBUTE]: text.description,
      }),
      ...(text.content !== undefined && {
        [PROPOSED_CONTENT_ATTRIBUTE]: chunk(Array.from(text.content), CONTENT_CHUNK_LENGTH).map(
          (characters) => characters.join('')
        ),
      }),
      [FINGERPRINT_ATTRIBUTE]: fingerprintOf(items),
    },
    references: itemIds.map((itemId) => ({ uri: kiUri(itemId), relation: 'relates_to' })),
    ...(permissions && { permissions }),
  };
  return {
    id,
    build: (current) =>
      current && isEqual(pick(current, COMPARED_FIELDS), pick(document, COMPARED_FIELDS))
        ? undefined
        : document,
  };
};

/** Stores a review item for each change left for a person, replacing the one stored for the same items. */
export const storeReviewItems = async (
  context: ApplyContext,
  held: readonly MaintenanceHeldChange[],
  kis: ReadonlyMap<string, DreamedKi>
): Promise<void> => {
  for (const heldChange of held) {
    const reviewItem = reviewItemOf(heldChange, kis, context.spaceId);
    if (reviewItem) {
      await writeKi({ ...context, audience: 'own' }, reviewItem.id, reviewItem.build);
    }
  }
};

export const parseReviewItem = (ki: DreamedKi): StoredReviewItem | undefined => {
  const { attributes = {} } = ki;
  const kind = attributes[KIND_ATTRIBUTE];
  const trigger = attributes[TRIGGER_ATTRIBUTE];
  const confidence = attributes[CONFIDENCE_ATTRIBUTE];
  const winnerId = attributes[WINNER_ID_ATTRIBUTE];
  const loserIds = attributes[LOSER_IDS_ATTRIBUTE];
  const title = attributes[PROPOSED_TITLE_ATTRIBUTE];
  const description = attributes[PROPOSED_DESCRIPTION_ATTRIBUTE];
  const content = attributes[PROPOSED_CONTENT_ATTRIBUTE];
  const fingerprint = attributes[FINGERPRINT_ATTRIBUTE];
  if (
    ki.type !== REVIEW_ITEM_KI_TYPE ||
    !isOneOf(REVIEW_ITEM_KINDS, kind) ||
    !isOneOf(MAINTENANCE_REVIEW_TRIGGERS, trigger) ||
    typeof winnerId !== 'string' ||
    !Array.isArray(loserIds) ||
    loserIds.length === 0 ||
    typeof fingerprint !== 'string'
  ) {
    return undefined;
  }
  return {
    id: ki.id,
    kind,
    trigger,
    ...(isOneOf(MAINTENANCE_CONFIDENCE_LEVELS, confidence) && { confidence }),
    reason: ki.description ?? '',
    winnerId,
    loserIds,
    text: {
      ...(typeof title === 'string' && { title }),
      ...(typeof description === 'string' && { description }),
      ...(Array.isArray(content) && { content: content.join('') }),
    },
    fingerprint,
    ...(typeof ki.updated_at === 'string' && { updatedAt: ki.updated_at }),
  };
};

/** The facts or entities of a review item that still exist in the space. */
export const liveItemsOf = (
  { winnerId, loserIds }: StoredReviewItem,
  kis: ReadonlyMap<string, DreamedKi>,
  spaceId: string
): DreamedKi[] =>
  [winnerId, ...loserIds].flatMap((itemId) => {
    const ki = kis.get(itemId);
    return ki &&
      !isKiDeleted(ki) &&
      kindOf(ki) !== undefined &&
      isVisibleInSpace(ki.permissions, spaceId)
      ? [ki]
      : [];
  });

/** Whether an item was deleted or says something else than when the change was proposed. */
export const isStale = (
  { loserIds, fingerprint }: StoredReviewItem,
  items: readonly DreamedKi[]
): boolean => items.length !== loserIds.length + 1 || fingerprintOf(items) !== fingerprint;

const toReviewItem = (stored: StoredReviewItem, items: readonly DreamedKi[]): ReviewItem => {
  const { id, kind, trigger, confidence, reason, winnerId, loserIds, text, updatedAt } = stored;
  return {
    id,
    kind,
    trigger,
    ...(confidence !== undefined && { confidence }),
    reason,
    proposed: { winner_id: winnerId, loser_ids: loserIds, ...text },
    items: items.map(toMaintenanceItem),
    stale: isStale(stored, items),
    ...(updatedAt !== undefined && { updated_at: updatedAt }),
  };
};

/** One page of the review items of an AI index, by id, each with its facts or entities as they are now. */
export const listReviewItems = async ({
  reader,
  spaceId,
  size,
  after,
}: {
  reader: Pick<MaintenanceReader, 'reviewItems' | 'latestByIds'>;
  spaceId: string;
  size: number;
  after?: string;
}): Promise<ListReviewItemsResponse> => {
  const stored: StoredReviewItem[] = [];
  let cursor = after;
  let exhausted = false;
  while (stored.length < size && !exhausted) {
    const page = await reader.reviewItems(cursor, READ_PAGE_SIZE);
    exhausted = page.length < READ_PAGE_SIZE;
    for (const [position, ki] of page.entries()) {
      cursor = ki.id;
      const parsed = isKiDeleted(ki) ? undefined : parseReviewItem(ki);
      if (parsed) {
        stored.push(parsed);
      }
      if (stored.length === size) {
        exhausted = exhausted && position === page.length - 1;
        break;
      }
    }
  }
  const kis = await reader.latestByIds(
    stored.flatMap(({ winnerId, loserIds }) => [winnerId, ...loserIds])
  );
  return {
    items: stored.map((item) => toReviewItem(item, liveItemsOf(item, kis, spaceId))),
    ...(!exhausted && cursor !== undefined && { next_after: cursor }),
  };
};
