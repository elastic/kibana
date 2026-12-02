/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRAIL_CONNECTOR_KIND_BY_LINK } from '@kbn/alertzero-common';
import type {
  Trail,
  TrailAlertRef,
  TrailEdge,
  TrailEdgeKind,
  TrailLinkKind,
  TrailNode,
  TrailVerdict,
} from '@kbn/alertzero-common';

type NodeOf<T extends TrailNode['type']> = Extract<TrailNode, { type: T }>;

export const alertRef = (
  id: string,
  verdict: TrailVerdict = 'false_positive',
  overrides: Partial<TrailAlertRef> = {}
): TrailAlertRef => ({ id, verdict, isFocus: false, ...overrides });

export const edge = (
  source: string,
  kind: TrailEdgeKind,
  target: string,
  state: TrailEdge['state'] = 'completed'
): TrailEdge => ({ id: `${source}--${kind}--${target}`, source, target, kind, state });

const CONNECTOR_STATUS_BY_STATE: Record<TrailEdge['state'], NodeOf<'connector'>['status']> = {
  completed: 'completed',
  pending: 'in_progress',
  skipped: 'skipped',
};

/** The connector node and the two edges the server emits for the link `source -kind-> target`. */
export const connect = (
  source: string,
  kind: TrailLinkKind,
  target: string,
  state: TrailEdge['state'] = 'completed'
): { node: NodeOf<'connector'>; edges: TrailEdge[] } => {
  const id = `connector:${kind}:${source}:${target}`;
  return {
    node: {
      id,
      type: 'connector',
      status: CONNECTOR_STATUS_BY_STATE[state],
      title: 'Connector',
      details: {
        connectorKind: TRAIL_CONNECTOR_KIND_BY_LINK[kind],
        linkKind: kind,
        sourceId: source,
        targetId: target,
      },
    },
    edges: [edge(source, kind, id, state), edge(id, kind, target, state)],
  };
};

/**
 * Draws every edge of a trail of plain links as a connector between its nodes, as the server does;
 * a `context` edge joins a note to its anchor directly and stays as it is.
 */
export const connectLinks = ({ nodes, edges, ...rest }: Trail): Trail => {
  const connected = edges.flatMap(({ source, kind, target, state }) =>
    kind === 'context' ? [] : [connect(source, kind, target, state)]
  );
  const connectedEdges = connected.flatMap((link) => link.edges);
  const contextEdges = edges.filter(({ kind }) => kind === 'context');
  return {
    ...rest,
    nodes: [...nodes, ...connected.map(({ node }) => node)],
    edges: [...connectedEdges, ...contextEdges],
  };
};

export const ruleNode = (
  overrides: Partial<NodeOf<'detection_rule'>> = {}
): NodeOf<'detection_rule'> => ({
  id: 'rule',
  type: 'detection_rule',
  status: 'completed',
  title: 'Detection rule',
  details: { ruleId: 'rule-1', ruleName: 'Suspicious Login', alertCount: 4 },
  ...overrides,
});

export const alertsNode = (overrides: Partial<NodeOf<'alerts'>> = {}): NodeOf<'alerts'> => ({
  id: 'alerts',
  type: 'alerts',
  status: 'completed',
  title: 'Alerts',
  details: { ruleName: 'Suspicious Login', alertCount: 4, severities: { high: 3, low: 1 } },
  ...overrides,
});

export const batchNode = (
  overrides: Partial<NodeOf<'triage_batch'>> = {}
): NodeOf<'triage_batch'> => ({
  id: 'batch',
  type: 'triage_batch',
  status: 'completed',
  title: 'Triage run',
  details: {
    executionId: 'batch-exec-1',
    workflowId: 'system-security-floor-alert-triage-batch',
    durationMs: 65_000,
    confidenceFloor: 0.85,
    autonomy: 'auto',
  },
  ...overrides,
});

