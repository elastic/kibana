/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError } from 'axios';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  failOnUpstreamErrors,
  orgPath,
  segment,
  toSearchPage,
  unexpectedResponse,
  vendorRequest,
} from './client';
import { VENDOR } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  DetectionIdInput,
  ListDetectionsInput,
  ListThreatEventsInput,
  SearchStoriesInput,
  StoryIdInput,
  UpdateStoryInput,
} from './types';
import {
  DetectionIdInputSchema,
  ListDetectionsInputSchema,
  ListThreatEventsInputSchema,
  SearchStoriesInputSchema,
  StoryIdInputSchema,
  UpdateStoryInputSchema,
} from './types';

interface Detection {
  id?: string;
  status?: string;
}
interface Story {
  id?: string;
  status?: string;
  status_reason?: string | null;
}

const statusOf = (error: unknown): number | undefined => (error as AxiosError)?.response?.status;

/** The time and filter query keys shared by the detections and threat events lists. */
const seenTimeParams = (input: ListDetectionsInput | ListThreatEventsInput) => ({
  severity: input.severity,
  category: input.category,
  'upwind-asset-id': input.upwindAssetId,
  'min-first-seen-time': input.minFirstSeenTime,
  'max-first-seen-time': input.maxFirstSeenTime,
  'min-last-seen-time': input.minLastSeenTime,
  'max-last-seen-time': input.maxLastSeenTime,
});

/** Reads one story ({items:[story]}). */
const readStory = async (
  ctx: ActionContext,
  action: string,
  storyId: string
): Promise<{ items: Story[] }> => {
  const { data } = await vendorRequest<{ items: Story[] }>(ctx, {
    method: 'GET',
    path: orgPath(ctx, 'v2', `/threats/stories/${segment(storyId)}`),
  });
  failOnUpstreamErrors(action, data);
  return data;
};

