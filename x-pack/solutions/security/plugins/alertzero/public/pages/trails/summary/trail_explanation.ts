/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  TRAIL_CLOSE_ALERTS_ACTION_WORKFLOW_ID,
  TRAIL_NODE_UNAVAILABLE_REASONS,
} from '@kbn/alertzero-common';
import type { Trail, TrailAlertRef, TrailNode, TrailOutcome } from '@kbn/alertzero-common';
import { foldConnectors } from '../graph/trail_focus_path';
import { isPastExpiry } from '../graph/trail_node_content';
import { withFocusAlert, withoutFocusAlert } from '../graph/trail_pin_focus';

/** `unavailable` and `skipped` are a run whose batch could not be read or did not run: it has no groups. */
export type ExplanationState = 'in_progress' | 'failed' | 'unavailable' | 'skipped' | 'ready';

export type GroupMeaningKind =
  | 'awaiting_decision'
  | 'awaiting_expired'
  | 'proposal_pending_creation'
  | 'executing'
  | 'superseded'
  | 'below_floor'
  | 'not_a_false_positive'
  | 'in_progress'
  | 'unavailable'
  | TrailOutcome;

/** The step of a group an unavailable node stands for. */
export type ExplanationHop = 'investigation' | 'proposal' | 'review' | 'creation';

export interface ExplanationUnavailableHop {
  nodeId: string;
  hop: ExplanationHop;
  reason: string;
  detail?: string;
}

export interface ExplanationGroup {
  groupId: string;
  isFocus: boolean;
  verdict: string;
  alertCount: number;
  alerts: TrailAlertRef[];
  confidenceMin?: number;
  confidenceMax?: number;
  floor?: number;
  /** At most two contributing factors, most frequent first. */
  reasons: string[];
  /** The focus alert's, else the first alert's. */
  rationale?: string;
  /** The alert `rationale` belongs to. */
  rationaleAlertId?: string;
  /**
   * True when the alerts of the group have different confidences. The server groups by verdict, so
   * the verdicts of a group never differ.
   */
  confidencesDiffer: boolean;
  mode?: 'mint' | 'join';
  /** Typed `string` as well: a kind this UI does not know (a newer server) is shown as it is. */
  meaning: {
    kind: GroupMeaningKind | string;
    expiresAt?: string;
    /** For `kind: 'unavailable'`: the code and the raw value of the node's reason. */
    reason?: string;
    detail?: string;
  };
  proposal?: {
    proposalStatus?: string;
    category?: string;
    expiresAt?: string;
    action: 'close_alerts_as_false_positive' | 'unknown';
    alertCount: number;
  };
  /**
   * What the Investigation of the group recorded, read from its node; a field the node does not have is
   * absent. `detailsUnavailableReason` says why the entities and events could not be read.
   */
  investigation?: {
    nodeId: string;
    conversationId: string;
    status?: string;
    summary?: string;
    updatedAt?: string;
    entityCount?: number;
    eventCount?: number;
    detailsUnavailableReason?: string;
  };
  /** The ids of the group's alerts, to pick its own alerts from the evidence node. */
  evidenceAlertIds: string[];
  /** The hops of the group that could not be read (a lookup failed, or a status was not recognised). */
  unavailable: ExplanationUnavailableHop[];
  /** The hops the run never recorded: no Investigation tag, no proposal tag. Nothing failed to read. */
  notRecorded: ExplanationUnavailableHop[];
}

/** What the run recorded of the facts the classifier was given; absent when the trail has no evidence node. */
export interface ExplanationEvidence {
  status: 'ok' | 'unavailable';
  /** For `unavailable`: the code and the raw value of the node's reason. */
  reason?: string;
  detail?: string;
  details?: NodeOf<'evidence'>['details'];
}

