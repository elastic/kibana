/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  TRAIL_CONNECTOR_KIND_BY_LINK,
  TRAIL_EVIDENCE_BOUNDS,
  TRAIL_NODE_UNAVAILABLE_DETAIL_MAX_LENGTH,
  TRAIL_NODE_UNAVAILABLE_REASONS,
} from '@kbn/alertzero-common';
import type {
  Trail,
  TrailAlertRef,
  TrailEdge,
  TrailEdgeKind,
  TrailLinkKind,
  TrailNode,
  TrailNodeStatus,
  TrailNodeUnavailableReasonCode,
  TrailOutcome,
} from '@kbn/alertzero-common';
import { ExecutionStatus } from '@kbn/workflows';
import {
  ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID,
  ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type { AlertGroup, TrailAlertInput } from './group_alerts';
import { countEarlierAttempts, groupAlerts, parseAlertTags } from './group_alerts';
import { isKnownProposalStatus, proposalOutcome } from './outcome';
import type { EvidenceRecord } from './readers/evidence_reader';
import type { InvestigationDetails } from './readers/investigation_details_reader';

export interface ProposalSummary {
  id: string;
  rootProposalId?: string;
  revision?: number;
  status: string;
  decision?: string;
  category?: string;
  confidence?: string;
  expiresAt?: string;
  actionWorkflowId?: string;
  /** Id of the review execution, which creates the proposal and waits for the human. */
  workflowExecutionId?: string;
  /** Id of the Investigation (`ai.conversation`) the proposal was raised from. */
  conversationId?: string;
  alertIds: string[];
}

export type InvestigationRecord =
  | {
      status: 'ok';
      title?: string;
      investigationStatus?: string;
      workflowExecutionIds: string[];
      /** The stored `metadata.summary`, cut to its bound. */
      summary?: string;
      /** The conversation's `updated_at` (ISO). */
      updatedAt?: string;
      /** The entities and activity read from the conversation; absent when they were not read. */
      details?: InvestigationDetails;
    }
  | { status: 'unavailable'; reason: TrailNodeUnavailableReasonCode };

export type ProposalRecord =
  | { status: 'ok'; proposal: ProposalSummary }
  | { status: 'unavailable'; reason: TrailNodeUnavailableReasonCode };

export type ReviewRecord =
  | {
      status: 'ok';
      executionStatus: string;
      /** The workflow id of the review run's execution document, when it has one. */
      workflowId?: string;
      /**
       * The execution that started this review run, set only when the run says it was started by the
       * proposal creation workflow; the creator run the trail draws next to the proposal.
       */
      creationExecutionId?: string;
    }
  | { status: 'unavailable'; reason: TrailNodeUnavailableReasonCode };

/** The run of the workflow that created a proposal; `executionId` is set even when it could not be read. */
export type ProposalCreationRecord =
  | {
      status: 'ok';
      executionId: string;
      workflowId: string;
      executionStatus: string;
      startedAt?: string;
      durationMs?: number;
      triggeredBy?: string;
    }
  | { status: 'unavailable'; executionId: string; reason: TrailNodeUnavailableReasonCode };

export interface TrailSource {
  batch: {
    executionId: string;
    status: string;
    startedAt?: string;
    durationMs?: number;
    confidenceFloor?: number;
    autonomy?: string;
    ruleName?: string;
    ruleId?: string;
  };
  alerts: TrailAlertInput[];
  /** Keyed by conversation id. */
  investigations: Map<string, InvestigationRecord>;
  /** Keyed by the id in the alert's `az:proposal:<id>` tag. */
  proposals: Map<string, ProposalRecord>;
  /** Keyed by review execution id. */
  reviews: Map<string, ReviewRecord>;
  /**
   * The creator run of each proposal, keyed like `proposals` (by the id in the alert's tag). A
   * proposal with no entry has no creator node.
   */
  creations?: Map<string, ProposalCreationRecord>;
  /**
   * What the classify run of a completed batch recorded. Without it the evidence node is drawn
   * `unavailable` as not recorded; a batch that is not completed has no evidence node at all.
   */
  evidence?: EvidenceRecord;
  /** The curated fields of each alert, keyed by alert id; an alert with no entry shows no fields. */
  alertEvidenceFields?: Map<string, Array<{ key: string; value: string }>>;
  focusAlertId?: string;
  /**
   * Earlier batch runs that also triaged the focus alert, when the caller scanned for them. The
   * alert's tags alone cannot show a re-triage that left no second proposal or Investigation tag,
   * so the larger of the two counts is shown.
   */
  earlierAttempts?: number;
}

/** Plain-English node titles; the UI replaces them with translated strings. */
export const TRAIL_NODE_TITLES: Readonly<Record<TrailNode['type'], string>> = {
  detection_rule: 'Detection rule',
  alerts: 'Alerts',
  triage_batch: 'Triage batch',
  evidence: 'Evidence',
  classification: 'Classification',
  triage_decision: 'Triage decision',
  investigation: 'Investigation',
  proposal_creation: 'Proposal creation',
  proposal: 'Closure proposal',
  review: 'Review',
  outcome: 'Outcome',
  connector: 'Connector',
};

const CONNECTOR_STATUS_BY_STATE: Readonly<Record<TrailEdge['state'], TrailNodeStatus>> = {
  completed: 'completed',
  pending: 'in_progress',
  skipped: 'skipped',
};

const IN_PROGRESS_EXECUTION_STATUSES: ReadonlySet<string> = new Set<string>([
  ExecutionStatus.PENDING,
  ExecutionStatus.WAITING,
  ExecutionStatus.WAITING_FOR_INPUT,
  ExecutionStatus.WAITING_FOR_CHILD,
  ExecutionStatus.RUNNING,
  ExecutionStatus.QUEUED,
]);

const FAILED_EXECUTION_STATUSES: ReadonlySet<string> = new Set<string>([
  ExecutionStatus.FAILED,
  ExecutionStatus.CANCELLED,
  ExecutionStatus.TIMED_OUT,
]);

const executionNodeStatus = (executionStatus: string): TrailNodeStatus | undefined => {
  if (IN_PROGRESS_EXECUTION_STATUSES.has(executionStatus)) return 'in_progress';
  if (FAILED_EXECUTION_STATUSES.has(executionStatus)) return 'failed';
  if (executionStatus === ExecutionStatus.COMPLETED) return 'completed';
  if (executionStatus === ExecutionStatus.SKIPPED) return 'skipped';
  return undefined;
};

/** Whether a batch execution status means the batch ran to the end; only such a batch has evidence. */
export const isBatchCompleted = (executionStatus: string): boolean =>
  executionNodeStatus(executionStatus) === 'completed';

const outcomeNodeStatus = (outcome: TrailOutcome): TrailNodeStatus => {
  if (outcome === 'action_failed' || outcome === 'triage_failed') return 'failed';
  return 'completed';
};

const proposalNodeStatus = (status: string): TrailNodeStatus => {
  if (status === 'pending' || status === 'executing') return 'in_progress';
  if (status === 'failed') return 'failed';
  return 'completed';
};

const REASONS = TRAIL_NODE_UNAVAILABLE_REASONS;

/** The reason fields of an unavailable node: a code, and the raw value that belongs to it, cut short. */
const unavailable = (
  unavailableReason: TrailNodeUnavailableReasonCode,
  detail?: string
): Pick<TrailNode, 'unavailableReason' | 'unavailableDetail'> => ({
  unavailableReason,
  unavailableDetail: detail?.slice(0, TRAIL_NODE_UNAVAILABLE_DETAIL_MAX_LENGTH),
});

/**
 * What an ok Investigation record adds to its node: the stored summary and update time, and the
 * entities and activity of its conversation when they were read (each only when there is something
 * to show), or why they are absent. A key with nothing behind it is not written.
 */
const investigationDetailsOf = (
  record: Extract<InvestigationRecord, { status: 'ok' }>
): Partial<
  Pick<
    Extract<TrailNode, { type: 'investigation' }>['details'],
    'summary' | 'updatedAt' | 'entities' | 'activity' | 'detailsUnavailableReason'
  >
> => {
  const { summary, updatedAt, details } = record;
  return {
    ...(summary === undefined ? {} : { summary }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(details?.status === 'unavailable' ? { detailsUnavailableReason: details.reason } : {}),
    ...(details?.status === 'ok' && details.entities.length > 0
      ? { entities: details.entities }
      : {}),
    ...(details?.status === 'ok' && details.eventCount > 0
      ? { activity: { eventCount: details.eventCount, events: details.events } }
      : {}),
  };
};

const rangeOf = (values: number[]): { min?: number; max?: number } =>
  values.length === 0 ? {} : { min: Math.min(...values), max: Math.max(...values) };

const confidencesOf = (alerts: TrailAlertRef[]): number[] =>
  alerts.flatMap(({ confidence }) => (confidence === undefined ? [] : [confidence]));

const toAlertRefs = (group: AlertGroup, focusAlertId?: string): TrailAlertRef[] =>
  group.alerts.map(({ id, verdict }) => ({
    id,
    verdict: group.verdict,
    confidence: verdict?.confidenceScore,
    rationale: verdict?.rationale,
    contributingFactors: verdict?.contributingFactors,
    isFocus: id === focusAlertId,
  }));

const countBySeverity = (alerts: TrailAlertInput[]): Record<string, number> => {
  const severities: Record<string, number> = {};
  for (const { severity } of alerts) {
    if (severity === undefined) continue;
    severities[severity] = (severities[severity] ?? 0) + 1;
  }
  return severities;
};

/**
 * Own proposals are the ones this batch minted: their Investigation lists the batch execution.
 * A join is never claimed without evidence, so a proposal counts as own when it is missing, when
 * its Investigation cannot be read, or when that Investigation lists no execution at all.
 */
const findOwnProposalIds = (source: TrailSource, alerts: TrailAlertInput[]): Set<string> => {
  const { batch, investigations, proposals } = source;
  const own = new Set<string>();

  for (const { tags } of alerts) {
    for (const proposalId of parseAlertTags(tags).proposalIds) {
      const record = proposals.get(proposalId);
      const conversationId = record?.status === 'ok' ? record.proposal.conversationId : undefined;
      const investigation =
        conversationId === undefined ? undefined : investigations.get(conversationId);
      const isJoin =
        investigation?.status === 'ok' &&
        investigation.workflowExecutionIds.length > 0 &&
        !investigation.workflowExecutionIds.includes(batch.executionId);
      if (!isJoin) own.add(proposalId);
    }
  }
  return own;
};

const maxEarlierAttempts = (
  alerts: TrailAlertInput[],
  groups: AlertGroup[],
  focusAlertId?: string,
  scannedEarlierAttempts = 0
): number => {
  const focusAlert =
    focusAlertId === undefined ? undefined : alerts.find(({ id }) => id === focusAlertId);
  if (focusAlert) {
    return Math.max(scannedEarlierAttempts, countEarlierAttempts(parseAlertTags(focusAlert.tags)));
  }
  return Math.max(0, ...groups.map(({ earlierAttempts }) => earlierAttempts));
};

/** Turns already-fetched records into the trail graph of one triage batch. Pure: no I/O. */
export const buildTrail = (source: TrailSource): Trail => {
  const { batch, investigations, proposals, reviews, creations, focusAlertId } = source;
  const scannedEarlierAttempts = source.earlierAttempts;
  const { alerts } = source;
  const batchAlertIds = new Set(alerts.map(({ id }) => id));

  const nodes = new Map<string, TrailNode>();
  const edges = new Map<string, TrailEdge>();

  const addNode = (node: TrailNode): string => {
    if (!nodes.has(node.id)) nodes.set(node.id, node);
    return node.id;
  };

  const addEdge = (
    sourceId: string,
    kind: TrailEdgeKind,
    targetId: string,
    state: TrailEdge['state']
  ): void => {
    const id = `${sourceId}--${kind}--${targetId}`;
    if (!edges.has(id)) edges.set(id, { id, source: sourceId, target: targetId, kind, state });
  };

  /**
   * Draws the link `source -kind-> target` as a connector node between the two, joined by two edges
   * that carry the link's kind and state. A link added twice (a shared node) is drawn once. Both
   * nodes must already exist. A link is solid (`completed`) whenever its target node exists, even
   * while that node is in progress (the node shows the progress); only a link into a `skipped`
   * node is `skipped`.
   */
  const addLink = (sourceId: string, kind: TrailLinkKind, targetId: string): void => {
    const connectorId = `connector:${kind}:${sourceId}:${targetId}`;
    if (nodes.has(connectorId)) return;
    const state: TrailEdge['state'] =
      nodes.get(targetId)?.status === 'skipped' ? 'skipped' : 'completed';
    addNode({
      id: connectorId,
      type: 'connector',
      status: CONNECTOR_STATUS_BY_STATE[state],
      title: TRAIL_NODE_TITLES.connector,
      details: {
        connectorKind: TRAIL_CONNECTOR_KIND_BY_LINK[kind],
        linkKind: kind,
        sourceId,
        targetId,
      },
    });
    addEdge(sourceId, kind, connectorId, state);
    addEdge(connectorId, kind, targetId, state);
  };

  const batchExecutionStatus = executionNodeStatus(batch.status);
  const isCompleted = isBatchCompleted(batch.status);
  const groups = isCompleted
    ? groupAlerts(alerts, {
        confidenceFloor: batch.confidenceFloor,
        ownProposalIds: findOwnProposalIds(source, alerts),
      })
    : [];

  // Nodes from the detection rule to the batch.
  const ruleNodeId =
    batch.ruleId === undefined && batch.ruleName === undefined
      ? undefined
      : addNode({
          id: 'rule',
          type: 'detection_rule',
          status: 'completed',
          title: TRAIL_NODE_TITLES.detection_rule,
          details: { ruleId: batch.ruleId, ruleName: batch.ruleName, alertCount: alerts.length },
        });

  const earlierAttempts = maxEarlierAttempts(alerts, groups, focusAlertId, scannedEarlierAttempts);
  const alertsNodeId = addNode({
    id: 'alerts',
    type: 'alerts',
    status: 'completed',
    title: TRAIL_NODE_TITLES.alerts,
    details: {
      ruleName: batch.ruleName,
      ruleId: batch.ruleId,
      alertCount: alerts.length,
      severities: countBySeverity(alerts),
      earlierAttempts: earlierAttempts > 0 ? earlierAttempts : undefined,
    },
  });

  if (ruleNodeId !== undefined) addLink(ruleNodeId, 'raised', alertsNodeId);

  const batchNodeId = addNode({
    id: 'batch',
    type: 'triage_batch',
    status: batchExecutionStatus ?? 'unavailable',
    title: TRAIL_NODE_TITLES.triage_batch,
    timestamp: batch.startedAt,
    ...(batchExecutionStatus === undefined
      ? unavailable(REASONS.unrecognizedExecutionStatus, batch.status)
      : {}),
    details: {
      executionId: batch.executionId,
      workflowId: ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
      durationMs: batch.durationMs,
      confidenceFloor: batch.confidenceFloor,
      autonomy: batch.autonomy,
    },
  });

  addLink(alertsNodeId, 'triaged_in', batchNodeId);

  /**
   * The evidence the classifier was given: one node for a completed batch (a batch that is not
   * completed has none), drawn unavailable with a reason when it could not be read, so the shape of
   * the graph does not depend on what the viewer may read. It is a note, not a step: one `context`
   * edge ties it to the batch, with no connector node, and the classifications are linked from the
   * batch. The edge is `completed` even for an unavailable note, since the note is never `skipped`.
   */
  const addEvidence = (): void => {
    const { evidence, alertEvidenceFields } = source;
    const evidenceNodeId = addNode({
      id: 'evidence',
      type: 'evidence',
      status: evidence?.status === 'ok' ? 'completed' : 'unavailable',
      title: TRAIL_NODE_TITLES.evidence,
      ...(evidence === undefined
        ? unavailable(REASONS.evidenceNotRecorded)
        : evidence.status === 'unavailable'
          ? unavailable(evidence.reason)
          : {}),
      details: {
        ...(evidence?.status === 'ok' ? evidence.details : {}),
        alerts:
          evidence?.status === 'ok'
            ? alerts.slice(0, TRAIL_EVIDENCE_BOUNDS.maxAlerts).map(({ id }) => {
                const related = evidence.related.get(id);
                return {
                  alertId: id,
                  fields: alertEvidenceFields?.get(id) ?? [],
                  ...(related === undefined
                    ? {}
                    : {
                        relatedCount: related.count,
                        ...(related.summary === undefined
                          ? {}
                          : { relatedSummary: related.summary }),
                      }),
                };
              })
            : [],
        alertCount: alerts.length,
        ...(evidence?.status === 'ok' && alerts.length > TRAIL_EVIDENCE_BOUNDS.maxAlerts
          ? { truncated: true }
          : {}),
      },
    });
    addEdge(batchNodeId, 'context', evidenceNodeId, 'completed');
  };
  if (isCompleted) addEvidence();

  // Groups of alerts with the same verdict share one classification node.
  const groupsByVerdict = new Map<string, AlertGroup[]>();
  for (const group of groups) {
    groupsByVerdict.set(group.verdict, [...(groupsByVerdict.get(group.verdict) ?? []), group]);
  }

  const alertCountByInvestigation = new Map<string, number>();
  for (const { investigationId, alerts: groupAlertInputs } of groups) {
    if (investigationId === undefined) continue;
    alertCountByInvestigation.set(
      investigationId,
      (alertCountByInvestigation.get(investigationId) ?? 0) + groupAlertInputs.length
    );
  }

  const addOutcome = (
    group: AlertGroup,
    outcome: TrailOutcome,
    status: TrailNodeStatus,
    fromNodeId: string
  ): void => {
    // An outcome that is not final yet is not drawn: the trail ends at the last step that exists.
    if (outcome === 'awaiting_decision') return;
    const outcomeNodeId = addNode({
      id: `outcome:${group.key}`,
      type: 'outcome',
      status,
      title: TRAIL_NODE_TITLES.outcome,
      details: { outcome, alertCount: group.alerts.length, groupId: group.key },
    });
    addLink(fromNodeId, 'resulted_in', outcomeNodeId);
  };

  const addReviewAndOutcome = (
    group: AlertGroup,
    proposalNodeId: string,
    proposal: ProposalSummary
  ): void => {
    const outcome = proposalOutcome({ status: proposal.status, decision: proposal.decision });
    const { workflowExecutionId } = proposal;
    if (workflowExecutionId === undefined) {
      addOutcome(group, outcome, outcomeNodeStatus(outcome), proposalNodeId);
      return;
    }

    const record = reviews.get(workflowExecutionId);
    const reviewStatus =
      record?.status === 'ok' ? executionNodeStatus(record.executionStatus) : undefined;
    const reviewUnavailable =
      record === undefined
        ? unavailable(REASONS.reviewNotLoaded)
        : record.status === 'unavailable'
          ? unavailable(record.reason)
          : reviewStatus === undefined
            ? unavailable(REASONS.unrecognizedExecutionStatus, record.executionStatus)
            : {};
    const reviewNodeId = addNode({
      id: `review:${workflowExecutionId}`,
      type: 'review',
      status: reviewStatus ?? 'unavailable',
      title: TRAIL_NODE_TITLES.review,
      ...reviewUnavailable,
      details: {
        executionId: workflowExecutionId,
        executionStatus: record?.status === 'ok' ? record.executionStatus : undefined,
        workflowId: record?.status === 'ok' ? record.workflowId : undefined,
      },
    });
    addLink(proposalNodeId, 'reviewed_by', reviewNodeId);
    addOutcome(group, outcome, outcomeNodeStatus(outcome), reviewNodeId);
  };

  // The proposal branch of a group; returns nothing: it ends at a final outcome, or at the last step
  // while the outcome is undecided (a proposal to be created, a review that awaits a human), or at an
  // unavailable proposal whose outcome cannot be derived.
  const addProposalBranch = (group: AlertGroup, investigationNodeId: string): void => {
    const { proposalId, mode } = group;
    const unavailableProposal = (
      id: string,
      reason: TrailNodeUnavailableReasonCode,
      tagId?: string,
      detail?: string
    ): void => {
      const nodeId = addNode({
        id,
        type: 'proposal',
        status: 'unavailable',
        title: TRAIL_NODE_TITLES.proposal,
        ...unavailable(reason, detail),
        details: { proposalId: tagId ?? '', rootProposalId: tagId ?? '' },
      });
      addLink(investigationNodeId, 'opened', nodeId);
    };

    if (proposalId === undefined) {
      unavailableProposal(`proposal:none:${group.key}`, REASONS.noProposalRecorded);
      return;
    }

    const nodeId = `proposal:${proposalId}`;
    const record = proposals.get(proposalId);

    // The review creates the proposal, so a tag without a record yet is not a failed lookup.
    if (record === undefined) {
      const proposalNodeId = addNode({
        id: nodeId,
        type: 'proposal',
        status: 'pending_creation',
        title: TRAIL_NODE_TITLES.proposal,
        details: { proposalId, rootProposalId: proposalId },
      });
      addLink(investigationNodeId, 'opened', proposalNodeId);
      // The review has not created the proposal yet, so the outcome is still undecided.
      return;
    }

    if (record.status === 'unavailable') {
      unavailableProposal(nodeId, record.reason, proposalId);
      return;
    }

    const { proposal } = record;
    if (!isKnownProposalStatus(proposal.status)) {
      unavailableProposal(nodeId, REASONS.unrecognizedProposalStatus, proposalId, proposal.status);
      return;
    }

    const otherAlertCount = proposal.alertIds.filter((id) => !batchAlertIds.has(id)).length;
    // Emitted just before the proposal it created, which it feeds with a `created` link.
    const creationNodeId = addCreation(proposalId);
    const proposalNodeId = addNode({
      id: nodeId,
      type: 'proposal',
      status: proposalNodeStatus(proposal.status),
      title: TRAIL_NODE_TITLES.proposal,
      details: {
        proposalId: proposal.id,
        // The tag id the proposal was looked up by; `proposal.id` is the latest revision's.
        rootProposalId: proposalId,
        revision: proposal.revision,
        proposalStatus: proposal.status,
        category: proposal.category,
        confidence: proposal.confidence,
        expiresAt: proposal.expiresAt,
        actionWorkflowId: proposal.actionWorkflowId,
        openedByEarlierBatch: mode === 'join' ? true : undefined,
        otherAlertCount: otherAlertCount > 0 ? otherAlertCount : undefined,
      },
    });
    addLink(investigationNodeId, 'opened', proposalNodeId);
    if (creationNodeId !== undefined) addLink(creationNodeId, 'created', proposalNodeId);
    addReviewAndOutcome(group, proposalNodeId, proposal);
  };

  /**
   * The run that created the proposal, as a node of its own (one per execution, shared by the
   * proposals it created). `undefined` when the proposal has no creator record.
   */
  const addCreation = (proposalTagId: string): string | undefined => {
    const record = creations?.get(proposalTagId);
    if (record === undefined) return undefined;

    const id = `creation:${record.executionId}`;
    if (record.status === 'unavailable') {
      return addNode({
        id,
        type: 'proposal_creation',
        status: 'unavailable',
        title: TRAIL_NODE_TITLES.proposal_creation,
        ...unavailable(record.reason),
        details: {
          executionId: record.executionId,
          workflowId: ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID,
        },
      });
    }

    const creationStatus = executionNodeStatus(record.executionStatus);
    return addNode({
      id,
      type: 'proposal_creation',
      status: creationStatus ?? 'unavailable',
      title: TRAIL_NODE_TITLES.proposal_creation,
      timestamp: record.startedAt,
      ...(creationStatus === undefined
        ? unavailable(REASONS.unrecognizedExecutionStatus, record.executionStatus)
        : {}),
      details: {
        executionId: record.executionId,
        workflowId: record.workflowId,
        executionStatus: record.executionStatus,
        triggeredBy: record.triggeredBy,
        durationMs: record.durationMs,
      },
    });
  };

  const addInvestigation = (group: AlertGroup): string => {
    const { investigationId } = group;
    if (investigationId === undefined) {
      return addNode({
        id: `investigation:none:${group.key}`,
        type: 'investigation',
        status: 'unavailable',
        title: TRAIL_NODE_TITLES.investigation,
        ...unavailable(REASONS.noInvestigationRecorded),
        details: { conversationId: '', alertCount: group.alerts.length },
      });
    }

    const record = investigations.get(investigationId);
    return addNode({
      id: `investigation:${investigationId}`,
      type: 'investigation',
      status: record?.status === 'ok' ? 'completed' : 'unavailable',
      title: TRAIL_NODE_TITLES.investigation,
      ...(record === undefined
        ? unavailable(REASONS.investigationNotLoaded)
        : record.status === 'unavailable'
          ? unavailable(record.reason)
          : {}),
      details: {
        conversationId: investigationId,
        alertCount: alertCountByInvestigation.get(investigationId) ?? group.alerts.length,
        investigationStatus: record?.status === 'ok' ? record.investigationStatus : undefined,
        ...(record?.status === 'ok' ? investigationDetailsOf(record) : {}),
      },
    });
  };

  for (const group of groups) {
    // Alerts with no verdict have no classification, decision or Investigation to draw.
    if (group.verdict === 'no_verdict') {
      addOutcome(group, 'triage_failed', 'failed', batchNodeId);
      continue;
    }

    const refs = toAlertRefs(group, focusAlertId);
    const siblingRefs = (groupsByVerdict.get(group.verdict) ?? []).flatMap((sibling) =>
      toAlertRefs(sibling, focusAlertId)
    );
    const classificationRange = rangeOf(confidencesOf(siblingRefs));
    const classificationNodeId = addNode({
      id: `class:${group.verdict}`,
      type: 'classification',
      status: 'completed',
      title: TRAIL_NODE_TITLES.classification,
      details: {
        verdict: group.verdict,
        alertCount: siblingRefs.length,
        alerts: siblingRefs,
        confidenceMin: classificationRange.min,
        confidenceMax: classificationRange.max,
      },
    });
    addLink(batchNodeId, 'classified_as', classificationNodeId);

    const isFalsePositiveDecision =
      group.decision === 'proposal_candidate' || group.decision === 'below_floor';
    const decisionNodeId = addNode({
      id: `decision:${group.key}`,
      type: 'triage_decision',
      status: 'completed',
      title: TRAIL_NODE_TITLES.triage_decision,
      details: {
        outcome: group.decision,
        alertCount: group.alerts.length,
        alerts: refs,
        confidenceFloor: isFalsePositiveDecision ? batch.confidenceFloor : undefined,
        confidenceMin: isFalsePositiveDecision ? rangeOf(confidencesOf(refs)).min : undefined,
        mode: group.mode,
        groupId: group.key,
        proposalId: group.proposalId,
      },
    });
    addLink(classificationNodeId, 'evaluated', decisionNodeId);

    const investigationNodeId = addInvestigation(group);
    addLink(decisionNodeId, 'recorded_in', investigationNodeId);

    if (group.decision === 'proposal_candidate') {
      addProposalBranch(group, investigationNodeId);
    } else {
      addOutcome(group, 'no_action', 'completed', investigationNodeId);
    }
  }

  return {
    batchExecutionId: batch.executionId,
    focusAlertId,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
  };
};
