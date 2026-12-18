/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { catoRequest, getAccountId } from './client';
import {
  ADD_STORY_COMMENT,
  EVENTS_FEED,
  REVOKE_USER_SESSION,
  SITE_LOOKUP,
  STORY_GET,
  STORY_LIST,
  USER_LIST,
} from './queries';
import type {
  AddStoryCommentInput,
  GetStoryInput,
  ListEventsInput,
  ListSitesInput,
  ListStoriesInput,
  LookupUserInput,
  RevokeUserSessionInput,
} from './types';
import {
  AddStoryCommentInputSchema,
  GetStoryInputSchema,
  ListEventsInputSchema,
  ListSitesInputSchema,
  ListStoriesInputSchema,
  LookupUserInputSchema,
  RevokeUserSessionInputSchema,
} from './types';

interface UserListData {
  user: {
    userList: { items: Array<Record<string, unknown>>; pageInfo: { total?: number | null } };
  };
}

interface StoriesData {
  xdr: { stories: { paging: { total?: number | null }; items: Array<Record<string, unknown>> } };
}

interface EventsFeedData {
  eventsFeed: {
    marker?: string | null;
    fetchedCount: number;
    accounts?: Array<{
      id?: string;
      errorString?: string | null;
      records?: Array<Record<string, unknown>> | null;
    } | null> | null;
  };
}

interface SitesData {
  entityLookup: {
    total?: number | null;
    items: Array<{ description?: string | null; entity: { id: string; name?: string | null } }>;
  };
}

