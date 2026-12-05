/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRAIL_PROPOSAL_CREATION_WORKFLOW_ID } from '@kbn/alertzero-common';
import type { TrailNode } from '@kbn/alertzero-common';
import { getExecutionStatusLabel } from '../trail_shared';
import {
  GRAPH_DECISION_LABELS,
  GRAPH_DECISION_TEXT,
  GRAPH_DETAIL_LABELS,
  GRAPH_NODE_STATUS_LABELS,
  GRAPH_NODE_TITLES,
  GRAPH_OUTCOME_LABELS,
  GRAPH_PROPOSAL_EARLIER_BATCH,
  GRAPH_PROPOSAL_PAST_EXPIRY,
  GRAPH_PROPOSAL_PAST_EXPIRY_HINT,
  GRAPH_PROPOSAL_CREATION_WORKFLOW_NAME,
  GRAPH_PROPOSAL_PENDING_CREATION,
  GRAPH_SEVERITY_LABELS,
  GRAPH_VERDICT_LABELS,
  getGraphAlertCountLabel,
  getGraphBelowFloorLabel,
  getGraphClassificationSubtitle,
  getGraphConfidenceRangeLabel,
  getGraphDurationLabel,
  getGraphProposalOtherAlertsLabel,
  getGraphSeverityCountLabel,
  joinGraphLabels,
  labelOrRaw,
} from '../translations';
import { getEvidencePrevalenceLine } from './trail_evidence_headline';
import { getInvestigationCardLine } from './trail_investigation_headline';
import { shortenAlertId } from './trail_view_model';

/** One cell of the details grid: a label over a value, an em dash on the card when it is undefined. */
export interface TrailDetailCell {
  key: string;
  label: string;
  /** The raw value; a `dateTime` cell is formatted for display by the card, in the Kibana time zone. */
  value?: string;
  format?: 'dateTime';
  /** The full text of a shortened value, shown as its tooltip; the value itself when unset. */
  title?: string;
  /** A short remark next to the label, with its full sentence as the tooltip. */
  hint?: { text: string; description: string };
}

export interface TrailNodeContent {
  /** The card's title, from the node type and its discriminating detail, never the server title. */
  title: string;
  /** The line under the title: the key fact of the node. */
  subtitle?: string;
  /** The full text behind the subtitle, shown as its tooltip; the subtitle itself when unset. */
  subtitleTitle?: string;
  /** The cells of the details grid, two per row. */
  details: TrailDetailCell[];
  /** Full-width lines under the grid. */
  notes: string[];
  /** The group card's explanation line (decision cards). */
  text?: string;
}

/** Rounds a confidence to two decimals so the card reads `0.57`, not `0.5700000001`. */
export const formatConfidence = (value: number): string => String(Number(value.toFixed(2)));

const SEVERITY_ORDER: readonly string[] = ['critical', 'high', 'medium', 'low'];

const formatSeverities = (severities: Record<string, number>): string =>
  joinGraphLabels(
    Object.entries(severities)
      .sort(([a], [b]) => {
        const [rankA, rankB] = [SEVERITY_ORDER.indexOf(a), SEVERITY_ORDER.indexOf(b)];
        return (
          (rankA === -1 ? SEVERITY_ORDER.length : rankA) -
          (rankB === -1 ? SEVERITY_ORDER.length : rankB)
        );
      })
      .map(([severity, count]) =>
        getGraphSeverityCountLabel(labelOrRaw(GRAPH_SEVERITY_LABELS, severity), count)
      )
  );

