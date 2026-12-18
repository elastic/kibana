/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  MAX_USER_ACTIONS_PER_PAGE,
  MAX_USER_ACTION_SEARCH_LENGTH,
  MAX_USER_ACTION_AUTHOR_LENGTH,
  MAX_USER_ACTION_AUTHORS_FILTER_LENGTH,
  MAX_USER_ACTION_SOURCES_FILTER_LENGTH,
  NO_ACTION_SOURCE_FILTERING_KEYWORD,
} from '../../../constants';
import { limitedArraySchema, limitedStringSchema, paginationSchema } from '../../../schema';
import type { CaseUserActionInjectedIdsSchema } from '../../domain/user_action/v1';
import {
  CaseUserActionBasicSchema,
  CaseUserActionInjectedDeprecatedIdsSchema,
  UserActionsSchema,
} from '../../domain/user_action/v1';
import { UserActionTypes } from '../../domain/user_action/action/v1';
import { ActionSourceTypes } from '../../domain/user_action/source/v1';
import type { UnifiedAttachment } from '../../domain/attachment/v2';

const UserActionAdditionalFindRequestFilterTypes = {
  action: 'action',
  alert: 'alert',
  user: 'user',
  attachment: 'attachment',
} as const;

const UserActionFindRequestTypes = {
  ...UserActionTypes,
  ...UserActionAdditionalFindRequestFilterTypes,
} as const;

type UserActionFindRequestTypeValue =
  (typeof UserActionFindRequestTypes)[keyof typeof UserActionFindRequestTypes];
const UserActionFindRequestTypesValues = Object.values(UserActionFindRequestTypes) as [
  UserActionFindRequestTypeValue,
  ...UserActionFindRequestTypeValue[],
];

const ActionSourceTypeValues = Object.values(ActionSourceTypes) as [string, ...string[]];
const UserActionFindRequestSourcesValues = [
  ...ActionSourceTypeValues,
  NO_ACTION_SOURCE_FILTERING_KEYWORD,
] as [string, ...string[]];

/**
 * User actions stats API
 */
export const CaseUserActionStatsSchema = lazySchema(() =>
  z.object({
    total: z.number(),
    total_deletions: z.number(),
    total_comments: z.number(),
    total_comment_deletions: z.number(),
    total_comment_creations: z.number(),
    total_hidden_comment_updates: z.number(),
    total_comment_updates: z.number(),
    /** Create and delete rows of thread replies; edits are in `total_comment_updates`. */
    total_replies: z.number().optional(),
    total_reply_creations: z.number().optional(),
    total_other_actions: z.number(),
    total_other_action_deletions: z.number(),
  })
);

export const CaseUserActionStatsResponseSchema = CaseUserActionStatsSchema;

/**
 * Deprecated APIs
 */
export const CaseUserActionDeprecatedResponseSchema = CaseUserActionBasicSchema.and(
  CaseUserActionInjectedDeprecatedIdsSchema
);
export const CaseUserActionsDeprecatedResponseSchema = z.array(
  CaseUserActionDeprecatedResponseSchema
);

/**
 * Find User Actions API
 */
export const UserActionFindRequestSchema = paginationSchema({
  maxPerPage: MAX_USER_ACTIONS_PER_PAGE,
}).extend({
  types: z.array(z.enum(UserActionFindRequestTypesValues)).optional(),
  sortOrder: z.enum(['desc', 'asc']).optional(),
});

export const UserActionFindResponseSchema = z.object({
  userActions: UserActionsSchema,
  page: z.number(),
  perPage: z.number(),
  total: z.number(),
});

export type CaseUserActionStats = z.infer<typeof CaseUserActionStatsSchema>;
export type CaseUserActionStatsResponse = z.infer<typeof CaseUserActionStatsResponseSchema>;
export type UserActionFindRequest = z.infer<typeof UserActionFindRequestSchema>;

export const UserActionInternalFindRequestSchema = UserActionFindRequestSchema.extend({
  authors: limitedArraySchema({
    codec: limitedStringSchema({
      fieldName: 'authors',
      min: 1,
      max: MAX_USER_ACTION_AUTHOR_LENGTH,
    }),
    fieldName: 'authors',
    min: 0,
    max: MAX_USER_ACTION_AUTHORS_FILTER_LENGTH,
  }).optional(),
  search: limitedStringSchema({
    fieldName: 'search',
    min: 1,
    max: MAX_USER_ACTION_SEARCH_LENGTH,
  }).optional(),
  sources: limitedArraySchema({
    codec: z.enum(UserActionFindRequestSourcesValues),
    fieldName: 'sources',
    min: 0,
    max: MAX_USER_ACTION_SOURCES_FILTER_LENGTH,
  }).optional(),
  /** Leaves out user-comment edit rows; the UI shows them in the comment's edit history instead. */
  hideCommentEdits: lazySchema(() =>
    z
      .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
      .optional()
  ),
  /** Leaves out thread replies; the UI shows them in the thread panel of their comment. */
  hideReplies: lazySchema(() =>
    z
      .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
      .optional()
  ),
});

/**
 * Attachment edit history API
 */
export const AttachmentHistoryResponseSchema = lazySchema(() =>
  z.object({
    userActions: UserActionsSchema,
  })
);

export type AttachmentHistoryResponse = z.infer<typeof AttachmentHistoryResponseSchema>;
export type UserActionInternalFindRequest = z.infer<typeof UserActionInternalFindRequestSchema>;
export type UserActionFindResponse = z.infer<typeof UserActionFindResponseSchema>;
export type CaseUserActionDeprecatedResponse = z.infer<
  typeof CaseUserActionDeprecatedResponseSchema
>;
export type CaseUserActionsDeprecatedResponse = z.infer<
  typeof CaseUserActionsDeprecatedResponseSchema
>;
export type UserActionFindRequestTypes = (typeof UserActionFindRequestTypesValues)[number];
export type UserActionFindRequestSources = (typeof UserActionFindRequestSourcesValues)[number];
export type UserActionWithResponse<T> = T & { id: string; version: string } & z.infer<
    typeof CaseUserActionInjectedIdsSchema
  >;

export interface UserActionInternalFindResponse extends UserActionFindResponse {
  latestAttachments: UnifiedAttachment[];
}
