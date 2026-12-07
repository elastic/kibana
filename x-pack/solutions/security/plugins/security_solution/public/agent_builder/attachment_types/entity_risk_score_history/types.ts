/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Attachment } from '@kbn/agent-builder-common/attachments';

import type {
  RiskScoreHistoryEntry,
  IdentifierType,
} from '@kbn/security-solution-entity-analytics-common';
import type { SecurityAgentBuilderAttachments } from '../../../../common/constants';

export type EntityRiskScoreHistoryAttachmentScoreType = Exclude<
  RiskScoreHistoryEntry['score_type'],
  'propagated'
>;

export type EntityRiskScoreHistoryAttachmentEntry = Pick<
  RiskScoreHistoryEntry,
  | '@timestamp'
  | 'calculated_score_norm'
  | 'calculated_level'
  | 'calculated_score'
  | 'score_type'
  | 'category_1_score'
  | 'category_1_count'
>;

export interface EntityRiskScoreHistoryAttachmentData {
  attachmentLabel?: string;
  identifierType: IdentifierType;
  identifier: string;
  entityStoreId: string;
  from: string;
  to: string;
  bucketInterval: string;
  scoreType?: EntityRiskScoreHistoryAttachmentScoreType;
  entries: EntityRiskScoreHistoryAttachmentEntry[];
}

export type EntityRiskScoreHistoryAttachment = Attachment<
  typeof SecurityAgentBuilderAttachments.entityRiskScoreHistory,
  EntityRiskScoreHistoryAttachmentData
>;