export const classificationNode = (
  alerts: TrailAlertRef[],
  overrides: Partial<NodeOf<'classification'>> = {}
): NodeOf<'classification'> => ({
  id: 'class:false_positive',
  type: 'classification',
  status: 'completed',
  title: 'Classification',
  details: {
    verdict: 'false_positive',
    alertCount: alerts.length,
    alerts,
    confidenceMin: 0.57,
    confidenceMax: 0.93,
  },
  ...overrides,
});

export const decisionNode = (
  key: string,
  alerts: TrailAlertRef[],
  details: Partial<NodeOf<'triage_decision'>['details']> = {}
): NodeOf<'triage_decision'> => ({
  id: `decision:${key}`,
  type: 'triage_decision',
  status: 'completed',
  title: 'Decision',
  details: {
    outcome: 'proposal_candidate',
    alertCount: alerts.length,
    alerts,
    groupId: key,
    ...details,
  },
});

export const investigationNode = (
  id: string,
  overrides: Partial<NodeOf<'investigation'>['details']> = {}
): NodeOf<'investigation'> => ({
  id: `investigation:${id}`,
  type: 'investigation',
  status: 'completed',
  title: 'Investigation',
  details: { conversationId: id, alertCount: 2, investigationStatus: 'open', ...overrides },
});

/**
 * What the trail reads of the real captured Investigation conversation (`b5f5fbcd`, the closure
 * proposal of the `gcp processes` run): the stored summary, its two affected entities and the four
 * events it records (the creation, the hidden impact attachment and the metadata update are not events).
 */
export const capturedInvestigationDetails = (): Pick<
  NodeOf<'investigation'>['details'],
  'summary' | 'updatedAt' | 'entities' | 'activity'
> => ({
  summary:
    'The `gcp processes` alerts matched a routine health check by the liveness-probe account: `/bin/sh -c cat /healthz`. Triage classified the alerts as false positives and proposed closing two alerts. A human decision is required.',
  updatedAt: '2026-11-30T15:29:39.384Z',
  entities: [
    {
      id: 'host:gke-prod-cluster-billing-api-7f3a',
      name: 'gke-prod-cluster-billing-api-7f3a',
      type: 'host',
    },
    {
      id: 'user:liveness-probe@prod-billing-project.iam.gserviceaccount.com',
      name: 'liveness-probe@prod-billing-project.iam.gserviceaccount.com',
      type: 'user',
    },
  ],
  activity: {
    eventCount: 4,
    events: [
      {
        id: '6492a5e0-8643-4599-a33f-2c76dc3319ba',
        kind: 'attachment',
        time: '2026-11-30T15:29:05.755Z',
        attachmentType: 'security.alerts',
        text: 'Alerts in this Investigation',
      },
      {
        id: 'e683ab30-ee51-4094-b97f-938428bdc266',
        kind: 'message',
        time: '2026-11-30T15:29:06.378Z',
        author: 'Alert Triage worker',
        text: 'Proposing to close **2 alerts** out of 4 analyzed from rule **gcp processes** as false positives.',
      },
      {
        id: '68a0b6a2-526b-44c9-ad1f-6759146f2943',
        kind: 'message',
        time: '2026-11-30T15:29:11.711Z',
        author: 'Alert Triage worker',
        text: 'Closure of 2 alerts classified as false positive at or above the 0.5 confidence floor was handed to the closure review. Autonomy level: manual. A human decision is required. This Investigation is clo…',
      },
      {
        id: '1fda1f32-c1f5-4366-8794-6ea5c6798b94',
        kind: 'attachment',
        time: '2026-11-30T15:29:20.271Z',
        attachmentType: 'platform.proposal',
      },
    ],
  },
});

/** An Investigation that recorded something: `capturedInvestigationDetails`, unless `details` replaces them. */
export const recordedInvestigationNode = (
  id: string,
  details: Partial<NodeOf<'investigation'>['details']> = {},
  overrides: Partial<NodeOf<'investigation'>> = {}
): NodeOf<'investigation'> => ({
  ...investigationNode(id, { ...capturedInvestigationDetails(), ...details }),
  ...overrides,
});