export const investigationActions: ConnectorSpec['actions'] = {
  lookupUser: {
    isTool: true,
    scope: 'read',
    description:
      'Find Cato users by exact email or by searchTerm (name, user principal name or email); with neither, list all users. Returns items[] with id (the numeric Cato user id that the user actions which change data take; those are not agent tools), displayName, email, userPrincipalName and userStatus, plus total. Page with from and limit.',
    input: LookupUserInputSchema,
    handler: async (ctx, input: LookupUserInput) => {
      const { email, searchTerm, from, limit } = input;
      const filter: Record<string, unknown> = {};
      if (email) filter.email = [{ eq: email }];
      if (searchTerm) filter.searchTerm = { search: searchTerm };
      const data = await catoRequest<UserListData>(ctx, 'lookupUser', USER_LIST, {
        accountId: getAccountId(ctx),
        input: { filter, paging: { from, limit } },
      });
      const { items, pageInfo } = data.user.userList;
      return { total: pageInfo.total ?? null, from, limit, items };
    },
  },

  revokeUserSession: {
    isTool: false,
    scope: 'destroy',
    description:
      'Sign out up to 100 Cato users by ending their active sessions (numeric user ids from lookupUser). Only users with Cato Client remote access can be revoked; Cato refuses other users. All or nothing: when one session cannot be revoked, Cato cancels the whole request. Users must sign in again; it cannot be undone. Returns status and the user ids sent.',
    input: RevokeUserSessionInputSchema,
    handler: async (ctx, input: RevokeUserSessionInput) => {
      const action = 'revokeUserSession';
      const userIds = [...new Set(input.userIds)];
      const data = await catoRequest<{
        user?: { revokeUserSession?: { status?: string } | null };
      }>(ctx, action, REVOKE_USER_SESSION, {
        accountId: getAccountId(ctx),
        userIds: userIds.map(Number),
      });
      const status = data.user?.revokeUserSession?.status;
      if (status !== 'SUCCESS') {
        throw new Error(
          `${action}: Cato returned ${status ?? 'no status'}; no session was revoked (the request is all or nothing)`
        );
      }
      return { status, userIds };
    },
  },

  listStories: {
    isTool: true,
    scope: 'read',
    description:
      'List Cato XDR stories (security incidents) in a time frame such as last.P1D, with optional status and severity filters. Each item has id, createdAt, updatedAt, summary and incident details (producerType, indication, criticality, status, sourceIp, site, user, entities). Page with from and limit; paging.total gives the total. Needs the Cato XDR licence.',
    input: ListStoriesInputSchema,
    handler: async (ctx, input: ListStoriesInput) => {
      const { timeFrame, timeFrameModifier, status, severity, from, limit } = input;
      const filter: Record<string, unknown> = {
        timeFrame: { time: timeFrame, ...(timeFrameModifier ? { timeFrameModifier } : {}) },
      };
      if (status) filter.status = { in: status };
      if (severity) filter.severity = { in: severity };
      const data = await catoRequest<StoriesData>(ctx, 'listStories', STORY_LIST, {
        accountId: getAccountId(ctx),
        input: { filter: [filter], paging: { from, limit } },
      });
      const { paging, items } = data.xdr.stories;
      return { paging: { from, limit, total: paging.total ?? null }, items };
    },
  },

  getStory: {
    isTool: true,
    scope: 'read',
    description:
      'Get one Cato XDR story by storyId: incident details, entities, timeline and investigationDetails with the last user and managed comments. An unknown id fails with a not found error. Needs the Cato XDR licence.',
    input: GetStoryInputSchema,
    handler: async (ctx, input: GetStoryInput) => {
      const data = await catoRequest<{ xdr?: { story?: Record<string, unknown> | null } }>(
        ctx,
        'getStory',
        STORY_GET,
        { accountId: getAccountId(ctx), storyId: input.storyId }
      );
      const story = data.xdr?.story;
      if (!story) {
        throw new Error(`getStory: story ${input.storyId} not found`);
      }
      return { story };
    },
  },

  addStoryComment: {
    isTool: false,
    scope: 'write',
    description:
      'Add a comment to a Cato XDR story (storyId, text, optional author). Each call adds a new comment. Returns the comment id, text and createdAt. Needs the Stories editor permission and the XDR licence.',
    input: AddStoryCommentInputSchema,
    handler: async (ctx, input: AddStoryCommentInput) => {
      const { storyId, text, author } = input;
      const data = await catoRequest<{
        xdr?: { addStoryComment?: { comment?: Record<string, unknown> } | null };
      }>(ctx, 'addStoryComment', ADD_STORY_COMMENT, {
        accountId: getAccountId(ctx),
        input: { storyId, text, type: 'USER', ...(author ? { author } : {}) },
      });
      const comment = data.xdr?.addStoryComment?.comment;
      if (!comment) {
        throw new Error('addStoryComment: the Cato API returned no comment');
      }
      return { storyId, comment };
    },
  },

  listEvents: {
    isTool: false,
    scope: 'read',
    description:
      'Read raw events from the Cato Events Feed queue (about the last 3 days, up to 3000 events per call). Pass the marker from the previous call to continue; the first call without a marker returns the current queue position and usually no events. Optional eventType and eventSubType filters. Returns marker, fetchedCount and records[] (time, fieldsMap). Needs the Event Feed enabled in the Cato console.',
    input: ListEventsInputSchema,
    handler: async (ctx, input: ListEventsInput) => {
      const action = 'listEvents';
      const { marker, eventType, eventSubType } = input;
      const filters = [];
      if (eventType) filters.push({ fieldName: 'event_type', operator: 'is', values: [eventType] });
      if (eventSubType) {
        filters.push({ fieldName: 'event_sub_type', operator: 'is', values: [eventSubType] });
      }
      const data = await catoRequest<EventsFeedData>(ctx, action, EVENTS_FEED, {
        accountIds: [getAccountId(ctx)],
        marker: marker ?? null,
        filters,
      });
      const feed = data.eventsFeed;
      // accounts and records are nullable in the Cato schema.
      const accounts = (feed.accounts ?? []).filter((account) => account !== null);
      const failed = accounts.find((account) => account?.errorString);
      if (failed) {
        throw new Error(`${action}: ${failed.errorString}`);
      }
      const records = accounts.flatMap((account) => account?.records ?? []);
      return { marker: feed.marker ?? null, fetchedCount: feed.fetchedCount, records };
    },
  },

  listSites: {
    isTool: true,
    scope: 'read',
    description:
      'List the sites of the Cato account with an optional name search. Returns items[] with id, name and description, plus total. Page with from and limit (default 50).',
    input: ListSitesInputSchema,
    handler: async (ctx, input: ListSitesInput) => {
      const { search, from, limit } = input;
      const data = await catoRequest<SitesData>(ctx, 'listSites', SITE_LOOKUP, {
        accountId: getAccountId(ctx),
        search: search ?? '',
        from,
        limit,
      });
      const { total, items } = data.entityLookup;
      return {
        total: total ?? null,
        from,
        limit,
        items: items.map(({ description, entity }) => ({
          id: entity.id,
          name: entity.name ?? null,
          description: description ?? null,
        })),
      };
    },
  },
};
