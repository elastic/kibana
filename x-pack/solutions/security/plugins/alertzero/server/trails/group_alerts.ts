/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailDecisionOutcome, TrailVerdict } from '@kbn/alertzero-common';
import { TRIAGE_FAILED_TAG, TRIAGE_PENDING_TAG, VERDICT_TAGS } from '../alert_triage/constants';

const MODEL_FP_TAG = 'az:model_fp';
const INVESTIGATION_TAG_PREFIX = 'az:triage_investigation:';
const PROPOSAL_TAG_PREFIX = 'az:proposal:';

const VERDICT_BY_TAG: Readonly<Record<(typeof VERDICT_TAGS)[number], TrailVerdict>> = {
  'az:true_positive': 'true_positive',
  'az:false_positive': 'false_positive',
  'az:inconclusive': 'inconclusive',
};

const CLASSIFIED_VERDICTS: ReadonlySet<string> = new Set<TrailVerdict>([
  'true_positive',
  'false_positive',
  'inconclusive',
]);

export interface TrailAlertInput {
  id: string;
  tags: string[];
  ruleName?: string;
  /** The uuid of the rule that raised the alert (`kibana.alert.rule.uuid`). */
  ruleId?: string;
  severity?: string;
  verdict?: {
    classification: string;
    confidenceScore?: number;
    rationale?: string;
    contributingFactors?: string[];
  };
}

export interface AlertGroup {
  key: string;
  verdict: TrailVerdict;
  decision: TrailDecisionOutcome;
  mode?: 'mint' | 'join';
  investigationId?: string;
  proposalId?: string;
  alerts: TrailAlertInput[];
  earlierAttempts: number;
}

export interface ParsedAlertTags {
  verdictTag?: TrailVerdict;
  modelFp: boolean;
  failed: boolean;
  pending: boolean;
  investigationIds: string[];
  proposalIds: string[];
}

export interface GroupAlertsOptions {
  confidenceFloor?: number;
  ownProposalIds?: ReadonlySet<string>;
}

const isVerdictTag = (tag: string): tag is (typeof VERDICT_TAGS)[number] =>
  (VERDICT_TAGS as readonly string[]).includes(tag);

const suffixAfter = (tag: string, prefix: string): string | undefined => {
  if (!tag.startsWith(prefix)) return undefined;
  const suffix = tag.slice(prefix.length);
  return suffix.length > 0 ? suffix : undefined;
};

/** Reads the `az:` tags the triage batch leaves on an alert; ids keep tag (insertion) order. */
export const parseAlertTags = (tags: string[]): ParsedAlertTags => {
  const investigationIds: string[] = [];
  const proposalIds: string[] = [];
  let verdictTag: TrailVerdict | undefined;

  for (const tag of tags) {
    if (isVerdictTag(tag)) {
      verdictTag = VERDICT_BY_TAG[tag];
      continue;
    }
    const investigationId = suffixAfter(tag, INVESTIGATION_TAG_PREFIX);
    if (investigationId !== undefined) {
      investigationIds.push(investigationId);
      continue;
    }
    const proposalId = suffixAfter(tag, PROPOSAL_TAG_PREFIX);
    if (proposalId !== undefined) proposalIds.push(proposalId);
  }

  return {
    verdictTag,
    modelFp: tags.includes(MODEL_FP_TAG),
    failed: tags.includes(TRIAGE_FAILED_TAG),
    pending: tags.includes(TRIAGE_PENDING_TAG),
    investigationIds,
    proposalIds,
  };
};

/** Earlier triage attempts of one alert: its proposal or Investigation tags beyond the latest. */
export const countEarlierAttempts = ({
  investigationIds,
  proposalIds,
}: Pick<ParsedAlertTags, 'investigationIds' | 'proposalIds'>): number =>
  Math.max(investigationIds.length - 1, proposalIds.length - 1, 0);

const lastOf = (values: readonly string[]): string | undefined => values[values.length - 1];

const resolveVerdict = (alert: TrailAlertInput, verdictTag?: TrailVerdict): TrailVerdict => {
  const classification = alert.verdict?.classification;
  if (classification !== undefined && CLASSIFIED_VERDICTS.has(classification)) {
    return classification as TrailVerdict;
  }
  return verdictTag ?? 'no_verdict';
};

interface AlertChain {
  verdict: TrailVerdict;
  decision: TrailDecisionOutcome;
  mode?: 'mint' | 'join';
  investigationId?: string;
  proposalId?: string;
  earlierAttempts: number;
}

const deriveChain = (alert: TrailAlertInput, options: GroupAlertsOptions): AlertChain => {
  const { confidenceFloor, ownProposalIds } = options;
  const { verdictTag, modelFp, failed, investigationIds, proposalIds } = parseAlertTags(alert.tags);
  const investigationId = lastOf(investigationIds);
  const proposalId = lastOf(proposalIds);
  const earlierAttempts = countEarlierAttempts({ investigationIds, proposalIds });
  const verdict = failed ? 'no_verdict' : resolveVerdict(alert, verdictTag);
  const chain = { verdict, investigationId, proposalId, earlierAttempts };

  if (verdict === 'no_verdict') return { ...chain, decision: 'failed' };

  // A below-floor false positive is tagged `az:inconclusive` plus `az:model_fp`, so that pair is a
  // false positive too.
  const isFalsePositive = verdict === 'false_positive' || (verdict === 'inconclusive' && modelFp);
  if (!isFalsePositive) return { ...chain, decision: 'not_a_false_positive' };

  const confidence = alert.verdict?.confidenceScore;
  const isCandidate =
    confidenceFloor !== undefined && confidence !== undefined
      ? confidence >= confidenceFloor
      : proposalId !== undefined;
  if (!isCandidate) return { ...chain, decision: 'below_floor' };

  // Without the own proposal ids, or a proposal id, ownership is unknown: never guess a mode.
  const mode =
    proposalId === undefined || ownProposalIds === undefined
      ? undefined
      : ownProposalIds.has(proposalId)
        ? 'mint'
        : 'join';
  return { ...chain, decision: 'proposal_candidate', mode };
};

/**
 * Groups alerts that share verdict, decision, investigation and proposal: they have identical
 * downstream chains. Groups keep the order their first alert appears in.
 */
export const groupAlerts = (
  alerts: TrailAlertInput[],
  options: GroupAlertsOptions
): AlertGroup[] => {
  const groups = new Map<string, AlertGroup>();

  for (const alert of alerts) {
    const { verdict, decision, mode, investigationId, proposalId, earlierAttempts } = deriveChain(
      alert,
      options
    );
    const key = [verdict, decision, investigationId ?? '', proposalId ?? ''].join('|');
    const existing = groups.get(key);
    if (existing) {
      existing.alerts.push(alert);
      existing.earlierAttempts = Math.max(existing.earlierAttempts, earlierAttempts);
      continue;
    }
    groups.set(key, {
      key,
      verdict,
      decision,
      mode,
      investigationId,
      proposalId,
      alerts: [alert],
      earlierAttempts,
    });
  }

  return [...groups.values()];
};