export const proposalNode = (
  id: string,
  overrides: Partial<NodeOf<'proposal'>> = {}
): NodeOf<'proposal'> => ({
  id: `proposal:${id}`,
  type: 'proposal',
  status: 'in_progress',
  title: 'Proposal',
  details: {
    proposalId: id,
    rootProposalId: id,
    proposalStatus: 'pending',
    category: 'false_positive',
  },
  ...overrides,
});

export const reviewNode = (executionId: string): NodeOf<'review'> => ({
  id: `review:${executionId}`,
  type: 'review',
  status: 'in_progress',
  title: 'Review',
  details: {
    executionId,
    executionStatus: 'waiting_for_input',
    workflowId: 'system-create-proposal',
  },
});

export const creationNode = (
  executionId: string,
  overrides: Partial<NodeOf<'proposal_creation'>> = {}
): NodeOf<'proposal_creation'> => ({
  id: `creation:${executionId}`,
  type: 'proposal_creation',
  status: 'completed',
  title: 'Proposal creation',
  timestamp: '2026-11-22T10:23:09.757Z',
  details: {
    executionId,
    workflowId: 'system-create-alertzero-proposal',
    executionStatus: 'completed',
    triggeredBy: 'workflow-step',
    durationMs: 90_000,
  },
  ...overrides,
});

/**
 * The evidence node of a completed batch, with the values of the real captured classify run
 * (`gcp processes`, four alerts from one source and one actor). Pass `details` to replace them.
 */
export const evidenceNode = (overrides: Partial<NodeOf<'evidence'>> = {}): NodeOf<'evidence'> => ({
  id: 'evidence',
  type: 'evidence',
  status: 'completed',
  title: 'Evidence',
  details: {
    rule: { name: 'gcp processes', severity: 'high', type: 'query' },
    prevalence: {
      totalAlerts: 4,
      uniqueSources: 1,
      uniqueActors: 1,
      topSources: [{ name: 'gke-prod-cluster-billing-api-7f3a', alerts: 4 }],
    },
    noise: { totalAlerts: 4, uniqueSources: 1, uniqueActors: 1 },
    closeHistory: { totalClosed: 0, falsePositives: 0 },
    alerts: [
      {
        alertId: 'a1',
        fields: [
          { key: 'event_action', value: 'exec' },
          { key: 'process_command_line', value: '/bin/sh -c probe' },
        ],
        relatedCount: 3,
      },
      { alertId: 'a2', fields: [{ key: 'host_name', value: 'gke-prod-1' }], relatedCount: 3 },
    ],
    alertCount: 2,
  },
  ...overrides,
});

/**
 * The trail with an evidence note drawn the way the server does: the node right after the batch and
 * the connector into it, tied to the batch by one `context` edge and no connector.
 */
export const withEvidenceNote = (
  trail: Trail,
  node: NodeOf<'evidence'> = evidenceNode()
): Trail => {
  const lastIndexOf = (matches: (candidate: TrailNode) => boolean): number =>
    trail.nodes.reduce((last, candidate, index) => (matches(candidate) ? index : last), -1);
  const insertAt =
    Math.max(
      lastIndexOf(({ id }) => id === 'batch'),
      lastIndexOf(
        (candidate) => candidate.type === 'connector' && candidate.details.targetId === 'batch'
      ),
      lastIndexOf(({ type }) => type === 'evidence')
    ) + 1;

  return {
    ...trail,
    nodes: [...trail.nodes.slice(0, insertAt), node, ...trail.nodes.slice(insertAt)],
    edges: [...trail.edges, edge('batch', 'context', node.id)],
  };
};

export const outcomeNode = (
  key: string,
  outcome: NodeOf<'outcome'>['details']['outcome'],
  alertCount = 1
): NodeOf<'outcome'> => ({
  id: `outcome:${key}`,
  type: 'outcome',
  status: outcome === 'awaiting_decision' ? 'in_progress' : 'completed',
  title: 'Outcome',
  details: { outcome, alertCount, groupId: key },
});

