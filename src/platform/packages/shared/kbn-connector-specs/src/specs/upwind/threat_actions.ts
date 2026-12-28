/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError } from 'axios';
import type { ConnectorSpec } from '../../connector_spec';
import { orgPath, segment, vendorRequest } from './client';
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
          (error as AxiosError).message =
            `${VENDOR} found no detection with ID ${input.detectionId}`;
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
      const { data } = await vendorRequest(ctx, {
        method: 'PATCH',
        path: orgPath(ctx, 'v1', `/threat-detections/${segment(input.detectionId)}`),
        data: { status: 'ARCHIVED' },
      });
      return data;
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
      return data;
    },
  },

  getStory: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getStory,
    input: StoryIdInputSchema,
    handler: async (ctx, input: StoryIdInput) => {
      try {
        const { data } = await vendorRequest(ctx, {
          method: 'GET',
          path: orgPath(ctx, 'v2', `/threats/stories/${segment(input.storyId)}`),
        });
        return data;
      } catch (error) {
        if (statusOf(error) === 404) {
          (error as AxiosError).message = `${VENDOR} found no story with ID ${input.storyId}`;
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
      const item =
        status === 'ARCHIVE'
          ? {
              id: storyId,
              status,
              status_reason: input.statusReason,
              detections_action: input.detectionsAction,
            }
          : { id: storyId, status };
      const { data } = await vendorRequest(ctx, {
        method: 'PATCH',
        path: orgPath(ctx, 'v2', '/threats/stories/bulk'),
        data: { items: [item] },
      });
      return data;
    },
  },
};
