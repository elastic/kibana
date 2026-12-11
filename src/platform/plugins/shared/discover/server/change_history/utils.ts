/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { diffLines } from 'diff';
import { isEqual, omit } from 'lodash';
import type { ObjectChange } from '@kbn/change-history';
import type { AuthenticatedUser, SavedObject } from '@kbn/core/server';
import type { DiscoverSessionAttributes } from '@kbn/saved-search-plugin/server';
import { DISCOVER_SESSION_HISTORY_OBJECT_TYPE } from '../../common/constants';
import { getChangeHistoryClient, getChangeHistoryLogger } from './change_history_service';

export const INITIAL_HISTORY_SEQUENCE = 1;

// Max edit length (added + removed lines) before the line diff gives up
const MAX_DIFF_EDIT_LENGTH = 1000;

const toDiffText = (value: object): string => JSON.stringify(value, null, 2);

/**
 * Number of changed line blocks between two pretty-printed JSON snapshots.
 * Undefined if the line diff is too expensive to compute.
 */
export const countChangedLineBlocks = (previous: object, current: object): number | undefined => {
  const changes = diffLines(toDiffText(previous), toDiffText(current), {
    maxEditLength: MAX_DIFF_EDIT_LENGTH,
  });
  if (!changes) return undefined;

  let blocks = 0;
  let inChangedBlock = false;
  for (const { added, removed } of changes) {
    const isChanged = Boolean(added || removed);
    if (isChanged && !inChangedBlock) blocks++;
    inChangedBlock = isChanged;
  }
  return blocks;
};

type ContentSource = Pick<SavedObject<DiscoverSessionAttributes>, 'attributes' | 'references'>;

// Stored attributes have already been through JSON, which drops `undefined` values that the
// transforms still carry, so both sides are normalized before comparing. lodash `isEqual` treats
// arbitrary keys (e.g. a column named `toString`) as data, unlike `fast-deep-equal`.
const toStoredShape = ({ attributes, references }: ContentSource) => ({
  attributes: omit(JSON.parse(JSON.stringify(attributes)), 'historySequence'),
  references: JSON.parse(JSON.stringify(references)),
});

/** Whether the stored content differs between two versions; the history sequence is bookkeeping. */
export const hasContentChanged = (existing: ContentSource, next: ContentSource): boolean =>
  !isEqual(toStoredShape(existing), toStoredShape(next));

/**
 * Sequence for the next version of a session. A stored `historySequence` is continued; otherwise
 * (new or legacy sessions, or an ID recreated after a delete) it continues from the latest history
 * event, since history outlives the saved object.
 * Returns `undefined` when the history can't be read: the sequence can't be verified, so callers
 * must not persist or log one (a guessed value would repeat sequence numbers that already exist).
 */
export const getNextHistorySequence = async ({
  spaceId,
  sessionId,
  currentSequence,
}: {
  spaceId: string;
  sessionId: string;
  currentSequence: number | undefined;
}): Promise<number | undefined> => {
  if (typeof currentSequence === 'number') return currentSequence + 1;

  try {
    const client = await getChangeHistoryClient();
    const {
      items: [latestItem],
    } = await client.getHistory(spaceId, DISCOVER_SESSION_HISTORY_OBJECT_TYPE, sessionId, {
      size: 1,
    });
    const latest = latestItem?.object.sequence;
    return typeof latest === 'number' ? latest + 1 : INITIAL_HISTORY_SEQUENCE;
  } catch (e) {
    getChangeHistoryLogger()?.warn(
      `Unable to read change history sequence for Discover session ${sessionId}: ${e.message}`
    );
    return undefined;
  }
};

/** Logs a change after the primary write. Best-effort: a failure never fails the save. */
export const addToHistory = async ({
  user,
  spaceId,
  sessionId,
  snapshot,
  previousSnapshot,
  timestamp,
  sequence,
  restoredFrom,
  type = 'update',
}: {
  /** Null when security is disabled; the change is then recorded without an actor. */
  user: Pick<AuthenticatedUser, 'username' | 'profile_uid'> | null;
  spaceId: string;
  sessionId: string;
  /** Post-change state */
  snapshot: object;
  /** Pre-change state the change count is computed against; omitted for create and delete. */
  previousSnapshot?: object;
  timestamp: string;
  sequence: number;
  restoredFrom?: number;
  type?: 'create' | 'update' | 'delete';
}): Promise<void> => {
  try {
    const client = await getChangeHistoryClient();
    const change: ObjectChange = {
      objectType: DISCOVER_SESSION_HISTORY_OBJECT_TYPE,
      objectId: sessionId,
      sequence,
      timestamp,
      snapshot,
    };
    const changeCount = previousSnapshot
      ? countChangedLineBlocks(previousSnapshot, snapshot)
      : undefined;

    await client.log(change, {
      action: `discover_session_${type}`,
      username: user?.username ?? '',
      userProfileId: user?.profile_uid,
      spaceId,
      data: {
        metadata: {
          ...(changeCount !== undefined && { changeCount }),
          ...(typeof restoredFrom === 'number' && { restoredFrom }),
        },
      },
      // restores and deletes must be searchable immediately (listing, ID recreation)
      refresh: restoredFrom || type === 'delete' ? 'wait_for' : undefined,
    });
  } catch {
    // history is best-effort; a failed write must not fail the save
  }
};