/**
 * A batch of four alerts: `a1` and `a2` are a confident false positive that minted a proposal,
 * `a3` is a false positive below the floor and `a4` is a true positive. Both false-positive groups
 * share the `false_positive` classification and the proposal's Investigation. `a1` is the focus.
 * As the server draws it: the detection rule raised the alerts, every link is solid, and the
 * candidate group has no outcome node while its proposal awaits a decision (its trail ends at the
 * review run).
 */
export const forkedTrail = (focusAlertId?: string): Trail => {
  const ref = (id: string, verdict: TrailVerdict) =>
    alertRef(id, verdict, { isFocus: id === focusAlertId, confidence: 0.9 });
  const candidates = [ref('a1', 'false_positive'), ref('a2', 'false_positive')];
  const belowFloor = [ref('a3', 'false_positive')];
  const truePositives = [ref('a4', 'true_positive')];

  return connectLinks({
    batchExecutionId: 'batch-exec-1',
    focusAlertId,
    nodes: [
      ruleNode(),
      alertsNode(),
      batchNode(),
      classificationNode([...candidates, ...belowFloor]),
      classificationNode(truePositives, {
        id: 'class:true_positive',
        details: { verdict: 'true_positive', alertCount: 1, alerts: truePositives },
      }),
      decisionNode('fp-candidate', candidates, {
        mode: 'mint',
        confidenceFloor: 0.85,
        proposalId: 'prop-1',
      }),
      decisionNode('fp-below', belowFloor, {
        outcome: 'below_floor',
        confidenceFloor: 0.85,
        confidenceMin: 0.57,
      }),
      decisionNode('tp', truePositives, { outcome: 'not_a_false_positive' }),
      investigationNode('inv-1', { alertCount: 3 }),
      investigationNode('inv-2', { alertCount: 1 }),
      proposalNode('prop-1'),
      reviewNode('review-exec-1'),
      outcomeNode('fp-below', 'no_action'),
      outcomeNode('tp', 'no_action'),
    ],
    edges: [
      edge('rule', 'raised', 'alerts'),
      edge('alerts', 'triaged_in', 'batch'),
      edge('batch', 'classified_as', 'class:false_positive'),
      edge('batch', 'classified_as', 'class:true_positive'),
      edge('class:false_positive', 'evaluated', 'decision:fp-candidate'),
      edge('class:false_positive', 'evaluated', 'decision:fp-below'),
      edge('class:true_positive', 'evaluated', 'decision:tp'),
      edge('decision:fp-candidate', 'recorded_in', 'investigation:inv-1'),
      edge('decision:fp-below', 'recorded_in', 'investigation:inv-1'),
      edge('decision:tp', 'recorded_in', 'investigation:inv-2'),
      edge('investigation:inv-1', 'opened', 'proposal:prop-1'),
      edge('proposal:prop-1', 'reviewed_by', 'review:review-exec-1'),
      edge('investigation:inv-1', 'resulted_in', 'outcome:fp-below'),
      edge('investigation:inv-2', 'resulted_in', 'outcome:tp'),
    ],
  });
};

/**
 * Two confident false positives on one shared Investigation that minted different proposals: two
 * candidate groups, one Investigation, two proposals and two reviews. Both reviews have settled
 * (closed as false positive, dismissed), so each group has a final outcome node.
 */
