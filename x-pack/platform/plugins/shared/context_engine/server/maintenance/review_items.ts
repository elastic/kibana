/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import type { MaintenanceConfidence } from '../../common/dreaming';
import type { MaintenanceReviewTrigger } from '../../common/step_types/gather_maintenance';
import type { ReviewItemKind } from '../../common/step_types/resolve_review_item';
import { isKiDeleted } from '../ai_indices/ki_revision';
import { kindOf, type DreamedKi } from '../dreaming/dreamed_ki';
import { shortHash } from '../dreaming/ids';
import { isVisibleInSpace } from '../dreaming/permissions';
import { toMaintenanceItem } from './gather';
import type { MaintenanceText } from './resolve_changes';

/** Characters of proposed content one part holds, so each stays small enough to index. */
const CONTENT_PART_LENGTH = 5000;

const KIND_TITLES: Readonly<Record<ReviewItemKind, string>> = {
  merge: 'Possible duplicates',
  changed: 'Changed value',
  conflict: 'Conflict',
};

/** A change memory maintenance left for a person to decide. */
export interface ReviewItem {
  kind: ReviewItemKind;
  trigger: MaintenanceReviewTrigger;
  confidence?: MaintenanceConfidence;
  reason: string;
  winnerId: string;
  loserIds: string[];
  /** The text the kept item would get. */
  text: MaintenanceText;
  fingerprint: string;
}

/** What a review item is listed as. */
export const reviewTitleOf = (kind: ReviewItemKind, items: readonly DreamedKi[]): string =>
  `${KIND_TITLES[kind]}: ${items.map(({ title }) => title).join(' / ')}`;

/** Proposed content in parts that are each small enough to index. */
export const contentPartsOf = (content: string): string[] =>
  chunk(Array.from(content), CONTENT_PART_LENGTH).map((characters) => characters.join(''));

/** Changes when what one of the items says does. */
export const fingerprintOf = (items: readonly DreamedKi[]): string =>
  shortHash(
    ...items
      .map(toMaintenanceItem)
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .flatMap(({ id, title, description = '', content = '' }) => [id, title, description, content])
  );

/** The facts or entities of a review item that still exist in the space. */
export const liveItemsOf = (
  { winnerId, loserIds }: Pick<ReviewItem, 'winnerId' | 'loserIds'>,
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
  { loserIds, fingerprint }: Pick<ReviewItem, 'loserIds' | 'fingerprint'>,
  items: readonly DreamedKi[]
): boolean => items.length !== loserIds.length + 1 || fingerprintOf(items) !== fingerprint;
