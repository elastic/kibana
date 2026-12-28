/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  SavedObjectsErrorHelpers,
  isSavedObjectErrorResult,
  type RequestHandlerContext,
  type SavedObject,
} from '@kbn/core/server';
import { SavedSearchType, type StoredDiscoverSession } from '@kbn/saved-search-plugin/common';
import type { DiscoverSessionAttributes } from '@kbn/saved-search-plugin/server';
import {
  addToHistory,
  getNextHistorySequence,
  hasContentChanged,
  INITIAL_HISTORY_SEQUENCE,
} from '../change_history/utils';
import { transformInternalDiscoverSessionOut } from './transforms/transform_discover_session_out';

const DEFAULT_SPACE_ID = 'default';

/**
 * Builds the history snapshot in the as-code shape, keeping inline data view IDs so a snapshot can
 * round-trip the saved state. Undefined if it can't be built (history is best-effort).
 */
const getHistorySnapshot = ({
  attributes,
  references,
}: Pick<SavedObject<DiscoverSessionAttributes>, 'attributes' | 'references'>):
  | object
  | undefined => {
  try {
    return transformInternalDiscoverSessionOut(attributes, references).sessionState;
  } catch {
    return undefined;
  }
};

/** Resolves a session and returns the headers needed for alias redirects and conflicts. */
export const resolveStoredDiscoverSession = async (
  requestContext: RequestHandlerContext,
  id: string
): Promise<{
  savedObject: SavedObject<DiscoverSessionAttributes>;
  resolveHeaders: Record<string, string>;
}> => {
  const { core } = await requestContext.resolve(['core']);
  const {
    saved_object: savedObject,
    outcome,
    alias_target_id: aliasTargetId,
    alias_purpose: aliasPurpose,
  } = await core.savedObjects.client.resolve<DiscoverSessionAttributes>(SavedSearchType, id);

  if (isSavedObjectErrorResult(savedObject)) {
    throw SavedObjectsErrorHelpers.createGenericNotFoundError(SavedSearchType, id);
  }

  const resolveHeaders: Record<string, string> = {
    'kbn-resolve-outcome': outcome,
  };
  if (aliasTargetId) {
    resolveHeaders['kbn-resolve-alias-target-id'] = aliasTargetId;
  }
  if (aliasPurpose) {
    resolveHeaders['kbn-resolve-purpose'] = aliasPurpose;
  }

  return { savedObject, resolveHeaders };
};

/** Reads the session with this exact ID without resolving aliases, or `undefined` if missing. */
export const getStoredDiscoverSession = async (
  requestContext: RequestHandlerContext,
  id: string
): Promise<SavedObject<DiscoverSessionAttributes> | undefined> => {
  const { core } = await requestContext.resolve(['core']);

  try {
    return await core.savedObjects.client.get<DiscoverSessionAttributes>(SavedSearchType, id);
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return undefined;
    }

    throw error;
  }
};

/** Creates a session with the given ID, or with a generated one. */
export const createStoredDiscoverSession = async (
  requestContext: RequestHandlerContext,
  { attributes, references }: StoredDiscoverSession,
  id?: string
): Promise<SavedObject<DiscoverSessionAttributes>> => {
  const { core } = await requestContext.resolve(['core']);
  const spaceId = core.savedObjects.client.getCurrentNamespace() ?? DEFAULT_SPACE_ID;

  // A recreated ID may still have history from a deleted session, so continue from it. Undefined
  // when the history can't be read: nothing is persisted or logged rather than guessing.
  const historySequence = id
    ? await getNextHistorySequence({ spaceId, sessionId: id, currentSequence: undefined })
    : INITIAL_HISTORY_SEQUENCE;

  const created = await core.savedObjects.client.create<DiscoverSessionAttributes>(
    SavedSearchType,
    { ...attributes, ...(historySequence !== undefined && { historySequence }) },
    { id, references }
  );

  const snapshot = getHistorySnapshot(created);
  if (snapshot && historySequence !== undefined) {
    await addToHistory({
      user: core.security.authc.getCurrentUser(),
      spaceId,
      sessionId: created.id,
      snapshot,
      sequence: historySequence,
      timestamp: created.updated_at ?? created.created_at ?? new Date().toISOString(),
      type: 'create',
    });
  }

  return created;
};

