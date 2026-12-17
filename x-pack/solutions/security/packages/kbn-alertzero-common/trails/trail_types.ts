/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailRunGroup } from './trail_run_groups';

/** Look-back ranges the trails list and summary accept. */
export const TRAIL_RANGES = ['24h', '7d', '30d'] as const;
export type TrailRange = (typeof TRAIL_RANGES)[number];

/** The five connector kinds; each covers one or two link kinds. */
export const TRAIL_CONNECTOR_KINDS = [
  'execution',
  'verdict',
  'record',
  'outcome',
  'detection',
] as const;
export type TrailConnectorKind = (typeof TRAIL_CONNECTOR_KINDS)[number];

export type TrailNodeStatus =
  | 'completed'
  | 'in_progress'
  | 'failed'
  | 'skipped'
  | 'pending_creation'
  | 'unavailable';

export type TrailVerdict = 'true_positive' | 'false_positive' | 'inconclusive' | 'no_verdict';

export type TrailDecisionOutcome =
  | 'proposal_candidate'
  | 'below_floor'
  | 'not_a_false_positive'
  | 'failed';

export type TrailOutcome =
  | 'closed_as_false_positive'
  | 'awaiting_decision'
  | 'expired'
  | 'dismissed'
  | 'rejected'
  | 'action_failed'
  | 'no_action'
  | 'triage_failed';

export interface TrailAlertRef {
  id: string;
  verdict: TrailVerdict;
  confidence?: number;
  rationale?: string;
  contributingFactors?: string[];
  isFocus: boolean;
}

/**
 * Why a node is `unavailable`. The server sends one of these codes, never prose; the UI maps each
 * to a translated sentence and shows a code it does not know (a newer server) as it is.
 */
export const TRAIL_NODE_UNAVAILABLE_REASONS = {
  unrecognizedExecutionStatus: 'unrecognized_execution_status',
  unrecognizedProposalStatus: 'unrecognized_proposal_status',
  reviewNotLoaded: 'review_not_loaded',
  reviewNotFound: 'review_not_found',
  reviewUnreadable: 'review_unreadable',
  creationNotFound: 'creation_not_found',
  creationUnreadable: 'creation_unreadable',
  noInvestigationRecorded: 'no_investigation_recorded',
  investigationNotLoaded: 'investigation_not_loaded',
  investigationNotFound: 'investigation_not_found',
  investigationUnreadable: 'investigation_unreadable',
  noProposalRecorded: 'no_proposal_recorded',
  proposalsTruncated: 'proposals_truncated',
  proposalsUnreadable: 'proposals_unreadable',
  evidenceNotRecorded: 'evidence_not_recorded',
  evidenceNotFound: 'evidence_not_found',
  evidenceUnreadable: 'evidence_unreadable',
  investigationDetailsUnreadable: 'investigation_details_unreadable',
  investigationDetailsNotLoaded: 'investigation_details_not_loaded',
} as const;
export type TrailNodeUnavailableReasonCode =
  (typeof TRAIL_NODE_UNAVAILABLE_REASONS)[keyof typeof TRAIL_NODE_UNAVAILABLE_REASONS];

/** The longest `unavailableDetail` the server sends; a longer value is cut. */
export const TRAIL_NODE_UNAVAILABLE_DETAIL_MAX_LENGTH = 64;

/** One alert of the evidence node: its curated fields and what the analysis found related to it. */
export interface TrailEvidenceAlert {
  alertId: string;
  fields: Array<{ key: string; value: string }>;
  relatedCount?: number;
  relatedSummary?: string;
}

/** What an event of an Investigation's conversation is: a message, a round of the agent or an attachment. */
export type TrailInvestigationEventKind = 'message' | 'agent_round' | 'attachment';

/** One event of an Investigation's conversation; all text is plain text from the conversation, cut to a bound. */
export interface TrailInvestigationEvent {
  id: string;
  kind: TrailInvestigationEventKind;
  /** When the event was recorded (ISO). */
  time: string;
  /** The display name of who wrote a `message`. */
  author?: string;
  /** The first line of the recorded text. */
  text?: string;
  /** The names of the tools an `agent_round` called. */
  tools?: string[];
  attachmentType?: string;
}