const getDecisionText = ({
  outcome,
  mode,
  confidenceMin,
  confidenceFloor,
}: Extract<TrailNode, { type: 'triage_decision' }>['details']): string | undefined => {
  switch (outcome) {
    case 'proposal_candidate':
      if (mode === 'mint') return GRAPH_DECISION_TEXT.mint;
      return mode === 'join' ? GRAPH_DECISION_TEXT.join : GRAPH_DECISION_TEXT.proposalCandidate;
    case 'below_floor':
      // Numbers only when both are known: half a comparison would mislead.
      return confidenceMin !== undefined && confidenceFloor !== undefined
        ? getGraphBelowFloorLabel(
            formatConfidence(confidenceMin),
            formatConfidence(confidenceFloor)
          )
        : GRAPH_DECISION_TEXT.belowFloorNoNumbers;
    case 'not_a_false_positive':
      return GRAPH_DECISION_TEXT.notFalsePositive;
    case 'failed':
      return GRAPH_DECISION_TEXT.failed;
    default:
      return undefined;
  }
};

const compact = (lines: Array<string | undefined>): string[] =>
  lines.filter((line): line is string => line !== undefined && line !== '');

const cell = (
  key: keyof typeof GRAPH_DETAIL_LABELS,
  value?: string,
  extra: Pick<TrailDetailCell, 'format' | 'hint' | 'title'> = {}
): TrailDetailCell => ({
  key,
  label: GRAPH_DETAIL_LABELS[key],
  value: value === '' ? undefined : value,
  ...extra,
});

/** True while a pending proposal has outlived its expiry; `now` is passed in to keep this pure. */
export const isPastExpiry = (
  { proposalStatus, expiresAt }: Extract<TrailNode, { type: 'proposal' }>['details'],
  now: number
): boolean => {
  if (proposalStatus !== 'pending' || !expiresAt) return false;
  const expires = Date.parse(expiresAt);
  return !Number.isNaN(expires) && expires < now;
};

