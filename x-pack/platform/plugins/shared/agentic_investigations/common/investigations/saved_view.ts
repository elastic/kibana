/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { INVESTIGATIONS_SORT_FIELDS } from './constants';

const MAX_VIEW_NAME_LENGTH = 100;
const MAX_VIEW_VALUES = 20;
const MAX_VIEW_TEXT_LENGTH = 256;

const valueList = lazySchema(() =>
  z.array(z.string().min(1).max(MAX_VIEW_TEXT_LENGTH)).max(MAX_VIEW_VALUES)
);

/** What a saved view stores: search text, filters, sort and the visible columns. */
export const investigationViewStateSchema = lazySchema(() =>
  z.object({
    query: z.string().max(MAX_VIEW_TEXT_LENGTH).optional(),
    status: valueList.optional(),
    severity: valueList.optional(),
    /** User profile uids, `none`, or `me` (resolved to the viewing user when the view is applied). */
    assignee: valueList.optional(),
    has_pending_proposal: z.boolean().optional(),
    proposal_category: valueList.optional(),
    /** Impacted entity names or ids. */
    entity: valueList.optional(),
    /** Relative range such as `now-7d`, applied to creation time. */
    created_range: z.string().max(MAX_VIEW_TEXT_LENGTH).optional(),
    sort_field: z.enum(INVESTIGATIONS_SORT_FIELDS).optional(),
    sort_order: z.enum(['asc', 'desc']).optional(),
    columns: valueList.optional(),
  })
);
export type InvestigationViewState = z.output<typeof investigationViewStateSchema>;

export const createInvestigationViewRequestSchema = lazySchema(() =>
  z.object({
    name: z.string().trim().min(1).max(MAX_VIEW_NAME_LENGTH),
    state: investigationViewStateSchema,
  })
);
export type CreateInvestigationViewRequest = z.output<typeof createInvestigationViewRequestSchema>;

export const updateInvestigationViewRequestSchema = lazySchema(() =>
  z.object({
    name: z.string().trim().min(1).max(MAX_VIEW_NAME_LENGTH).optional(),
    state: investigationViewStateSchema.optional(),
  })
);
export type UpdateInvestigationViewRequest = z.output<typeof updateInvestigationViewRequestSchema>;

export interface InvestigationView {
  id: string;
  name: string;
  state: InvestigationViewState;
  created_at: string;
  updated_at: string;
}

export interface ListInvestigationViewsResponse {
  views: InvestigationView[];
}