interface TrailNodeBase {
  id: string;
  status: TrailNodeStatus;
  title: string;
  timestamp?: string;
  /**
   * A {@link TrailNodeUnavailableReasonCode} on an `unavailable` node. Typed `string`: a client may
   * receive a code a newer server added.
   */
  unavailableReason?: string;
  /** A short raw value that belongs to the reason, such as the status text that was not recognised. */
  unavailableDetail?: string;
}

export type TrailNode =
  | (TrailNodeBase & {
      /**
       * The detection rule that raised the alerts; the first node of a trail, linked to `alerts`.
       * Present only when the batch knows a rule id or a rule name.
       */
      type: 'detection_rule';
      details: { ruleId?: string; ruleName?: string; alertCount: number };
    })
  | (TrailNodeBase & {
      type: 'alerts';
      details: {
        ruleName?: string;
        ruleId?: string;
        alertCount: number;
        severities: Record<string, number>;
        earlierAttempts?: number;
      };
    })
  | (TrailNodeBase & {
      type: 'triage_batch';
      details: {
        executionId: string;
        /** The workflow the run belongs to, for the link to its execution page. */
        workflowId: string;
        durationMs?: number;
        confidenceFloor?: number;
        autonomy?: string;
      };
    })
  | (TrailNodeBase & {
      /**
       * The context the alert analysis was given before it classified the alerts; a completed batch
       * has one. It is a note tied to the batch by a `context` edge, not a step of the trail: nothing
       * flows through it. All text in it is plain text from alerts and runs.
       */
      type: 'evidence';
      details: {
        rule?: { name?: string; severity?: string; type?: string; description?: string };
        prevalence?: {
          totalAlerts: number;
          uniqueSources: number;
          uniqueActors: number;
          topSources: Array<{ name: string; alerts: number }>;
        };
        noise?: { totalAlerts: number; uniqueSources: number; uniqueActors: number };
        closeHistory?: { totalClosed: number; falsePositives: number; reasons?: string[] };
        entities?: Array<{ id: string; name?: string; type?: string }>;
        alerts: TrailEvidenceAlert[];
        /** The number of the batch's alerts found in the alerts index, which may exceed `alerts`. */
        alertCount: number;
        truncated?: boolean;
      };
    })
  | (TrailNodeBase & {
      type: 'classification';
      details: {
        verdict: TrailVerdict;
        alertCount: number;
        alerts: TrailAlertRef[];
        confidenceMin?: number;
        confidenceMax?: number;
      };
    })
  | (TrailNodeBase & {
      type: 'triage_decision';
      details: {
        outcome: TrailDecisionOutcome;
        alertCount: number;
        alerts: TrailAlertRef[];
        confidenceFloor?: number;
        confidenceMin?: number;
        mode?: 'mint' | 'join';
        /** The group key shared by the group's decision and outcome nodes; the UI matches on it. */
        groupId: string;
        /** The proposal id of the group, set only when the group has one; the UI matches on it. */
        proposalId?: string;
      };
    })
  | (TrailNodeBase & {
      type: 'investigation';
      details: {
        conversationId: string;
        alertCount: number;
        investigationStatus?: string;
        /** The model-written summary stored on the conversation, cut; absent until one is stored. */
        summary?: string;
        /** The conversation's last update (`updated_at`, ISO), whatever changed it; not when the summary was written. */
        updatedAt?: string;
        entities?: Array<{ id: string; name?: string; type?: string }>;
        /** The conversation's events: `eventCount` in total, `events` the latest ones, oldest first. */
        activity?: { eventCount: number; events: TrailInvestigationEvent[] };
        /** Why `entities` and `activity` are absent when the conversation could not be read in full. */
        detailsUnavailableReason?: TrailNodeUnavailableReasonCode;
      };
    })
  | (TrailNodeBase & {
      type: 'proposal';
      details: {
        /** The id of the latest revision, the one shown to the analyst. */
        proposalId: string;
        /**
         * The chain's root id: the `az:proposal:<id>` tag id that a decision's `proposalId` refers to.
         * It differs from `proposalId` once the proposal has been revised; the UI matches on it.
         */
        rootProposalId: string;
        revision?: number;
        proposalStatus?: string;
        category?: string;
        confidence?: string;
        expiresAt?: string;
        actionWorkflowId?: string;
        openedByEarlierBatch?: boolean;
        otherAlertCount?: number;
      };
    })
  | (TrailNodeBase & {
      /**
       * The run of the workflow that created a proposal, a second actor on it besides the
       * Investigation; drawn just before the proposal and linked to it by `created`. Its id is
       * `creation:<executionId>`, shared by the proposals the run created.
       */
      type: 'proposal_creation';
      details: {
        executionId: string;
        /** The id of the workflow the run belongs to. */
        workflowId: string;
        /** The raw execution status; undefined when the run could not be read. */
        executionStatus?: string;
        triggeredBy?: string;
        durationMs?: number;
      };
    })
  | (TrailNodeBase & {
      type: 'review';
      details: {
        executionId: string;
        executionStatus?: string;
        /** The workflow the run belongs to, from its execution document; absent when it had none. */
        workflowId?: string;
      };
    })
  | (TrailNodeBase & {
      type: 'outcome';
      details: {
        outcome: TrailOutcome;
        alertCount: number;
        /** The group key shared by the group's decision and outcome nodes; the UI matches on it. */
        groupId: string;
      };
    })
  | (TrailNodeBase & {
      /** A link of the trail drawn as a node between the two nodes it joins. */
      type: 'connector';
      details: {
        connectorKind: TrailConnectorKind;
        linkKind: TrailLinkKind;
        sourceId: string;
        targetId: string;
      };
    });