export interface TrailExplanation {
  state: ExplanationState;
  ruleName?: string;
  floor?: number;
  autonomy?: string;
  startedAt?: string;
  durationMs?: number;
  earlierAttempts?: number;
  /** Set when the state is `unavailable`: why the batch of the run could not be read. */
  unavailable?: { reason: string; detail?: string };
  /** Read from the evidence node of the run; every group shows its own alerts of it. */
  evidence?: ExplanationEvidence;
  /** The group of the opened proposal, else of the focus alert, first; then the others in graph order. */
  groups: ExplanationGroup[];
}

type NodeOf<T extends TrailNode['type']> = Extract<TrailNode, { type: T }>;

const MAX_REASONS = 2;
const UNKNOWN_UNAVAILABLE_REASON = 'unknown';

/** The reasons that say the server never recorded the step; every other reason is a failed read. */
const NOT_RECORDED_REASONS: ReadonlySet<string> = new Set([
  TRAIL_NODE_UNAVAILABLE_REASONS.noInvestigationRecorded,
  TRAIL_NODE_UNAVAILABLE_REASONS.noProposalRecorded,
  TRAIL_NODE_UNAVAILABLE_REASONS.evidenceNotRecorded,
]);

/** Whether a reason says the step was never recorded, which is no failure; any other reason is one. */
export const isNotRecordedReason = (reason: string): boolean => NOT_RECORDED_REASONS.has(reason);

// A status this UI does not know (a newer server, `pending_creation` on a batch) is not a ready run.
const getState = (batch: NodeOf<'triage_batch'> | undefined): ExplanationState => {
  if (batch === undefined) return 'ready';
  switch (batch.status) {
    case 'completed':
      return 'ready';
    case 'in_progress':
    case 'failed':
    case 'skipped':
      return batch.status;
    default:
      return 'unavailable';
  }
};

// The server omits the key of a value it does not have; a value of another shape is read as absent.
const asNumbers = (values: Array<number | undefined>): number[] =>
  values.filter((value): value is number => typeof value === 'number' && !Number.isNaN(value));

// A count the server did not send, or sent in another shape, is read as none, never as NaN.
const toCount = (value: number | undefined): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

/** The most frequent contributing factors of the alerts; equally frequent ones keep their order. */
const getReasons = (alerts: TrailAlertRef[]): string[] => {
  const counts = new Map<string, number>();
  alerts.forEach(({ contributingFactors }) =>
    (Array.isArray(contributingFactors) ? contributingFactors : []).forEach((factor) =>
      counts.set(factor, (counts.get(factor) ?? 0) + 1)
    )
  );
  return [...counts.entries()]
    .sort(([, countA], [, countB]) => countB - countA)
    .slice(0, MAX_REASONS)
    .map(([factor]) => factor);
};

const toUnavailable = ({ id, unavailableReason, unavailableDetail }: TrailNode) => ({
  nodeId: id,
  reason: unavailableReason || UNKNOWN_UNAVAILABLE_REASON,
  detail: unavailableDetail || undefined,
});

// A completed node with details is the evidence; anything else, a status or a shape this UI does not know, is not.
const toEvidence = (node: NodeOf<'evidence'>): ExplanationEvidence => {
  if (node.status === 'completed' && typeof node.details === 'object' && node.details !== null) {
    return { status: 'ok', details: node.details };
  }
  const { reason, detail } = toUnavailable(node);
  return { status: 'unavailable', reason, detail };
};

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** The fields of an Investigation node's details that the Summary shows; each is left out when absent or of another shape. */
const toInvestigationRecord = ({
  summary,
  updatedAt,
  entities,
  activity,
  detailsUnavailableReason,
}: NodeOf<'investigation'>['details']): Pick<
  NonNullable<ExplanationGroup['investigation']>,
  'summary' | 'updatedAt' | 'entityCount' | 'eventCount' | 'detailsUnavailableReason'
> => ({
  ...(isText(summary) ? { summary } : {}),
  ...(isText(updatedAt) ? { updatedAt } : {}),
  ...(Array.isArray(entities) ? { entityCount: entities.length } : {}),
  ...(isCount(activity?.eventCount) ? { eventCount: activity?.eventCount } : {}),
  ...(isText(detailsUnavailableReason) ? { detailsUnavailableReason } : {}),
});

