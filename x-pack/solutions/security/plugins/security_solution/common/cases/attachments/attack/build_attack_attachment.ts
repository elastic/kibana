/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SECURITY_ATTACK_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';
import {
  getOriginalAlertIds,
  replaceAnonymizedValuesWithOriginalValues,
  type Replacements,
} from '@kbn/elastic-assistant-common';
import type { AttackAttachmentMetadata, AttackAttachmentPayload } from '../attack';
import {
  MAX_ATTACK_DETAILS_MARKDOWN_LENGTH,
  MAX_ATTACK_ENTITY_SUMMARY_MARKDOWN_LENGTH,
  MAX_ATTACK_MITRE_ATTACK_TACTIC_LENGTH,
  MAX_ATTACK_MITRE_ATTACK_TACTICS,
  MAX_ATTACK_SUMMARY_MARKDOWN_LENGTH,
  MAX_ATTACK_TIMESTAMP_LENGTH,
  MAX_ATTACK_TITLE_LENGTH,
} from '../attack';

/**
 * An attack to attach, as read from the Attacks table or the attack flyout; its title and
 * narrative fields are still anonymised.
 */
export interface AttackToAttach {
  id: string;
  /** The scheduled or adhoc attack discovery index the document was read from. */
  index: string;
  title: string;
  summaryMarkdown?: string;
  detailsMarkdown?: string;
  entitySummaryMarkdown?: string;
  mitreAttackTactics?: string[];
  timestamp?: string;
  riskScore?: number;
  /** Not stored on the attack document, so only call sites that already have it pass it. */
  entityCount?: number;
  /** Raw `kibana.alert.attack_discovery.alert_ids`, which may still be anonymised. */
  alertIds?: string[];
  replacements?: Replacements;
  /** The index the constituent detection alerts live in. */
  alertsIndex: string;
}

const FIELD_TOKEN_OPEN = '{{';
const FIELD_TOKEN_CLOSE = '}}';

/** Truncates without splitting a `{{ field value }}` token, which renders as literal braces. */
const truncate = (value: string, maxLength: number): string => {
  if (value.length <= maxLength) {
    return value;
  }

  const truncated = value.slice(0, maxLength);
  const tokenStart = truncated.lastIndexOf(FIELD_TOKEN_OPEN);
  const isCutMidToken = tokenStart !== -1 && !truncated.includes(FIELD_TOKEN_CLOSE, tokenStart);

  if (!isCutMidToken) {
    return truncated;
  }

  const previousTokenEnd = truncated.lastIndexOf(FIELD_TOKEN_CLOSE, tokenStart);

  // Nothing complete to fall back to: drop the opening braces rather than emit an unclosed token.
  return previousTokenEnd === -1
    ? truncated.slice(0, tokenStart)
    : truncated.slice(0, previousTokenEnd + FIELD_TOKEN_CLOSE.length);
};

/** De-anonymises then truncates a narrative field, leaving an absent field `undefined`. */
const snapshotNarrative = (
  value: string | undefined,
  replacements: Replacements | undefined,
  maxLength: number
): string | undefined =>
  value == null
    ? undefined
    : truncate(
        replaceAnonymizedValuesWithOriginalValues({ messageContent: value, replacements }),
        maxLength
      );

/** The `security.attack` attachment as posted to a case; the cases UI injects the `owner`. */
export type AttackAttachmentWithoutOwner = Omit<AttackAttachmentPayload, 'owner'>;

/** De-anonymises before deduping, since distinct anonymised ids can resolve to the same alert. */
export const getDistinctOriginalAlertIds = ({
  alertIds,
  replacements,
}: AttackToAttach): string[] => [
  ...new Set(getOriginalAlertIds({ alertIds: alertIds ?? [], replacements })),
];

/** Builds one attack's attachment, de-anonymised as the activity card has no `replacements`. */
export const buildAttackAttachment = (attack: AttackToAttach): AttackAttachmentWithoutOwner => {
  const {
    id,
    index,
    title,
    summaryMarkdown,
    detailsMarkdown,
    entitySummaryMarkdown,
    mitreAttackTactics,
    timestamp,
    riskScore,
    entityCount,
    replacements,
  } = attack;

  const snapshot = {
    summaryMarkdown: snapshotNarrative(
      summaryMarkdown,
      replacements,
      MAX_ATTACK_SUMMARY_MARKDOWN_LENGTH
    ),
    detailsMarkdown: snapshotNarrative(
      detailsMarkdown,
      replacements,
      MAX_ATTACK_DETAILS_MARKDOWN_LENGTH
    ),
    entitySummaryMarkdown: snapshotNarrative(
      entitySummaryMarkdown,
      replacements,
      MAX_ATTACK_ENTITY_SUMMARY_MARKDOWN_LENGTH
    ),
  };

  return {
    type: SECURITY_ATTACK_ATTACHMENT_TYPE,
    attachmentId: id,
    metadata: {
      title: truncate(
        replaceAnonymizedValuesWithOriginalValues({ messageContent: title, replacements }),
        MAX_ATTACK_TITLE_LENGTH
      ),
      // Can exceed the alert ids actually attached when the case's alert budget runs out.
      alertCount: getDistinctOriginalAlertIds(attack).length,
      // Used by status sync, the flyout and authorization; the duplicate check matches on id alone.
      index,
      ...(snapshot.summaryMarkdown != null ? { summaryMarkdown: snapshot.summaryMarkdown } : {}),
      ...(snapshot.detailsMarkdown != null ? { detailsMarkdown: snapshot.detailsMarkdown } : {}),
      ...(snapshot.entitySummaryMarkdown != null
        ? { entitySummaryMarkdown: snapshot.entitySummaryMarkdown }
        : {}),
      ...(mitreAttackTactics != null
        ? {
            mitreAttackTactics: mitreAttackTactics
              .slice(0, MAX_ATTACK_MITRE_ATTACK_TACTICS)
              .map((tactic) => truncate(tactic, MAX_ATTACK_MITRE_ATTACK_TACTIC_LENGTH)),
          }
        : {}),
      ...(timestamp != null ? { timestamp: truncate(timestamp, MAX_ATTACK_TIMESTAMP_LENGTH) } : {}),
      ...(riskScore != null ? { riskScore } : {}),
      ...(entityCount != null ? { entityCount } : {}),
    } satisfies AttackAttachmentMetadata,
  };
};