export const getNodeContent = (node: TrailNode, now: number = Date.now()): TrailNodeContent => {
  switch (node.type) {
    case 'detection_rule': {
      const { ruleId, ruleName, alertCount } = node.details;
      return {
        title: ruleName || GRAPH_NODE_TITLES.detection_rule,
        // Without a name the title is already the generic label: no second copy of it as a subtitle.
        subtitle: ruleName ? GRAPH_NODE_TITLES.detection_rule : undefined,
        details: [
          cell('ruleId', ruleId ? shortenAlertId(ruleId) : undefined, { title: ruleId }),
          cell('alerts', getGraphAlertCountLabel(alertCount)),
        ],
        notes: [],
      };
    }
    case 'alerts': {
      const { ruleName, alertCount, severities, earlierAttempts } = node.details;
      return {
        title: GRAPH_NODE_TITLES.alerts,
        subtitle: getGraphAlertCountLabel(alertCount),
        details: [
          cell('rule', ruleName),
          cell(
            'severity',
            Object.keys(severities).length > 0 ? formatSeverities(severities) : undefined
          ),
          cell('earlierAttempts', earlierAttempts ? String(earlierAttempts) : undefined),
        ],
        notes: [],
      };
    }
    case 'triage_batch': {
      const { durationMs, confidenceFloor, autonomy } = node.details;
      return {
        title: GRAPH_NODE_TITLES.triage_batch,
        details: [
          cell('status', labelOrRaw(GRAPH_NODE_STATUS_LABELS, node.status)),
          cell(
            'duration',
            durationMs !== undefined ? getGraphDurationLabel(durationMs) : undefined
          ),
          cell(
            'confidenceFloor',
            confidenceFloor !== undefined ? formatConfidence(confidenceFloor) : undefined
          ),
          cell('autonomy', autonomy),
        ],
        notes: [],
      };
    }
    case 'evidence': {
      const { rule } = node.details;
      // A note card: no details grid, its one line is the prevalence. An unavailable node states no fact.
      return {
        title: GRAPH_NODE_TITLES.evidence,
        subtitle: node.status === 'unavailable' ? undefined : rule?.name || undefined,
        details: [],
        notes: compact([getEvidencePrevalenceLine(node)]),
      };
    }
    case 'classification': {
      const { verdict, alertCount, confidenceMin, confidenceMax } = node.details;
      return {
        title: labelOrRaw(GRAPH_VERDICT_LABELS, verdict),
        subtitle:
          confidenceMin !== undefined && confidenceMax !== undefined
            ? getGraphClassificationSubtitle(
                getGraphAlertCountLabel(alertCount),
                getGraphConfidenceRangeLabel(
                  formatConfidence(confidenceMin),
                  formatConfidence(confidenceMax)
                )
              )
            : getGraphAlertCountLabel(alertCount),
        details: [],
        notes: [],
      };
    }
    case 'triage_decision':
      return {
        title: labelOrRaw(GRAPH_DECISION_LABELS, node.details.outcome),
        subtitle: getGraphAlertCountLabel(node.details.alertCount),
        details: [],
        notes: [],
        text: getDecisionText(node.details),
      };
    case 'investigation': {
      const { alertCount, investigationStatus } = node.details;
      return {
        title: GRAPH_NODE_TITLES.investigation,
        details: [
          cell('status', investigationStatus),
          cell('alerts', getGraphAlertCountLabel(alertCount)),
        ],
        // What the conversation recorded; the stored summary and the reason of a failed read are in the
        // panel and the Summary, not on the card.
        notes: compact([getInvestigationCardLine(node)]),
      };
    }
    case 'proposal': {
      const {
        proposalStatus,
        category,
        confidence,
        expiresAt,
        openedByEarlierBatch,
        otherAlertCount,
      } = node.details;
      return {
        title: GRAPH_NODE_TITLES.proposal,
        details: [
          cell('status', proposalStatus),
          cell('category', category),
          cell('confidence', confidence),
          cell('expires', expiresAt, {
            format: 'dateTime',
            hint: isPastExpiry(node.details, now)
              ? { text: GRAPH_PROPOSAL_PAST_EXPIRY_HINT, description: GRAPH_PROPOSAL_PAST_EXPIRY }
              : undefined,
          }),
        ],
        notes: compact([
          node.status === 'pending_creation' ? GRAPH_PROPOSAL_PENDING_CREATION : undefined,
          openedByEarlierBatch ? GRAPH_PROPOSAL_EARLIER_BATCH : undefined,
          otherAlertCount ? getGraphProposalOtherAlertsLabel(otherAlertCount) : undefined,
        ]),
      };
    }
    case 'proposal_creation': {
      const { workflowId, executionStatus, durationMs, triggeredBy } = node.details;
      // The workflow this node stands for reads as its name; any other workflow by its raw id.
      const isCreationWorkflow = workflowId === TRAIL_PROPOSAL_CREATION_WORKFLOW_ID;
      return {
        title: GRAPH_NODE_TITLES.proposal_creation,
        subtitle: isCreationWorkflow ? GRAPH_PROPOSAL_CREATION_WORKFLOW_NAME : workflowId,
        subtitleTitle: isCreationWorkflow ? workflowId : undefined,
        details: [
          cell('status', executionStatus ? getExecutionStatusLabel(executionStatus) : undefined),
          cell('started', node.timestamp, { format: 'dateTime' }),
          cell(
            'duration',
            durationMs !== undefined ? getGraphDurationLabel(durationMs) : undefined
          ),
          cell('triggeredBy', triggeredBy),
        ],
        notes: [],
      };
    }
    case 'review':
      return {
        title: GRAPH_NODE_TITLES.review,
        details: [
          cell(
            'status',
            node.details.executionStatus
              ? getExecutionStatusLabel(node.details.executionStatus)
              : undefined
          ),
        ],
        notes: [],
      };
    case 'outcome':
      return {
        title: labelOrRaw(GRAPH_OUTCOME_LABELS, node.details.outcome),
        details: [cell('alerts', getGraphAlertCountLabel(node.details.alertCount))],
        notes: [],
      };
    case 'connector':
      // Connectors are drawn by the pill node, not a card; this keeps the card total over node types.
      return { title: GRAPH_NODE_TITLES.connector, details: [], notes: [] };
    default:
      // A node type this UI does not know: show its raw type rather than nothing.
      return { title: (node as { type: string }).type, details: [], notes: [] };
  }
};