/**
 * Fully replaces the session with this exact ID and reads it back. `existing` is the session as
 * read by the caller: its version guards against concurrent writes, and its history sequence is
 * incremented in the same write (or carried forward when the content is unchanged).
 * A missing session is a not-found error; aliases are not resolved.
 */
export const updateStoredDiscoverSession = async (
  requestContext: RequestHandlerContext,
  id: string,
  { attributes, references }: StoredDiscoverSession,
  existing: SavedObject<DiscoverSessionAttributes>,
  /** The version this write restores, recorded in the history event. */
  restoredFrom?: number
): Promise<SavedObject<DiscoverSessionAttributes>> => {
  const { core } = await requestContext.resolve(['core']);
  const spaceId = core.savedObjects.client.getCurrentNamespace() ?? DEFAULT_SPACE_ID;

  // Unchanged content creates no new version
  const currentSequence = existing.attributes.historySequence;
  const hasChanged = hasContentChanged(existing, { attributes, references });
  const newSequence = hasChanged
    ? await getNextHistorySequence({ spaceId, sessionId: id, currentSequence })
    : undefined;
  // Attributes are fully replaced, so the stored sequence must be carried over
  const historySequence = newSequence ?? currentSequence;

  const newAttributes = {
    ...attributes,
    ...(historySequence !== undefined && { historySequence }),
  };
  const updated = await core.savedObjects.client.update<DiscoverSessionAttributes>(
    SavedSearchType,
    id,
    newAttributes,
    {
      references,
      mergeAttributes: false,
      // Optimistic concurrency: a 409 if the session changed since `existing` was read
      version: existing.version,
    }
  );

  // The event records what this write stored, not a later read that another save may have changed
  if (newSequence !== undefined) {
    const snapshot = getHistorySnapshot({ attributes: newAttributes, references });
    if (snapshot) {
      await addToHistory({
        user: core.security.authc.getCurrentUser(),
        spaceId,
        sessionId: id,
        snapshot,
        previousSnapshot: getHistorySnapshot(existing),
        sequence: newSequence,
        timestamp: updated.updated_at ?? new Date().toISOString(),
        restoredFrom,
      });
    }
  }

  const saved = await core.savedObjects.client.get<DiscoverSessionAttributes>(SavedSearchType, id);

  return saved;
};

/**
 * Deletes the session with this exact ID and returns it as it was before deletion.
 * A missing session is a not-found error; aliases are not resolved.
 */
export const deleteStoredDiscoverSession = async (
  requestContext: RequestHandlerContext,
  id: string
): Promise<SavedObject<DiscoverSessionAttributes>> => {
  const { core } = await requestContext.resolve(['core']);
  const savedObject = await core.savedObjects.client.get<DiscoverSessionAttributes>(
    SavedSearchType,
    id
  );

  await core.savedObjects.client.delete(SavedSearchType, id);
  // The SO client doesn't return a deletion timestamp, so this is the next-best thing
  const deletedAt = new Date().toISOString();

  const snapshot = getHistorySnapshot(savedObject);
  const spaceId = core.savedObjects.client.getCurrentNamespace() ?? DEFAULT_SPACE_ID;
  const sequence = snapshot
    ? await getNextHistorySequence({
        spaceId,
        sessionId: id,
        currentSequence: savedObject.attributes.historySequence,
      })
    : undefined;
  if (snapshot && sequence !== undefined) {
    await addToHistory({
      user: core.security.authc.getCurrentUser(),
      spaceId,
      sessionId: id,
      snapshot,
      sequence,
      timestamp: deletedAt,
      type: 'delete',
    });
  }

  return savedObject;
};