/** Why the batch cannot be read: its own reason, else the raw status when it is not `unavailable`. */
const toBatchUnavailable = (batch: NodeOf<'triage_batch'>) => {
  if (batch.unavailableReason || batch.status === 'unavailable') return toUnavailable(batch);
  return {
    nodeId: batch.id,
    reason: TRAIL_NODE_UNAVAILABLE_REASONS.unrecognizedExecutionStatus,
    detail: String(batch.status),
  };
};

/**
 * Turns a trail into plain data for the Summary: one group per triage decision (plus one per
 * outcome that has no decision, the alerts that got no verdict), read from the same nodes and links
 * the graph draws. It holds no copy; the UI words each `meaning.kind`.
 * The group of the focus alert is listed first: the pinned alert when `options.pinnedAlertId` names an
 * alert of the trail (it replaces the server's focus alert), else the server's.
 * With `options.proposalId` and no pinned alert the trail was opened from that proposal: its alert is
 * only a lookup key, so the server's focus alert is dropped (no group is a focus group, no alert is
 * highlighted) and the group of the proposal is listed first instead.
 */
export const buildTrailExplanation = (
  trail: Trail,
  now: number = Date.now(),
  {
    pinnedAlertId,
    proposalId: openedFromProposalId,
  }: { pinnedAlertId?: string; proposalId?: string } = {}
): TrailExplanation => {
  const openedProposalId = pinnedAlertId === undefined ? openedFromProposalId : undefined;
  const { nodes, focusAlertId } =
    openedProposalId === undefined
      ? withFocusAlert(trail, pinnedAlertId)
      : withoutFocusAlert(trail);
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const links = foldConnectors(trail);
  const targetsOf = (sourceId: string, kind: string): TrailNode[] =>
    links.flatMap((link) => {
      const target =
        link.source === sourceId && link.kind === kind ? nodesById.get(link.target) : undefined;
      return target ? [target] : [];
    });
  const sourcesOf = (targetId: string, kind: string): TrailNode[] =>
    links.flatMap((link) => {
      const source =
        link.target === targetId && link.kind === kind ? nodesById.get(link.source) : undefined;
      return source ? [source] : [];
    });

  const batch = nodes.find((node): node is NodeOf<'triage_batch'> => node.type === 'triage_batch');
  const alertsOrigin = nodes.find((node): node is NodeOf<'alerts'> => node.type === 'alerts');
  const ruleNode = nodes.find(
    (node): node is NodeOf<'detection_rule'> => node.type === 'detection_rule'
  );
  const decisions = nodes.filter(
    (node): node is NodeOf<'triage_decision'> => node.type === 'triage_decision'
  );
  const outcomes = nodes.filter((node): node is NodeOf<'outcome'> => node.type === 'outcome');
  const proposals = nodes.filter((node): node is NodeOf<'proposal'> => node.type === 'proposal');
  const evidenceNode = nodes.find((node): node is NodeOf<'evidence'> => node.type === 'evidence');
  const state = getState(batch);

  const buildGroup = (
    decision: NodeOf<'triage_decision'> | undefined,
    outcomeNode: NodeOf<'outcome'> | undefined
  ): ExplanationGroup => {
    const groupId = decision?.details.groupId ?? outcomeNode?.details.groupId ?? '';
    const decisionAlerts = decision?.details.alerts;
    const alerts = Array.isArray(decisionAlerts) ? decisionAlerts : [];
    const classification = decision
      ? sourcesOf(decision.id, 'evaluated').find(
          (node): node is NodeOf<'classification'> => node.type === 'classification'
        )
      : undefined;
    const verdict = classification?.details.verdict ?? alerts[0]?.verdict ?? 'no_verdict';
    const focusAlert = alerts.find(
      ({ id, isFocus }) => isFocus || (focusAlertId !== undefined && id === focusAlertId)
    );
    const rationaleAlert = focusAlert ?? alerts[0];
    const confidences = asNumbers(alerts.map(({ confidence }) => confidence));

    const investigationNode = decision
      ? targetsOf(decision.id, 'recorded_in').find(
          (node): node is NodeOf<'investigation'> => node.type === 'investigation'
        )
      : undefined;
    const proposalId = decision?.details.proposalId;
    const decisionOutcome = decision?.details.outcome;
    // The graph draws a proposal only for a candidate; a below-floor alert re-triaged from an earlier
    // run can still carry a proposal tag, which is not this group's proposal.
    const isCandidate = decisionOutcome === 'proposal_candidate';
    const proposalNode = isCandidate
      ? proposals.find(
          ({ id, details }) =>
            (proposalId !== undefined && details.rootProposalId === proposalId) ||
            // The server names the placeholder of a group that has no proposal recorded after the group.
            (proposalId === undefined && id === `proposal:none:${groupId}`)
        )
      : undefined;
    // A proposal that is unreadable, or tagged on the alerts but not created yet, has nothing to show.
    const recordedProposal =
      proposalNode?.status === 'unavailable' || proposalNode?.status === 'pending_creation'
        ? undefined
        : proposalNode;
    const hopByNodeId = new Map<string, ExplanationHop>();
    const addHops = (hop: ExplanationHop, hopNodes: Array<TrailNode | undefined>): void =>
      hopNodes.forEach((node) => node && hopByNodeId.set(node.id, hop));
    addHops('investigation', [investigationNode]);
    addHops('proposal', [proposalNode]);
    if (proposalNode) {
      addHops('review', targetsOf(proposalNode.id, 'reviewed_by'));
      addHops('creation', sourcesOf(proposalNode.id, 'created'));
    }
    const unavailableHops = nodes.flatMap((node) => {
      const hop = hopByNodeId.get(node.id);
      return hop && node.status === 'unavailable' ? [{ ...toUnavailable(node), hop }] : [];
    });
    const unavailable = unavailableHops.filter(({ reason }) => !NOT_RECORDED_REASONS.has(reason));
    const notRecorded = unavailableHops.filter(({ reason }) => NOT_RECORDED_REASONS.has(reason));

    const outcome = outcomeNode?.details.outcome;
    const meaning = ((): ExplanationGroup['meaning'] => {
      // The decision tells why nothing was proposed; the outcome node of those groups only says "no action".
      if (decisionOutcome === 'below_floor') return { kind: 'below_floor' };
      if (decisionOutcome === 'not_a_false_positive') return { kind: 'not_a_false_positive' };
      if (decisionOutcome === 'failed') return { kind: outcome ?? 'triage_failed' };
      if (outcome !== undefined && outcome !== 'awaiting_decision') return { kind: outcome };

      if (proposalNode?.status === 'unavailable') {
        const { reason, detail } = toUnavailable(proposalNode);
        return { kind: 'unavailable', reason, detail };
      }
      if (proposalNode === undefined) {
        return { kind: state === 'in_progress' ? 'in_progress' : 'unavailable' };
      }
      if (proposalNode.status === 'pending_creation') return { kind: 'proposal_pending_creation' };
      const { proposalStatus, expiresAt } = proposalNode.details;
      // The statuses with no outcome node (`executing`, `superseded`) are worded by their own kind; a
      // status this UI does not know stays the raw word.
      if (proposalStatus !== 'pending') return { kind: proposalStatus ?? 'unavailable' };
      return {
        kind: isPastExpiry(proposalNode.details, now) ? 'awaiting_expired' : 'awaiting_decision',
        expiresAt,
      };
    })();

    // Every group that joined the proposal counts, plus the alerts it holds from other runs.
    const proposalAlertCount = recordedProposal
      ? decisions
          .filter(
            ({ details }) =>
              details.outcome === 'proposal_candidate' &&
              details.proposalId === recordedProposal.details.rootProposalId
          )
          .reduce((total, { details }) => total + toCount(details.alertCount), 0) +
        toCount(recordedProposal.details.otherAlertCount)
      : 0;

    return {
      groupId,
      isFocus: focusAlert !== undefined,
      verdict,
      alertCount: decision?.details.alertCount ?? outcomeNode?.details.alertCount ?? alerts.length,
      alerts,
      confidenceMin: confidences.length > 0 ? Math.min(...confidences) : undefined,
      confidenceMax: confidences.length > 0 ? Math.max(...confidences) : undefined,
      floor: decision?.details.confidenceFloor,
      reasons: getReasons(alerts),
      rationale: rationaleAlert?.rationale,
      rationaleAlertId: rationaleAlert?.rationale ? rationaleAlert.id : undefined,
      confidencesDiffer: new Set(confidences).size > 1,
      mode: decision?.details.mode,
      meaning,
      proposal: recordedProposal && {
        proposalStatus: recordedProposal.details.proposalStatus,
        category: recordedProposal.details.category,
        expiresAt: recordedProposal.details.expiresAt,
        action:
          recordedProposal.details.actionWorkflowId === TRAIL_CLOSE_ALERTS_ACTION_WORKFLOW_ID
            ? 'close_alerts_as_false_positive'
            : 'unknown',
        alertCount: proposalAlertCount,
      },
      investigation:
        investigationNode && investigationNode.status !== 'unavailable'
          ? {
              nodeId: investigationNode.id,
              conversationId: investigationNode.details.conversationId,
              status: investigationNode.details.investigationStatus,
              ...toInvestigationRecord(investigationNode.details),
            }
          : undefined,
      evidenceAlertIds: alerts.map(({ id }) => id),
      unavailable,
      notRecorded,
    };
  };

  const orderOf = (node: TrailNode | undefined): number => (node ? nodes.indexOf(node) : -1);
  const outcomeByGroupId = new Map(outcomes.map((node) => [node.details.groupId, node]));
  const decidedGroupIds = new Set(decisions.map(({ details }) => details.groupId));
  const entries = [
    ...decisions.map((decision) => ({
      order: orderOf(decision),
      // Only a candidate is the group of a proposal, as for the proposal node of the group.
      isOpened:
        openedProposalId !== undefined &&
        decision.details.outcome === 'proposal_candidate' &&
        decision.details.proposalId === openedProposalId,
      group: buildGroup(decision, outcomeByGroupId.get(decision.details.groupId)),
    })),
    // Alerts with no verdict have no decision, only an outcome node.
    ...outcomes
      .filter(({ details }) => !decidedGroupIds.has(details.groupId))
      .map((outcomeNode) => ({
        order: orderOf(outcomeNode),
        isOpened: false,
        group: buildGroup(undefined, outcomeNode),
      })),
  ].sort((a, b) => a.order - b.order);
  const groups = entries.map(({ group }) => group);
  const openedGroups = entries.filter(({ isOpened }) => isOpened).map(({ group }) => group);

  const batchUnavailable = state === 'unavailable' && batch ? toBatchUnavailable(batch) : undefined;

  return {
    state,
    unavailable: batchUnavailable && {
      reason: batchUnavailable.reason,
      detail: batchUnavailable.detail,
    },
    ruleName: alertsOrigin?.details.ruleName ?? ruleNode?.details.ruleName,
    floor: batch?.details.confidenceFloor,
    autonomy: batch?.details.autonomy,
    startedAt: batch?.timestamp,
    durationMs: batch?.details.durationMs,
    earlierAttempts: alertsOrigin?.details.earlierAttempts,
    evidence: evidenceNode && toEvidence(evidenceNode),
    // A stable order: the groups of the opened proposal, then of the focus alert, come first, the
    // others keep the graph order.
    groups: [
      ...openedGroups,
      ...groups.filter((group) => !openedGroups.includes(group) && group.isFocus),
      ...groups.filter((group) => !openedGroups.includes(group) && !group.isFocus),
    ],
  };
};