/** The links of the trail's spine; each is drawn as a connector node between the two nodes it joins. */
export type TrailLinkKind =
  | 'raised'
  | 'triaged_in'
  | 'classified_as'
  | 'evaluated'
  | 'recorded_in'
  | 'opened'
  | 'reviewed_by'
  | 'created'
  | 'resulted_in';

/** A link of the spine, or `context`: a note joined to its anchor by one edge and no connector node. */
export type TrailEdgeKind = TrailLinkKind | 'context';

export const TRAIL_CONNECTOR_KIND_BY_LINK: Readonly<Record<TrailLinkKind, TrailConnectorKind>> = {
  raised: 'detection',
  triaged_in: 'execution',
  reviewed_by: 'execution',
  created: 'execution',
  classified_as: 'verdict',
  evaluated: 'verdict',
  recorded_in: 'record',
  opened: 'record',
  resulted_in: 'outcome',
};

/**
 * Both edges of a link (`source -> connector`, `connector -> target`) carry the link's kind and state;
 * a `context` edge joins a note to its anchor directly.
 */
export interface TrailEdge {
  id: string;
  source: string;
  target: string;
  kind: TrailEdgeKind;
  state: 'completed' | 'pending' | 'skipped';
}

export interface Trail {
  batchExecutionId: string;
  focusAlertId?: string;
  nodes: TrailNode[];
  edges: TrailEdge[];
}

export type TrailUnavailableReason =
  | 'not_found'
  | 'not_triaged'
  | 'pending'
  | 'failed'
  | 'forbidden';

export type TrailResolution =
  | { kind: 'trail'; trail: Trail }
  | { kind: 'unavailable'; reason: TrailUnavailableReason };

export interface TrailListItem {
  batchExecutionId: string;
  /** The workflow the run belongs to, for the link to its execution page. */
  workflowId: string;
  /** The rule uuid of the run's first alert, for the link to the detection rule. */
  ruleId?: string;
  startedAt: string;
  durationMs?: number;
  status: string;
  ruleName?: string;
  alertCount?: number;
  verdictCounts?: Partial<Record<TrailVerdict, number>>;
}

export interface TrailListResponse {
  items: TrailListItem[];
  total: number;
  page: number;
  perPage: number;
  /** Runs per group among the scanned runs; only a response filtered by verdict has it. */
  verdictTotals?: Record<TrailRunGroup, number>;
  /** True when the range holds more runs than the verdict scan reads; only a filtered response has it. */
  truncated?: boolean;
}

export interface TrailSummary {
  range: TrailRange;
  unit: 'alerts';
  truePositive: number;
  falsePositive: number;
  inconclusive: number;
  failed: number;
  pendingProposals: number;
}