export const threatActions: ConnectorSpec['actions'] = {
  listDetections: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listDetections,
    input: ListDetectionsInputSchema,
    handler: async (ctx, input: ListDetectionsInput) => {
      const { data } = await vendorRequest<unknown[]>(ctx, {
        method: 'GET',
        path: orgPath(ctx, 'v1', '/threat-detections'),
        params: {
          // Repeated keys (status=OPEN&status=ARCHIVED): the spec's form style with explode (client.ts).
          status: input.status,
          type: input.type,
          'cloud-provider': input.cloudProvider,
          ...seenTimeParams(input),
        },
      });
      if (!Array.isArray(data)) throw unexpectedResponse(data);
      return { count: data.length, detections: data };
    },
  },

  getDetection: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getDetection,
    input: DetectionIdInputSchema,
    handler: async (ctx, input: DetectionIdInput) => {
      try {
        const { data } = await vendorRequest(ctx, {
          method: 'GET',
          path: orgPath(ctx, 'v1', `/threat-detections/${segment(input.detectionId)}`),
        });
        return data;
      } catch (error) {
        if (statusOf(error) === 404) {
          throw new Error(`${VENDOR} found no detection with ID ${input.detectionId}`);
        }
        throw error;
      }
    },
  },

  updateDetection: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateDetection,
    input: DetectionIdInputSchema,
    handler: async (ctx, input: DetectionIdInput) => {
      const { detectionId } = input;
      const path = orgPath(ctx, 'v1', `/threat-detections/${segment(detectionId)}`);
      const base = { requested: [detectionId], notFound: [] as string[] };
      let current: Detection;
      try {
        ({ data: current } = await vendorRequest<Detection>(ctx, {
          method: 'GET',
          path,
        }));
      } catch (error) {
        if (statusOf(error) === 404) {
          throw new Error(`${VENDOR} found none of the requested detections: ${detectionId}`);
        }
        throw error;
      }
      failOnUpstreamErrors('updateDetection', current);
      if (current.status === 'ARCHIVED') {
        return {
          ...base,
          outcome: 'skipped',
          skipped: [detectionId],
          id: detectionId,
          status: 'ARCHIVED',
          detection: current,
        };
      }
      const { data } = await vendorRequest<Detection>(ctx, {
        method: 'PATCH',
        path,
        data: { status: 'ARCHIVED' },
      });
      if (data.status !== 'ARCHIVED') {
        throw new Error(
          `${VENDOR} did not confirm that detection ${detectionId} is archived (status ${data.status})`
        );
      }
      return {
        ...base,
        outcome: 'archived',
        skipped: [],
        id: detectionId,
        status: data.status,
        detection: data,
      };
    },
  },

  listThreatEvents: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listThreatEvents,
    input: ListThreatEventsInputSchema,
    handler: async (ctx, input: ListThreatEventsInput) => {
      const page = input.page ?? 1;
      const { perPage } = input;
      const { data } = await vendorRequest<unknown[]>(ctx, {
        method: 'GET',
        path: orgPath(ctx, 'v1', '/threat-events'),
        params: {
          page: input.page,
          'per-page': perPage,
          'cloud-account-id': input.cloudAccountId,
          ...seenTimeParams(input),
        },
      });
      if (!Array.isArray(data)) throw unexpectedResponse(data);
      // The API returns no total or next link: a short page is the last one.
      return { page, perPage, count: data.length, isLastPage: data.length < perPage, events: data };
    },
  },

  searchStories: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchStories,
    input: SearchStoriesInputSchema,
    handler: async (ctx, input: SearchStoriesInput) => {
      const { data } = await vendorRequest(ctx, {
        method: 'POST',
        path: orgPath(ctx, 'v2', '/threats/stories/search'),
        params: { limit: input.limit, cursor: input.cursor, sort: input.sort },
        data: { conditions: input.conditions },
      });
      return toSearchPage(data, input.cursor);
    },
  },

  getStory: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getStory,
    input: StoryIdInputSchema,
    handler: async (ctx, input: StoryIdInput) => {
      try {
        return await readStory(ctx, 'getStory', input.storyId);
      } catch (error) {
        if (statusOf(error) === 404) {
          throw new Error(`${VENDOR} found no story with ID ${input.storyId}`);
        }
        throw error;
      }
    },
  },

  updateStories: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateStories,
    input: UpdateStoryInputSchema,
    handler: async (ctx, input: UpdateStoryInput) => {
      const { storyId, status } = input;
      const base = { requested: [storyId], notFound: [] as string[] };
      let current: { items: Story[] };
      try {
        current = await readStory(ctx, 'updateStories', storyId);
      } catch (error) {
        if (statusOf(error) === 404) {
          throw new Error(`${VENDOR} found none of the requested stories: ${storyId}`);
        }
        throw error;
      }
      const story = current.items[0];
      if (!story) {
        throw new Error(`${VENDOR} found none of the requested stories: ${storyId}`);
      }
      const target = status === 'ARCHIVE' ? 'ARCHIVED' : 'OPEN';
      // Upwind returns the story status in lower case (archived, open).
      if (story.status?.toUpperCase() === target) {
        return { ...base, outcome: 'skipped', skipped: [storyId], items: current.items };
      }
      const item =
        status === 'ARCHIVE'
          ? {
              id: storyId,
              status,
              status_reason: input.statusReason,
              detections_action: input.detectionsAction,
            }
          : { id: storyId, status };
      let data: { items: Story[] };
      try {
        ({ data } = await vendorRequest<{ items: Story[] }>(ctx, {
          method: 'PATCH',
          path: orgPath(ctx, 'v2', '/threats/stories/bulk'),
          data: { items: [item] },
        }));
      } catch (error) {
        if (statusOf(error) === 409) {
          throw new Error(
            `${VENDOR} refused to change story ${storyId} to ${target} (409 Conflict): it may already be in that state or have changed since it was read; check it with getStory`
          );
        }
        throw error;
      }
      // The bulk answer lists the stories it changed: report updated only for a confirmed change.
      const updated = data.items.find(({ id }) => id === storyId);
      if (updated?.status?.toUpperCase() !== target) {
        throw new Error(
          `${VENDOR} did not confirm that story ${storyId} is ${target} (status ${updated?.status})`
        );
      }
      return { ...base, outcome: 'updated', skipped: [], items: data.items };
    },
  },
};
