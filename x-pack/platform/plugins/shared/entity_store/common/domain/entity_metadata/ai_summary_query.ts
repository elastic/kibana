/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { AI_SUMMARY_RESOLVED_GROUP_VARIANT_ID } from './ai_summary_metadata';

export type AiSummaryVariantMode = 'single' | 'resolved';

const AI_SUMMARY_VARIANT_ID_FIELD = 'Ai_summary.variant_id';

/**
 * Single-entity summaries are written without a variant id; resolution-group summaries are
 * tagged, so each mode reads only its own latest doc.
 */
export const buildAiSummaryVariantFilter = (
  mode: AiSummaryVariantMode
): QueryDslQueryContainer[] =>
  mode === 'resolved'
    ? [{ term: { [AI_SUMMARY_VARIANT_ID_FIELD]: AI_SUMMARY_RESOLVED_GROUP_VARIANT_ID } }]
    : [{ bool: { must_not: { exists: { field: AI_SUMMARY_VARIANT_ID_FIELD } } } }];
