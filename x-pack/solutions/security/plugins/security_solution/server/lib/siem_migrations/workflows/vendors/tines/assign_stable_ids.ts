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
  readonly title: string;
  readonly data: string;
}

export interface AssignedTinesStory {
  readonly story: TinesStoryExport;
  readonly stableId: string;
}

interface BareSlugOwner {
  readonly guid?: string;
}

interface AssignmentState {
  readonly spaceId: string;
  readonly existingByGuid: Map<string, string>;
  readonly bareOwners: Map<string, BareSlugOwner>;
  readonly results: AssignedTinesStory[];
  readonly batchIndexByGuid: Map<string, number>;
  readonly batchIndexByStableId: Map<string, number>;
}

const readGuid = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

const readStoredGuid = (data: string): string | undefined => {
  try {
    const parsed: unknown = JSON.parse(data);
    if (typeof parsed !== 'object' || parsed == null || Array.isArray(parsed)) {
      return undefined;
    }
    return readGuid((parsed as { guid?: unknown }).guid);
  } catch {
    return undefined;
  }
};

const sameStory = (ownerGuid: string | undefined, incomingGuid: string | undefined): boolean => {
  if (incomingGuid != null && ownerGuid != null) {
    return incomingGuid === ownerGuid;
  }
  return incomingGuid == null && ownerGuid == null;
};

const shortIdFor = (spaceId: string, storyName: string, guid?: string): string | undefined => {
  try {
    return getStableWorkflowId({ vendor: VENDOR, spaceId, storyName, guid });
  } catch (error) {
    if (error instanceof StableWorkflowIdError) {
      return undefined;
    }
    throw error;
  }
};

const collisionError = (storyName: string): StableWorkflowIdError =>
  new StableWorkflowIdError(
    `Cannot build a stable workflow id for story "${storyName}" because another story already uses that name and this story has no guid`
  );

const indexExistingStories = (
  spaceId: string,
  existing: readonly ExistingSpaceWorkflow[]
): Pick<AssignmentState, 'existingByGuid' | 'bareOwners'> => {
  const existingByGuid = new Map<string, string>();
  const bareOwners = new Map<string, BareSlugOwner>();
  for (const item of existing) {
    const guid = readStoredGuid(item.data);
    if (guid != null && !existingByGuid.has(guid)) {
      existingByGuid.set(guid, item.originalWorkflowId);
    }
    const shortId = shortIdFor(spaceId, item.title, guid);
    if (shortId != null && item.originalWorkflowId === shortId && !bareOwners.has(shortId)) {
      bareOwners.set(shortId, { guid });
    }
  }
  return { existingByGuid, bareOwners };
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
  const bareOwner = state.bareOwners.get(shortId);
  const taken = bareOwner != null && !sameStory(bareOwner.guid, guid);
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
  if (batchIndex != null && current != null && guid != null && current.stableId === stableId) {
    replaceResult(state, batchIndex, story, stableId);
    state.batchIndexByGuid.set(guid, batchIndex);
    return;
  }

  if (guid != null) {
    state.batchIndexByGuid.set(guid, state.results.length);
  }
  state.batchIndexByStableId.set(stableId, state.results.length);
  state.results.push({ story, stableId });
  const shortId = getStableWorkflowId({
    vendor: VENDOR,
    spaceId: state.spaceId,
    storyName: story.name,
    guid,
  });
  if (stableId === shortId) {
    state.bareOwners.set(shortId, { guid });
  }
};

/** Assigns one stable id per story and embedded sub-story, reusing a stored id for the same guid. */
export const assignStableWorkflowIds = (
  stories: readonly TinesStoryExport[],
  {
    spaceId,
    existing,
  }: { readonly spaceId: string; readonly existing: readonly ExistingSpaceWorkflow[] }
): AssignedTinesStory[] => {
  const indexed = indexExistingStories(spaceId, existing);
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
