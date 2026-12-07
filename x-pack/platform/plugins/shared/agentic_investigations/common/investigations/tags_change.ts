/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { MAX_TAGS_PER_INVESTIGATION, tagInputSchema } from './tags';

/** At most this many investigations per bulk call, the same as one list page. */
export const MAX_BULK_TAG_UPDATE_IDS = 100;

export const updateInvestigationTagsRequestSchema = z.object({
  add: z.array(tagInputSchema).max(MAX_TAGS_PER_INVESTIGATION).optional(),
  remove: z.array(tagInputSchema).max(MAX_TAGS_PER_INVESTIGATION).optional(),
});
export type UpdateInvestigationTagsRequest = z.infer<typeof updateInvestigationTagsRequestSchema>;

export interface UpdateInvestigationTagsResponse {
  conversation_id: string;
  tags: string[];
  user_tags: string[];
  removed_tags: string[];
}

export const bulkUpdateInvestigationTagsRequestSchema = updateInvestigationTagsRequestSchema.extend(
  { ids: z.array(z.string().min(1)).min(1).max(MAX_BULK_TAG_UPDATE_IDS) }
);
export type BulkUpdateInvestigationTagsRequest = z.infer<
  typeof bulkUpdateInvestigationTagsRequestSchema
>;

export interface BulkUpdateInvestigationTagsResponse {
  results: Array<{ id: string; ok: boolean; tags?: string[]; error?: string }>;
}

export const renameInvestigationTagRequestSchema = z.object({
  from: tagInputSchema,
  to: tagInputSchema,
});
export type RenameInvestigationTagRequest = z.infer<typeof renameInvestigationTagRequestSchema>;

export interface RenameInvestigationTagResponse {
  from: string;
  to: string;
  updated: number;
  failed: number;
}

/**
 * Written to the timeline when a person changes an investigation's tags, so the agent continuing
 * it knows which tags are human decisions.
 */
export const INVESTIGATION_TAGS_CHANGED_EVENT_TYPE = 'investigation_tags_changed' as const;

export const investigationTagsChangedEventSchema = z.object({
  added: z.array(z.string()),
  removed: z.array(z.string()),
});

export type InvestigationTagsChangedEventData = z.infer<typeof investigationTagsChangedEventSchema>;