export const twoCandidateTrail = (focusAlertId?: string): Trail => {
  const ref = (id: string) =>
    alertRef(id, 'false_positive', { isFocus: id === focusAlertId, confidence: 0.9 });
  const first = [ref('a1')];
  const second = [ref('a2')];

  return connectLinks({
    batchExecutionId: 'batch-exec-1',
    focusAlertId,
    nodes: [
      ruleNode(),
      alertsNode(),
      batchNode(),
      classificationNode([...first, ...second]),
      decisionNode('cand-1', first, { mode: 'mint', proposalId: 'prop-1' }),
      decisionNode('cand-2', second, { mode: 'mint', proposalId: 'prop-2' }),
      investigationNode('inv-1', { alertCount: 2 }),
      proposalNode('prop-1', { status: 'completed' }),
      proposalNode('prop-2', { status: 'completed' }),
      { ...reviewNode('review-1'), status: 'completed' },
      { ...reviewNode('review-2'), status: 'completed' },
      outcomeNode('cand-1', 'closed_as_false_positive'),
      outcomeNode('cand-2', 'dismissed'),
    ],
    edges: [
      edge('rule', 'raised', 'alerts'),
      edge('alerts', 'triaged_in', 'batch'),
      edge('batch', 'classified_as', 'class:false_positive'),
      edge('class:false_positive', 'evaluated', 'decision:cand-1'),
      edge('class:false_positive', 'evaluated', 'decision:cand-2'),
      edge('decision:cand-1', 'recorded_in', 'investigation:inv-1'),
      edge('decision:cand-2', 'recorded_in', 'investigation:inv-1'),
      edge('investigation:inv-1', 'opened', 'proposal:prop-1'),
      edge('investigation:inv-1', 'opened', 'proposal:prop-2'),
      edge('proposal:prop-1', 'reviewed_by', 'review:review-1'),
      edge('proposal:prop-2', 'reviewed_by', 'review:review-2'),
      edge('review:review-1', 'resulted_in', 'outcome:cand-1'),
      edge('review:review-2', 'resulted_in', 'outcome:cand-2'),
    ],
  });
};

/**
 * An alert trail with a creator run, in the order the server emits it: every connector right after
 * its target, and the creator run (a source with no incoming link) right before the proposal it
 * created. Its main flow is the one of {@link forkedTrail}'s candidate group.
 */
export const creationTrail = (focusAlertId?: string): Trail => {
  const candidates = [
    alertRef('a1', 'false_positive', { isFocus: focusAlertId === 'a1', confidence: 0.9 }),
  ];
  const nodes: TrailNode[] = [];
  const edges: TrailEdge[] = [];
  const add = (node: TrailNode) => nodes.push(node);
  const link = (source: string, kind: TrailLinkKind, target: string) => {
    const connector = connect(source, kind, target);
    add(connector.node);
    edges.push(...connector.edges);
  };

  add(ruleNode());
  add(alertsNode());
  link('rule', 'raised', 'alerts');
  add(batchNode());
  link('alerts', 'triaged_in', 'batch');
  add(classificationNode(candidates));
  link('batch', 'classified_as', 'class:false_positive');
  add(decisionNode('fp-candidate', candidates, { mode: 'mint', proposalId: 'prop-1' }));
  link('class:false_positive', 'evaluated', 'decision:fp-candidate');
  add(investigationNode('inv-1', { alertCount: 1 }));
  link('decision:fp-candidate', 'recorded_in', 'investigation:inv-1');
  add(creationNode('creation-exec-1'));
  add(proposalNode('prop-1'));
  link('investigation:inv-1', 'opened', 'proposal:prop-1');
  link('creation:creation-exec-1', 'created', 'proposal:prop-1');
  add({ ...reviewNode('review-exec-1'), status: 'completed' });
  link('proposal:prop-1', 'reviewed_by', 'review:review-exec-1');

  return { batchExecutionId: 'batch-exec-1', focusAlertId, nodes, edges };
};

/** The ids of the real captured two-alert group trail that the pin tests use. */
export const PIN_ALERT_A = '491dc2a52ab847b1e731f8d9bda9ce1cd609b1e6b859a7d1588978a923fdf4bc';
export const PIN_ALERT_B = 'f95802e80768e51993e4dfb7a4a26e611f1d5c1d06a606cc9a1cee0ef0a1c6df';
export const PIN_CLASSIFICATION_ID = 'class:false_positive';
export const PIN_DECISION_KEY = 'false_positive|proposal_candidate|c62aae86|dfa9c463';
export const PIN_DECISION_ID = `decision:${PIN_DECISION_KEY}`;

/**
 * The trail of a batch whose classification and decision each list two false positives (A at 0.96, B at
 * 0.82 and the focus) on one shared Investigation, proposal, creation run and review, with the evidence
 * note; every connector sits right after its target, as the server emits them.
 */
