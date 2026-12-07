/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Attachment } from '@kbn/agent-builder-common/attachments';

import type { api_detection_engine_model_rule_schema_RuleResponse as RuleResponse } from '@kbn/security-solution-detection-common';
import {
  ML_TYPE_DESCRIPTION,
  EQL_TYPE_DESCRIPTION,
  QUERY_TYPE_DESCRIPTION,
  THRESHOLD_TYPE_DESCRIPTION,
  THREAT_MATCH_TYPE_DESCRIPTION,
  NEW_TERMS_TYPE_DESCRIPTION,
  ESQL_TYPE_DESCRIPTION,
  QUERY_LABEL,
  EQL_QUERY_LABEL,
  ESQL_QUERY_LABEL,
  SAVED_QUERY_LABEL,
} from './translations';

export type RuleAttachmentIntent = 'create' | 'update';

export type RuleAttachment = Attachment<
  string,
  {
    text: string;
    attachmentLabel?: string;
  }
>;

// `origin` (set after save, persisted server-side) is the source of truth for identity and intent.
export const getRuleIdFromAttachment = (
  attachment: Pick<RuleAttachment, 'origin'>
): string | undefined => attachment.origin ?? undefined;

// A saved rule's own id when the payload carries it, else `origin`. `origin` is the saved-object
// id, but conversations saved before that change can still hold the human-readable `rule_id`
// there, and the rule flyout looks rules up by saved-object id.
export const getSavedRuleId = (attachment: RuleAttachment): string | undefined =>
  parseRuleFromAttachment(attachment)?.id ?? getRuleIdFromAttachment(attachment);

// Must match the attachment id `attach_draft` uses in detection/coverage_rule_creation.yaml:
// the prefix followed by the execution id of the review that drafted the rule, so each
// review's draft is its own card. Conversations saved before that change hold the bare prefix.
export const RULE_DRAFT_ATTACHMENT_ID_PREFIX = 'rule-draft';

export const isRuleDraftAttachment = (attachment: Pick<RuleAttachment, 'id'>): boolean =>
  attachment.id === RULE_DRAFT_ATTACHMENT_ID_PREFIX ||
  attachment.id.startsWith(`${RULE_DRAFT_ATTACHMENT_ID_PREFIX}-`);

export const getRuleAttachmentIntent = (attachment: RuleAttachment): RuleAttachmentIntent =>
  attachment.origin ? 'update' : 'create';

export const isLatestAttachmentVersion = (
  attachment: Pick<RuleAttachment, 'versionData'>
): boolean => {
  const { versionData } = attachment;
  return !versionData || versionData.version === versionData.versionCount;
};

export const parseRuleFromAttachment = (attachment: RuleAttachment): RuleResponse | null => {
  const text = attachment?.data?.text;
  if (!text) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  return parsed as RuleResponse;
};

export const getRuleName = (attachment: RuleAttachment): string | undefined => {
  if (attachment?.data?.attachmentLabel) {
    return attachment.data.attachmentLabel;
  }
  return parseRuleFromAttachment(attachment)?.name;
};

export const getRuleTypeLabel = (ruleType: string): string => {
  switch (ruleType) {
    case 'machine_learning':
      return ML_TYPE_DESCRIPTION;
    case 'query':
    case 'saved_query':
      return QUERY_TYPE_DESCRIPTION;
    case 'eql':
      return EQL_TYPE_DESCRIPTION;
    case 'threshold':
      return THRESHOLD_TYPE_DESCRIPTION;
    case 'threat_match':
      return THREAT_MATCH_TYPE_DESCRIPTION;
    case 'new_terms':
      return NEW_TERMS_TYPE_DESCRIPTION;
    case 'esql':
      return ESQL_TYPE_DESCRIPTION;
    default:
      return ruleType;
  }
};

export const getQueryLabel = (rule: RuleResponse): string => {
  switch (rule.type) {
    case 'eql':
      return EQL_QUERY_LABEL;
    case 'esql':
      return ESQL_QUERY_LABEL;
    case 'saved_query':
      return SAVED_QUERY_LABEL;
    default:
      return QUERY_LABEL;
  }
};
