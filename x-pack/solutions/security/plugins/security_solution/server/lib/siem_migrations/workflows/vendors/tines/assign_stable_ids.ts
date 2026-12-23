/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TinesStoryExport } from '../../../../../../common/siem_migrations/model/vendor/workflows/tines.gen';
import { collectStories } from '../../../../../../common/siem_migrations/parsers/tines/parser';
import { StableWorkflowIdError, getStableWorkflowId } from '../../util/stable_workflow_id';

const VENDOR = 'tines' as const;

export interface ExistingSpaceWorkflow {
  readonly originalWorkflowId: string;
  readonly guid?: string;
}

export interface AssignedTinesStory {
  readonly story: TinesStoryExport;
  readonly stableId: string;
}

export interface StableIdLookupKeys {
  readonly guids: string[];
  readonly ids: string[];
}

interface IdOwner {
  readonly guid?: string;
}

interface AssignmentState {
  readonly spaceId: string;
  readonly existingByGuid: Map<string, string>;
  readonly occupied: Map<string, IdOwner>;
  readonly results: AssignedTinesStory[];
  readonly batchIndexByGuid: Map<string, number>;
  readonly batchIndexByStableId: Map<string, number>;
}

const readGuid = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

const sameStory = (ownerGuid: string | undefined, incomingGuid: string | undefined): boolean => {
  if (incomingGuid != null && ownerGuid != null) {
    return incomingGuid === ownerGuid;
  }
  return incomingGuid == null && ownerGuid == null;
};

const collisionError = (storyName: string): StableWorkflowIdError =>
  new StableWorkflowIdError(
    `Cannot build a stable workflow id for story "${storyName}" because another story already uses that name and this story has no guid`
  );

const finalIdError = (storyName: string): StableWorkflowIdError =>
  new StableWorkflowIdError(
    `Cannot build a stable workflow id for story "${storyName}" because another story already uses that id`
  );

const claim = (
  state: AssignmentState,
  stableId: string,
  guid: string | undefined,
  storyName: string
): void => {
  const owner = state.occupied.get(stableId);
  if (owner != null && !sameStory(owner.guid, guid)) {
    throw finalIdError(storyName);
  }
  state.occupied.set(stableId, { guid });
};

/** Guids and candidate stable ids to load before assignment. The suffixed id is included when it fits. */
export const collectStableIdLookupKeys = (
  stories: readonly TinesStoryExport[],
  spaceId: string
): StableIdLookupKeys => {
  const guids = new Set<string>();
  const ids = new Set<string>();
  for (const story of stories.flatMap(collectStories)) {
    const guid = readGuid(story.guid);
    if (guid != null) {
      guids.add(guid);
    }
    let shortId: string | undefined;
    try {
      shortId = getStableWorkflowId({ vendor: VENDOR, spaceId, storyName: story.name, guid });
    } catch (error) {
      if (!(error instanceof StableWorkflowIdError)) {
        throw error;
      }
    }
    if (shortId != null) {
      ids.add(shortId);
    }
    if (guid != null && shortId != null) {
      try {
        ids.add(
          getStableWorkflowId({
            vendor: VENDOR,
            spaceId,
            storyName: story.name,
            guid,
            withGuid: true,
          })
        );
      } catch (error) {
        if (!(error instanceof StableWorkflowIdError)) {
          throw error;
        }
      }
    }
  }
  return { guids: [...guids], ids: [...ids] };
};

const indexExistingStories = (
  existing: readonly ExistingSpaceWorkflow[]
): Pick<AssignmentState, 'existingByGuid' | 'occupied'> => {
  const existingByGuid = new Map<string, string>();
  const occupied = new Map<string, IdOwner>();
  for (const item of existing) {
    const guid = readGuid(item.guid);
    if (guid != null && !existingByGuid.has(guid)) {
      existingByGuid.set(guid, item.originalWorkflowId);
    }
    if (!occupied.has(item.originalWorkflowId)) {
      occupied.set(item.originalWorkflowId, { guid });
    }
  }
  return { existingByGuid, occupied };
};