export const twoAlertGroupTrail = (): Trail => {
  const alerts = [
    alertRef(PIN_ALERT_A, 'false_positive', { confidence: 0.96 }),
    alertRef(PIN_ALERT_B, 'false_positive', { confidence: 0.82, isFocus: true }),
  ];
  const nodes: TrailNode[] = [];
  const edges: TrailEdge[] = [];
  const add = (node: TrailNode) => nodes.push(node);
  const link = (source: string, kind: TrailLinkKind, target: string) => {
    const connector = connect(source, kind, target);
    add(connector.node);
    edges.push(...connector.edges);
  };

  add(ruleNode());
  add(alertsNode());
  link('rule', 'raised', 'alerts');
  add(batchNode());
  link('alerts', 'triaged_in', 'batch');
  add(
    classificationNode(alerts, {
      details: {
        verdict: 'false_positive',
        alertCount: 2,
        alerts,
        confidenceMin: 0.82,
        confidenceMax: 0.96,
      },
    })
  );
  link('batch', 'classified_as', PIN_CLASSIFICATION_ID);
  add(
    decisionNode(PIN_DECISION_KEY, alerts, {
      mode: 'mint',
      confidenceFloor: 0.5,
      confidenceMin: 0.82,
      proposalId: 'prop-1',
    })
  );
  link(PIN_CLASSIFICATION_ID, 'evaluated', PIN_DECISION_ID);
  add(investigationNode('inv-1', { alertCount: 2 }));
  link(PIN_DECISION_ID, 'recorded_in', 'investigation:inv-1');
  add(creationNode('creation-exec-1'));
  add(proposalNode('prop-1'));
  link('investigation:inv-1', 'opened', 'proposal:prop-1');
  link('creation:creation-exec-1', 'created', 'proposal:prop-1');
  add({ ...reviewNode('review-exec-1'), status: 'completed' });
  link('proposal:prop-1', 'reviewed_by', 'review:review-exec-1');

  return withEvidenceNote({
    batchExecutionId: 'batch-exec-1',
    focusAlertId: PIN_ALERT_B,
    nodes,
    edges,
  });
};

/**
 * One classification (`x`, `y`, `z`) that spans two decisions on two Investigations: `d1` holds `x` and
 * `y`, `d2` holds `z`. Every connector sits right after its target.
 */
export const mixedDecisionTrail = (): Trail => {
  const x = alertRef('x', 'false_positive', { confidence: 0.9, isFocus: true });
  const y = alertRef('y', 'false_positive', { confidence: 0.7 });
  const z = alertRef('z', 'false_positive', { confidence: 0.6 });
  const nodes: TrailNode[] = [];
  const edges: TrailEdge[] = [];
  const add = (node: TrailNode) => nodes.push(node);
  const link = (source: string, kind: TrailLinkKind, target: string) => {
    const connector = connect(source, kind, target);
    add(connector.node);
    edges.push(...connector.edges);
  };

  add(batchNode());
  add(
    classificationNode([x, y, z], {
      details: {
        verdict: 'false_positive',
        alertCount: 3,
        alerts: [x, y, z],
        confidenceMin: 0.6,
        confidenceMax: 0.9,
      },
    })
  );
  link('batch', 'classified_as', 'class:false_positive');
  add(decisionNode('d1', [x, y], { confidenceMin: 0.7 }));
  link('class:false_positive', 'evaluated', 'decision:d1');
  add(decisionNode('d2', [z], { confidenceMin: 0.6 }));
  link('class:false_positive', 'evaluated', 'decision:d2');
  add(investigationNode('inv-1', { alertCount: 2 }));
  link('decision:d1', 'recorded_in', 'investigation:inv-1');
  add(investigationNode('inv-2', { alertCount: 1 }));
  link('decision:d2', 'recorded_in', 'investigation:inv-2');

  return { batchExecutionId: 'batch-exec-1', focusAlertId: 'x', nodes, edges };
};