const replaceResult = (
  state: AssignmentState,
  batchIndex: number,
  story: TinesStoryExport,
  stableId: string
): void => {
  state.results[batchIndex] = { story, stableId };
};

const reuseKnownGuid = (state: AssignmentState, story: TinesStoryExport, guid: string): boolean => {
  const storedId = state.existingByGuid.get(guid);
  if (storedId != null) {
    claim(state, storedId, guid, story.name);
    const batchIndex = state.batchIndexByGuid.get(guid);
    if (batchIndex != null) {
      replaceResult(state, batchIndex, story, storedId);
    } else {
      state.batchIndexByGuid.set(guid, state.results.length);
      state.batchIndexByStableId.set(storedId, state.results.length);
      state.results.push({ story, stableId: storedId });
    }
    return true;
  }

  const batchIndex = state.batchIndexByGuid.get(guid);
  const current = batchIndex == null ? undefined : state.results[batchIndex];
  if (batchIndex == null || current == null) {
    return false;
  }
  replaceResult(state, batchIndex, story, current.stableId);
  return true;
};

const idForNewStory = (state: AssignmentState, story: TinesStoryExport, guid?: string): string => {
  const shortId = getStableWorkflowId({
    vendor: VENDOR,
    spaceId: state.spaceId,
    storyName: story.name,
    guid,
  });
  const shortOwner = state.occupied.get(shortId);
  const taken = shortOwner != null && !sameStory(shortOwner.guid, guid);
  if (!taken) {
    if (guid == null && state.batchIndexByStableId.has(shortId)) {
      throw collisionError(story.name);
    }
    return shortId;
  }
  if (guid == null) {
    throw collisionError(story.name);
  }
  const stableId = getStableWorkflowId({
    vendor: VENDOR,
    spaceId: state.spaceId,
    storyName: story.name,
    guid,
    withGuid: true,
  });
  if (stableId === shortId) {
    throw collisionError(story.name);
  }
  const suffixOwner = state.occupied.get(stableId);
  if (suffixOwner != null && !sameStory(suffixOwner.guid, guid)) {
    throw finalIdError(story.name);
  }
  const batchIndex = state.batchIndexByStableId.get(stableId);
  const current = batchIndex == null ? undefined : state.results[batchIndex];
  if (current != null && !sameStory(readGuid(current.story.guid), guid)) {
    throw finalIdError(story.name);
  }
  return stableId;
};

const recordNewStory = (
  state: AssignmentState,
  story: TinesStoryExport,
  guid: string | undefined,
  stableId: string
): void => {
  const batchIndex = state.batchIndexByStableId.get(stableId);
  const current = batchIndex == null ? undefined : state.results[batchIndex];
  if (batchIndex != null && current != null) {
    if (!sameStory(readGuid(current.story.guid), guid)) {
      throw finalIdError(story.name);
    }
    replaceResult(state, batchIndex, story, stableId);
    if (guid != null) {
      state.batchIndexByGuid.set(guid, batchIndex);
    }
    claim(state, stableId, guid, story.name);
    return;
  }

  if (guid != null) {
    state.batchIndexByGuid.set(guid, state.results.length);
  }
  state.batchIndexByStableId.set(stableId, state.results.length);
  state.results.push({ story, stableId });
  claim(state, stableId, guid, story.name);
};

/** Assigns one stable id per story and embedded sub-story, reusing a stored id for the same guid. */
export const assignStableWorkflowIds = (
  stories: readonly TinesStoryExport[],
  {
    spaceId,
    existing,
  }: { readonly spaceId: string; readonly existing: readonly ExistingSpaceWorkflow[] }
): AssignedTinesStory[] => {
  const indexed = indexExistingStories(existing);
  const state: AssignmentState = {
    spaceId,
    ...indexed,
    results: [],
    batchIndexByGuid: new Map(),
    batchIndexByStableId: new Map(),
  };

  for (const story of stories.flatMap(collectStories)) {
    const guid = readGuid(story.guid);
    if (guid == null || !reuseKnownGuid(state, story, guid)) {
      recordNewStory(state, story, guid, idForNewStory(state, story, guid));
    }
  }

  return state.results;
};
