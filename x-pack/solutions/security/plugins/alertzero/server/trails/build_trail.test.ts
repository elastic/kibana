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
  TrailInvestigationEvent,
  TrailLinkKind,
  TrailNode,
} from '@kbn/alertzero-common';
import type { InvestigationRecord, ProposalSummary, TrailSource } from './build_trail';
import { buildTrail } from './build_trail';
import type { InvestigationDetails } from './readers/investigation_details_reader';
import {
  batchFailed,
  batchRunning,
  belowFloor,
  creationRecord,
  joinedProposal,
  mintedProposal,
  mintedProposalWithCreation,
  okEvidence,
  pendingCreation,
  reTriaged,
  sharedInvestigation,
  truePositive,
  twoCandidateGroups,
  twoProposalsOneCreator,
  unavailableHops,
} from './__fixtures__/trail_fixtures';

type NodeOf<T extends TrailNode['type']> = Extract<TrailNode, { type: T }>;

const nodesOfType = <T extends TrailNode['type']>(trail: Trail, type: T): Array<NodeOf<T>> =>
  trail.nodes.filter((node): node is NodeOf<T> => node.type === type);

const onlyNode = <T extends TrailNode['type']>(trail: Trail, type: T): NodeOf<T> => {
  const nodes = nodesOfType(trail, type);
  expect(nodes).toHaveLength(1);
  return nodes[0];
};

const nodeTypes = (trail: Trail) => trail.nodes.map(({ type }) => type);
/** The node types in order, connectors left out: the nodes a reader sees as steps of the trail. */
const stepTypes = (trail: Trail) => nodeTypes(trail).filter((type) => type !== 'connector');
const incoming = (trail: Trail, nodeId: string): TrailEdge[] =>
  trail.edges.filter(({ target }) => target === nodeId);
const outgoing = (trail: Trail, nodeId: string): TrailEdge[] =>
  trail.edges.filter(({ source }) => source === nodeId);

interface TrailLink {
  source: string;
  kind: TrailLinkKind;
  target: string;
  state: TrailEdge['state'];
}

/** Folds each connector and its two edges back into the link `source -kind-> target`. */
const linksOf = (trail: Trail): TrailLink[] =>
  trail.nodes.flatMap((node) => {
    if (node.type !== 'connector') return [];
    const [inEdge] = incoming(trail, node.id);
    const [outEdge] = outgoing(trail, node.id);
    return [
      {
        source: inEdge.source,
        kind: node.details.linkKind,
        target: outEdge.target,
        state: inEdge.state,
      },
    ];
  });
/** The `context` edges: notes joined to their anchor directly, with no connector node. */
const contextEdges = (trail: Trail): TrailEdge[] =>
  trail.edges.filter(({ kind }) => kind === 'context');
const linkKinds = (trail: Trail) => linksOf(trail).map(({ kind }) => kind);

describe('buildTrail', () => {
  it('minted proposal: rule → alerts → batch → evidence → classification → decision → investigation → proposal → review, no outcome while awaiting', () => {
    const trail = buildTrail(mintedProposal);

    expect(trail.batchExecutionId).toBe('batch-1');
    expect(stepTypes(trail)).toEqual([
      'detection_rule',
      'alerts',
      'triage_batch',
      'evidence',
      'classification',
      'triage_decision',
      'investigation',
      'proposal',
      'review',
    ]);
    // Each connector follows the node its link ends at.
    expect(nodeTypes(trail)).toEqual([
      'detection_rule',
      'alerts',
      'connector',
      'triage_batch',
      'connector',
      'evidence',
      'classification',
      'connector',
      'triage_decision',
      'connector',
      'investigation',
      'connector',
      'proposal',
      'connector',
      'review',
      'connector',
    ]);
    expect(linkKinds(trail)).toEqual([
      'raised',
      'triaged_in',
      'classified_as',
      'evaluated',
      'recorded_in',
      'opened',
      'reviewed_by',
    ]);
    expect(onlyNode(trail, 'alerts').details).toMatchObject({
      alertCount: 2,
      ruleName: 'Suspicious PowerShell Download',
      ruleId: 'rule-1',
      severities: { high: 1, medium: 1 },
    });
    expect(onlyNode(trail, 'triage_batch')).toMatchObject({
      id: 'batch',
      status: 'completed',
      timestamp: '2026-11-20T10:00:00.000Z',
      details: { executionId: 'batch-1', confidenceFloor: 0.85, durationMs: 42_000 },
    });
    expect(onlyNode(trail, 'classification').details).toMatchObject({
      verdict: 'false_positive',
      alertCount: 2,
      confidenceMin: 0.9,
      confidenceMax: 0.95,
    });
    expect(onlyNode(trail, 'triage_decision').details).toMatchObject({
      outcome: 'proposal_candidate',
      mode: 'mint',
      confidenceFloor: 0.85,
    });
    expect(onlyNode(trail, 'investigation')).toMatchObject({
      id: 'investigation:conv-1',
      status: 'completed',
      details: { conversationId: 'conv-1', alertCount: 2 },
    });
    expect(onlyNode(trail, 'proposal')).toMatchObject({
      id: 'proposal:p1',
      status: 'in_progress',
      details: { proposalId: 'p1', proposalStatus: 'pending', revision: 1 },
    });
    expect(onlyNode(trail, 'proposal').details.openedByEarlierBatch).toBeUndefined();
    expect(onlyNode(trail, 'review')).toMatchObject({
      id: 'review:review-1',
      status: 'in_progress',
      details: { executionId: 'review-1', executionStatus: 'waiting_for_input' },
    });
    // The outcome is not final yet, so it is not drawn and nothing links to it.
    expect(nodesOfType(trail, 'outcome')).toHaveLength(0);
    expect(linkKinds(trail)).not.toContain('resulted_in');
  });

  it('names edges <source>--<kind>--<target> and connectors connector:<kind>:<source>:<target>', () => {
    const { edges, nodes } = buildTrail(mintedProposal);
    expect(edges.slice(0, 2)).toEqual([
      {
        id: 'rule--raised--connector:raised:rule:alerts',
        source: 'rule',
        target: 'connector:raised:rule:alerts',
        kind: 'raised',
        state: 'completed',
      },
      {
        id: 'connector:raised:rule:alerts--raised--alerts',
        source: 'connector:raised:rule:alerts',
        target: 'alerts',
        kind: 'raised',
        state: 'completed',
      },
    ]);
    expect(edges.slice(2, 4)).toEqual([
      {
        id: 'alerts--triaged_in--connector:triaged_in:alerts:batch',
        source: 'alerts',
        target: 'connector:triaged_in:alerts:batch',
        kind: 'triaged_in',
        state: 'completed',
      },
      {
        id: 'connector:triaged_in:alerts:batch--triaged_in--batch',
        source: 'connector:triaged_in:alerts:batch',
        target: 'batch',
        kind: 'triaged_in',
        state: 'completed',
      },
    ]);
    expect(nodes[2]).toEqual({
      id: 'connector:raised:rule:alerts',
      type: 'connector',
      status: 'completed',
      title: 'Connector',
      details: {
        connectorKind: 'detection',
        linkKind: 'raised',
        sourceId: 'rule',
        targetId: 'alerts',
      },
    });
    expect(nodes[4]).toEqual({
      id: 'connector:triaged_in:alerts:batch',
      type: 'connector',
      status: 'completed',
      title: 'Connector',
      details: {
        connectorKind: 'execution',
        linkKind: 'triaged_in',
        sourceId: 'alerts',
        targetId: 'batch',
      },
    });
    expect(
      edges.map(({ id, source, kind, target }) => id === `${source}--${kind}--${target}`)
    ).toEqual(edges.map(() => true));
  });

  it('joined proposal: proposal node is flagged openedByEarlierBatch and the decision says join', () => {
    const trail = buildTrail(joinedProposal);

    expect(onlyNode(trail, 'triage_decision').details.mode).toBe('join');
    expect(onlyNode(trail, 'proposal').details).toMatchObject({
      proposalId: 'p-owner',
      openedByEarlierBatch: true,
      otherAlertCount: 2,
    });
    expect(stepTypes(trail)).toEqual([
      'detection_rule',
      'alerts',
      'triage_batch',
      'evidence',
      'classification',
      'triage_decision',
      'investigation',
      'proposal',
      'review',
    ]);
  });

  it('an Investigation that lists no execution is no evidence of a join: the proposal counts as own', () => {
    const trail = buildTrail({
      ...joinedProposal,
      investigations: new Map([
        ['conv-owner', { status: 'ok', title: 'Owner', workflowExecutionIds: [] }],
      ]),
    });

    expect(onlyNode(trail, 'triage_decision').details.mode).toBe('mint');
    expect(onlyNode(trail, 'proposal').details.openedByEarlierBatch).toBeUndefined();
  });

  it('below floor: decision node carries confidenceFloor 0.85 and confidenceMin 0.57, no proposal node, outcome no_action, investigation → outcome edge', () => {
    const trail = buildTrail(belowFloor);

    expect(stepTypes(trail)).toEqual([
      'detection_rule',
      'alerts',
      'triage_batch',
      'evidence',
      'classification',
      'triage_decision',
      'investigation',
      'outcome',
    ]);
    expect(onlyNode(trail, 'classification').details.verdict).toBe('false_positive');
    expect(onlyNode(trail, 'triage_decision').details).toMatchObject({
      outcome: 'below_floor',
      confidenceFloor: 0.85,
      confidenceMin: 0.57,
    });
    const outcome = onlyNode(trail, 'outcome');
    expect(outcome).toMatchObject({ status: 'completed', details: { outcome: 'no_action' } });
    expect(linksOf(trail).filter(({ target }) => target === outcome.id)).toEqual([
      expect.objectContaining({ source: 'investigation:conv-home', kind: 'resulted_in' }),
    ]);
  });

  it('true positive ends at no_action', () => {
    const trail = buildTrail(truePositive);

    expect(onlyNode(trail, 'classification').details.verdict).toBe('true_positive');
    expect(onlyNode(trail, 'triage_decision').details.outcome).toBe('not_a_false_positive');
    expect(nodesOfType(trail, 'proposal')).toHaveLength(0);
    expect(onlyNode(trail, 'outcome').details.outcome).toBe('no_action');
  });

  it('pending creation: proposal node status is pending_creation, not unavailable', () => {
    const trail = buildTrail(pendingCreation);

    const proposalNode = onlyNode(trail, 'proposal');
    expect(proposalNode.status).toBe('pending_creation');
    expect(proposalNode.unavailableReason).toBeUndefined();
    expect(proposalNode.details.proposalId).toBe('p1');
    expect(nodesOfType(trail, 'review')).toHaveLength(0);
    expect(linksOf(trail).find(({ target }) => target === proposalNode.id)?.kind).toBe('opened');
  });

  it('a pending_creation proposal group has no outcome node', () => {
    const trail = buildTrail(pendingCreation);

    expect(nodesOfType(trail, 'outcome')).toHaveLength(0);
    expect(linkKinds(trail)).not.toContain('resulted_in');
    // The trail ends at the proposal that is yet to be created.
    expect(stepTypes(trail).pop()).toBe('proposal');
  });

  it('batch failed: batch node failed, no classification node', () => {
    const trail = buildTrail(batchFailed);

    expect(stepTypes(trail)).toEqual(['detection_rule', 'alerts', 'triage_batch']);
    expect(nodeTypes(trail)).toEqual([
      'detection_rule',
      'alerts',
      'connector',
      'triage_batch',
      'connector',
    ]);
    expect(onlyNode(trail, 'triage_batch').status).toBe('failed');
    expect(linkKinds(trail)).toEqual(['raised', 'triaged_in']);
  });

  it('batch running: batch node in_progress and no classification nodes', () => {
    const trail = buildTrail(batchRunning);

    expect(stepTypes(trail)).toEqual(['detection_rule', 'alerts', 'triage_batch']);
    expect(onlyNode(trail, 'triage_batch').status).toBe('in_progress');
    // The link into the running batch is solid: the node shows the progress.
    expect(linksOf(trail)).toEqual([
      { source: 'rule', kind: 'raised', target: 'alerts', state: 'completed' },
      { source: 'alerts', kind: 'triaged_in', target: 'batch', state: 'completed' },
    ]);
  });

  it('unavailable hops keep the rest of the trail and carry unavailableReason', () => {
    const trail = buildTrail(unavailableHops);

    expect(stepTypes(trail)).toEqual([
      'detection_rule',
      'alerts',
      'triage_batch',
      'evidence',
      'classification',
      'triage_decision',
      'investigation',
      'proposal',
      'review',
    ]);
    expect(onlyNode(trail, 'investigation')).toMatchObject({
      status: 'unavailable',
      unavailableReason: 'investigation_unreadable',
    });
    expect(onlyNode(trail, 'review')).toMatchObject({
      status: 'unavailable',
      unavailableReason: 'review_not_found',
    });
    expect(onlyNode(trail, 'proposal').status).toBe('in_progress');
    // The proposal still awaits a decision: no outcome node.
    expect(nodesOfType(trail, 'outcome')).toHaveLength(0);
    // An unavailable Investigation is never evidence of a join.
    expect(onlyNode(trail, 'triage_decision').details.mode).toBe('mint');
  });

  it('a proposal that could not be read ends the trail at an unavailable proposal node', () => {
    const trail = buildTrail({
      ...mintedProposal,
      proposals: new Map([['p1', { status: 'unavailable', reason: 'proposals_unreadable' }]]),
    });

    expect(onlyNode(trail, 'proposal')).toMatchObject({
      status: 'unavailable',
      unavailableReason: 'proposals_unreadable',
    });
    expect(nodesOfType(trail, 'review')).toHaveLength(0);
    expect(nodesOfType(trail, 'outcome')).toHaveLength(0);
  });

  it('a proposal with an unrecognised status is unavailable, not mapped to a guessed outcome', () => {
    const [[, entry]] = [...mintedProposal.proposals];
    if (entry.status !== 'ok') throw new Error('fixture proposal must be ok');
    const trail = buildTrail({
      ...mintedProposal,
      proposals: new Map([
        ['p1', { status: 'ok', proposal: { ...entry.proposal, status: 'archived' } }],
      ]),
    });

    expect(onlyNode(trail, 'proposal').status).toBe('unavailable');
    expect(nodesOfType(trail, 'outcome')).toHaveLength(0);
  });

  describe('unavailableReason codes', () => {
    const [[, okProposal]] = [...mintedProposal.proposals];
    if (okProposal.status !== 'ok') throw new Error('fixture proposal must be ok');
    const [verdictAlert] = mintedProposal.alerts;

    it('the batch with an unrecognised execution status carries the code and the status as detail', () => {
      const trail = buildTrail({
        ...mintedProposal,
        batch: { ...mintedProposal.batch, status: 'weird' },
      });

      expect(onlyNode(trail, 'triage_batch')).toMatchObject({
        status: 'unavailable',
        unavailableReason: TRAIL_NODE_UNAVAILABLE_REASONS.unrecognizedExecutionStatus,
        unavailableDetail: 'weird',
      });
      expect(TRAIL_NODE_UNAVAILABLE_REASONS.unrecognizedExecutionStatus).toBe(
        'unrecognized_execution_status'
      );
    });

    it('cuts the detail to the maximum length', () => {
      const status = 'x'.repeat(TRAIL_NODE_UNAVAILABLE_DETAIL_MAX_LENGTH + 40);
      const trail = buildTrail({ ...mintedProposal, batch: { ...mintedProposal.batch, status } });

      expect(onlyNode(trail, 'triage_batch').unavailableDetail).toBe(
        'x'.repeat(TRAIL_NODE_UNAVAILABLE_DETAIL_MAX_LENGTH)
      );
    });

    it('puts the workflow of the review run on the review node, and leaves it out without one', () => {
      const withWorkflow = buildTrail({
        ...mintedProposal,
        reviews: new Map([
          [
            'review-1',
            {
              status: 'ok',
              executionStatus: 'waiting_for_input',
              workflowId: 'system-create-proposal',
            },
          ],
        ]),
      });
      expect(onlyNode(withWorkflow, 'review').details).toEqual({
        executionId: 'review-1',
        executionStatus: 'waiting_for_input',
        workflowId: 'system-create-proposal',
      });

      expect(onlyNode(buildTrail(mintedProposal), 'review').details.workflowId).toBeUndefined();
    });

    it('a review that was not loaded is review_not_loaded', () => {
      const trail = buildTrail({ ...mintedProposal, reviews: new Map() });

      expect(onlyNode(trail, 'review')).toMatchObject({
        status: 'unavailable',
        unavailableReason: 'review_not_loaded',
      });
      expect(onlyNode(trail, 'review').unavailableDetail).toBeUndefined();
    });

    it('a review with an unrecognised execution status carries the status as detail', () => {
      const trail = buildTrail({
        ...mintedProposal,
        reviews: new Map([['review-1', { status: 'ok', executionStatus: 'weird' }]]),
      });

      expect(onlyNode(trail, 'review')).toMatchObject({
        status: 'unavailable',
        unavailableReason: 'unrecognized_execution_status',
        unavailableDetail: 'weird',
      });
    });

    it.each(['review_not_found', 'review_unreadable'] as const)(
      'a review record that is unavailable passes its code (%s) through',
      (reason) => {
        const trail = buildTrail({
          ...mintedProposal,
          reviews: new Map([['review-1', { status: 'unavailable', reason }]]),
        });

        expect(onlyNode(trail, 'review').unavailableReason).toBe(reason);
      }
    );

    it('alerts with no Investigation tag give no_investigation_recorded', () => {
      const trail = buildTrail({
        ...mintedProposal,
        alerts: [{ ...verdictAlert, tags: ['az:false_positive', 'az:proposal:p1'] }],
      });

      expect(onlyNode(trail, 'investigation')).toMatchObject({
        status: 'unavailable',
        unavailableReason: 'no_investigation_recorded',
      });
    });

    it('an Investigation that was not loaded is investigation_not_loaded', () => {
      const trail = buildTrail({ ...mintedProposal, investigations: new Map() });

      expect(onlyNode(trail, 'investigation')).toMatchObject({
        status: 'unavailable',
        unavailableReason: 'investigation_not_loaded',
      });
    });

    it.each(['investigation_not_found', 'investigation_unreadable'] as const)(
      'an Investigation record that is unavailable passes its code (%s) through',
      (reason) => {
        const trail = buildTrail({
          ...mintedProposal,
          investigations: new Map([['conv-1', { status: 'unavailable', reason }]]),
        });

        expect(onlyNode(trail, 'investigation').unavailableReason).toBe(reason);
      }
    );

    it('a candidate group with no proposal tag gives no_proposal_recorded', () => {
      const trail = buildTrail({
        ...mintedProposal,
        alerts: [
          { ...verdictAlert, tags: ['az:false_positive', 'az:triage_investigation:conv-1'] },
        ],
      });

      expect(onlyNode(trail, 'proposal')).toMatchObject({
        status: 'unavailable',
        unavailableReason: 'no_proposal_recorded',
      });
      // The trail view finds this placeholder by its id: `proposal:none:` plus the decision's groupId.
      const decision = onlyNode(trail, 'triage_decision');
      expect(onlyNode(trail, 'proposal').id).toBe(`proposal:none:${decision.details.groupId}`);
    });

    it.each(['proposals_truncated', 'proposals_unreadable'] as const)(
      'a proposal record that is unavailable passes its code (%s) through',
      (reason) => {
        const trail = buildTrail({
          ...mintedProposal,
          proposals: new Map([['p1', { status: 'unavailable', reason }]]),
        });

        expect(onlyNode(trail, 'proposal').unavailableReason).toBe(reason);
      }
    );

    it('a proposal with an unrecognised status carries the status as detail', () => {
      const trail = buildTrail({
        ...mintedProposal,
        proposals: new Map([
          ['p1', { status: 'ok', proposal: { ...okProposal.proposal, status: 'archived' } }],
        ]),
      });

      expect(onlyNode(trail, 'proposal')).toMatchObject({
        status: 'unavailable',
        unavailableReason: 'unrecognized_proposal_status',
        unavailableDetail: 'archived',
      });
    });

    it('every code the builder emits is one of TRAIL_NODE_UNAVAILABLE_REASONS', () => {
      const codes = new Set<string>(Object.values(TRAIL_NODE_UNAVAILABLE_REASONS));
      const unreadableCreation: TrailSource = {
        ...mintedProposal,
        creations: new Map([
          [
            'p1',
            { status: 'unavailable', executionId: 'creation-1', reason: 'creation_not_found' },
          ],
        ]),
      };
      const unreadableEvidence: TrailSource = {
        ...mintedProposal,
        evidence: { status: 'unavailable', reason: 'evidence_unreadable' },
      };
      for (const source of [
        unavailableHops,
        batchRunning,
        mintedProposal,
        pendingCreation,
        unreadableCreation,
        unreadableEvidence,
        { ...mintedProposal, evidence: undefined },
      ]) {
        for (const { unavailableReason } of buildTrail(source).nodes) {
          if (unavailableReason !== undefined) expect(codes.has(unavailableReason)).toBe(true);
        }
      }
    });
  });

  it('re-triage: alerts node details.earlierAttempts is 1', () => {
    const trail = buildTrail(reTriaged);

    expect(onlyNode(trail, 'alerts').details.earlierAttempts).toBe(1);
    // The latest chain is drawn, never the earlier one.
    expect(onlyNode(trail, 'proposal').id).toBe('proposal:p-new');
    expect(onlyNode(trail, 'investigation').id).toBe('investigation:conv-new');
  });

  it('earlierAttempts the caller scanned for are shown even when the tags show none', () => {
    const trail = buildTrail({ ...mintedProposal, earlierAttempts: 2 });

    expect(onlyNode(trail, 'alerts').details.earlierAttempts).toBe(2);
  });

  it('earlierAttempts is the larger of the scanned count and the tag count', () => {
    const trail = buildTrail({ ...reTriaged, earlierAttempts: 0 });

    expect(onlyNode(trail, 'alerts').details.earlierAttempts).toBe(1);
  });

  it('earlierAttempts is left out when the alert was triaged once', () => {
    expect(onlyNode(buildTrail(mintedProposal), 'alerts').details.earlierAttempts).toBeUndefined();
  });

  it('earlierAttempts without a focus alert is the maximum over the groups', () => {
    const trail = buildTrail({ ...reTriaged, focusAlertId: undefined });
    expect(onlyNode(trail, 'alerts').details.earlierAttempts).toBe(1);
  });

  it('focus alert: its alert ref has isFocus true and no other does', () => {
    const refsOf = (trail: Trail): TrailAlertRef[] =>
      trail.nodes.flatMap((node) =>
        node.type === 'classification' || node.type === 'triage_decision' ? node.details.alerts : []
      );

    const withFocus = buildTrail({ ...sharedInvestigation, focusAlertId: 'a1' });
    const refs = refsOf(withFocus);
    expect(withFocus.focusAlertId).toBe('a1');
    expect(refs.filter(({ isFocus }) => isFocus).map(({ id }) => id)).toEqual(['a1', 'a1']);
    expect(refs.filter(({ id }) => id === 't1').some(({ isFocus }) => isFocus)).toBe(false);

    const withoutFocus = buildTrail({ ...sharedInvestigation, focusAlertId: undefined });
    expect(withoutFocus.focusAlertId).toBeUndefined();
    expect(refsOf(withoutFocus).some(({ isFocus }) => isFocus)).toBe(false);
  });

  it('every node has at most one incoming edge on the path of the focus alert', () => {
    for (const source of [mintedProposal, joinedProposal, belowFloor, truePositive, reTriaged]) {
      const trail = buildTrail(source);
      // Walk up from the last step of the trail (the outcome, or the review while it is awaited).
      const steps = trail.nodes.filter(({ type }) => type !== 'connector');
      let current: TrailNode | undefined = steps[steps.length - 1];
      const visited: string[] = [];
      while (current) {
        visited.push(current.type);
        const edges = incoming(trail, current.id);
        expect(edges.length).toBeLessThanOrEqual(1);
        const [edge] = edges;
        current = edge ? trail.nodes.find(({ id }) => id === edge.source) : undefined;
      }
      expect(visited[visited.length - 1]).toBe('detection_rule');
      expect(visited).toContain('alerts');
    }
  });

  it.each<[string, TrailSource]>([
    ['minted', mintedProposal],
    ['joined', joinedProposal],
    ['below floor', belowFloor],
    ['true positive', truePositive],
    ['pending creation', pendingCreation],
    ['batch failed', batchFailed],
    ['batch running', batchRunning],
    ['unavailable hops', unavailableHops],
    ['re-triaged', reTriaged],
    ['shared investigation', sharedInvestigation],
    ['with a creation run', mintedProposalWithCreation],
    ['two proposals, one creator', twoProposalsOneCreator],
    [
      'unavailable evidence',
      { ...mintedProposal, evidence: { status: 'unavailable', reason: 'evidence_not_found' } },
    ],
  ])('node and edge ids are unique and every edge endpoint exists (%s)', (_name, source) => {
    const { nodes, edges } = buildTrail(source);
    const nodeIds = nodes.map(({ id }) => id);
    const edgeIds = edges.map(({ id }) => id);

    expect(new Set(nodeIds).size).toBe(nodeIds.length);
    expect(new Set(edgeIds).size).toBe(edgeIds.length);
    for (const { source: from, target } of edges) {
      expect(nodeIds).toContain(from);
      expect(nodeIds).toContain(target);
    }
  });

  it('shares one investigation node between groups, with one incoming edge per group', () => {
    const trail = buildTrail(sharedInvestigation);

    const investigation = onlyNode(trail, 'investigation');
    expect(investigation.details.alertCount).toBe(2);
    expect(
      linksOf(trail)
        .filter(({ target }) => target === investigation.id)
        .map(({ kind }) => kind)
    ).toEqual(['recorded_in', 'recorded_in']);
    // Only the true positive has a final outcome; the proposal group still awaits a decision.
    expect(nodesOfType(trail, 'outcome').map(({ details }) => details.outcome)).toEqual([
      'no_action',
    ]);
    expect(nodesOfType(trail, 'classification')).toHaveLength(2);
  });

  it("a group's decision and outcome nodes share groupId", () => {
    const trail = buildTrail(sharedInvestigation);
    const decisions = nodesOfType(trail, 'triage_decision');
    const outcomes = nodesOfType(trail, 'outcome');

    expect(decisions).toHaveLength(2);
    // The candidate group awaits a decision, so only the other group has an outcome node.
    expect(outcomes).toHaveLength(1);
    decisions.forEach(({ details }) => expect(details.groupId).toBeTruthy());
    // Distinct groups, distinct ids; the outcome that follows a decision carries its group's id.
    expect(new Set(decisions.map(({ details }) => details.groupId)).size).toBe(2);
    const candidate = decisions.find(({ details }) => details.outcome === 'proposal_candidate');
    const notCandidate = decisions.find(({ details }) => details.outcome !== 'proposal_candidate');
    expect(outcomes[0].details.groupId).toBe(notCandidate?.details.groupId);
    expect(outcomes[0].details.groupId).not.toBe(candidate?.details.groupId);
  });

  it('a candidate decision carries the proposalId of its group', () => {
    const decision = onlyNode(buildTrail(mintedProposal), 'triage_decision');

    expect(decision.details.proposalId).toBe('p1');
  });

  it('a decision of a group with no proposal leaves proposalId out', () => {
    const decision = onlyNode(buildTrail(belowFloor), 'triage_decision');

    expect(decision.details.proposalId).toBeUndefined();
  });

  it('a revised proposal keeps the tag id as rootProposalId while proposalId is the latest revision id', () => {
    const record = mintedProposal.proposals.get('p1');
    if (record?.status !== 'ok') throw new Error('The minted proposal fixture must be readable');
    const trail = buildTrail({
      ...mintedProposal,
      proposals: new Map([
        [
          'p1',
          {
            status: 'ok',
            proposal: { ...record.proposal, id: 'p1-r2', rootProposalId: 'p1', revision: 2 },
          },
        ],
      ]),
    });

    expect(onlyNode(trail, 'proposal').details).toMatchObject({
      proposalId: 'p1-r2',
      rootProposalId: 'p1',
      revision: 2,
    });
    expect(onlyNode(trail, 'triage_decision').details.proposalId).toBe('p1');
  });

  it('every proposal node carries the rootProposalId from the tag, found or not', () => {
    expect(onlyNode(buildTrail(mintedProposal), 'proposal').details.rootProposalId).toBe('p1');
    expect(onlyNode(buildTrail(pendingCreation), 'proposal').details.rootProposalId).toBe('p1');
    expect(onlyNode(buildTrail(unavailableHops), 'proposal').details.rootProposalId).toBe('p1');
  });

  it('two candidate groups on one Investigation get distinct groupIds and proposalIds', () => {
    const trail = buildTrail(twoCandidateGroups);
    const decisions = nodesOfType(trail, 'triage_decision');
    const outcomes = nodesOfType(trail, 'outcome');

    expect(nodesOfType(trail, 'investigation')).toHaveLength(1);
    expect(decisions).toHaveLength(2);
    expect(decisions.map(({ details }) => details.proposalId).sort()).toEqual(['p1', 'p2']);
    expect(new Set(decisions.map(({ details }) => details.groupId)).size).toBe(2);
    // Both proposals await a decision, so neither group has an outcome node yet.
    expect(outcomes).toHaveLength(0);
    expect(
      nodesOfType(trail, 'proposal')
        .map(({ details }) => details.proposalId)
        .sort()
    ).toEqual(['p1', 'p2']);
  });

  it('draws a triage_failed outcome from the batch for a failed alert of a completed batch', () => {
    const trail = buildTrail({
      ...belowFloor,
      alerts: [{ id: 'x1', tags: ['az:triage_failed'] }],
      investigations: new Map(),
      focusAlertId: undefined,
    });

    expect(stepTypes(trail)).toEqual([
      'detection_rule',
      'alerts',
      'triage_batch',
      'evidence',
      'outcome',
    ]);
    expect(onlyNode(trail, 'outcome')).toMatchObject({
      status: 'failed',
      details: { outcome: 'triage_failed', alertCount: 1 },
    });
    expect(linkKinds(trail)).toEqual(['raised', 'triaged_in', 'resulted_in']);
    // The alert has no verdict, so it was never classified: its outcome still comes from the batch.
    expect(linksOf(trail).find(({ kind }) => kind === 'resulted_in')?.source).toBe('batch');
  });

  it('reads the verdict per alert: step output first, else the verdict tag', () => {
    const trail = buildTrail({
      ...truePositive,
      alerts: [
        ...truePositive.alerts,
        { id: 't2', tags: ['az:true_positive', 'az:triage_investigation:conv-tp'] },
      ],
      focusAlertId: undefined,
    });

    const classification = onlyNode(trail, 'classification');
    expect(classification.details.verdict).toBe('true_positive');
    expect(classification.details.alerts.map(({ id }) => id)).toEqual(['t1', 't2']);
    expect(nodesOfType(trail, 'outcome').map(({ details }) => details.outcome)).toEqual([
      'no_action',
    ]);
  });

  it('an alert tagged az:triage_failed with no step output still ends as triage_failed', () => {
    const trail = buildTrail({
      ...truePositive,
      alerts: [...truePositive.alerts, { id: 'x1', tags: ['az:triage_failed'] }],
      focusAlertId: undefined,
    });

    expect(onlyNode(trail, 'classification').details.alerts.map(({ id }) => id)).toEqual(['t1']);
    expect(
      nodesOfType(trail, 'outcome')
        .map(({ details }) => details.outcome)
        .sort()
    ).toEqual(['no_action', 'triage_failed']);
  });

  it('leaves the floor and confidence out when they are not known', () => {
    const trail = buildTrail({
      ...belowFloor,
      batch: { ...belowFloor.batch, confidenceFloor: undefined },
      alerts: [
        { id: 'b1', tags: ['az:inconclusive', 'az:model_fp', 'az:triage_investigation:conv-home'] },
      ],
    });

    const { details } = onlyNode(trail, 'triage_decision');
    expect(details.outcome).toBe('below_floor');
    expect(details.confidenceFloor).toBeUndefined();
    expect(details.confidenceMin).toBeUndefined();
    expect(onlyNode(trail, 'triage_batch').details.confidenceFloor).toBeUndefined();
    expect(onlyNode(trail, 'classification').details.confidenceMin).toBeUndefined();
  });

  it('does not mutate its input', () => {
    const before = JSON.stringify(mintedProposal, (_key, value) =>
      value instanceof Map ? [...value] : value
    );
    buildTrail(mintedProposal);
    const after = JSON.stringify(mintedProposal, (_key, value) =>
      value instanceof Map ? [...value] : value
    );
    expect(after).toBe(before);
  });

  describe('detection rule node', () => {
    it('emits a detection rule node and a raised link into the alerts node when the rule is known', () => {
      const trail = buildTrail(mintedProposal);

      expect(trail.nodes[0]).toEqual({
        id: 'rule',
        type: 'detection_rule',
        status: 'completed',
        title: 'Detection rule',
        details: {
          ruleId: 'rule-1',
          ruleName: 'Suspicious PowerShell Download',
          alertCount: 2,
        },
      });
      // Each connector follows the node its link ends at: rule, alerts, then the raised connector.
      expect(trail.nodes.slice(0, 3).map(({ id }) => id)).toEqual([
        'rule',
        'alerts',
        'connector:raised:rule:alerts',
      ]);
      expect(linksOf(trail)[0]).toEqual({
        source: 'rule',
        kind: 'raised',
        target: 'alerts',
        state: 'completed',
      });
      expect(nodesOfType(trail, 'connector')[0]).toMatchObject({
        id: 'connector:raised:rule:alerts',
        status: 'completed',
        details: { connectorKind: 'detection', linkKind: 'raised' },
      });
      // The rule node shows the same count as the alerts node.
      expect(onlyNode(trail, 'detection_rule').details.alertCount).toBe(
        onlyNode(trail, 'alerts').details.alertCount
      );
      expect(incoming(trail, 'rule')).toHaveLength(0);
    });

    it('emits the rule node when only the rule id or only the rule name is known', () => {
      const onlyId = buildTrail({
        ...mintedProposal,
        batch: { ...mintedProposal.batch, ruleName: undefined },
      });
      expect(onlyNode(onlyId, 'detection_rule').details).toEqual({
        ruleId: 'rule-1',
        ruleName: undefined,
        alertCount: 2,
      });

      const onlyName = buildTrail({
        ...mintedProposal,
        batch: { ...mintedProposal.batch, ruleId: undefined },
      });
      expect(onlyNode(onlyName, 'detection_rule').details.ruleName).toBe(
        'Suspicious PowerShell Download'
      );
      expect(linkKinds(onlyName)[0]).toBe('raised');
    });

    it('emits no rule node when neither rule id nor name is known', () => {
      const trail = buildTrail({
        ...mintedProposal,
        batch: { ...mintedProposal.batch, ruleId: undefined, ruleName: undefined },
      });

      expect(nodesOfType(trail, 'detection_rule')).toHaveLength(0);
      expect(linkKinds(trail)).not.toContain('raised');
      expect(trail.nodes[0].type).toBe('alerts');
      expect(trail.edges.some(({ kind }) => kind === 'raised')).toBe(false);
    });
  });

  describe('outcome node', () => {
    it('an awaiting-decision group has no outcome node and no resulted_in link; the trail ends at the review', () => {
      const trail = buildTrail(mintedProposal);

      expect(nodesOfType(trail, 'outcome')).toHaveLength(0);
      expect(trail.nodes.some(({ id }) => id.startsWith('outcome:'))).toBe(false);
      expect(linkKinds(trail)).not.toContain('resulted_in');
      expect(trail.edges.some(({ kind }) => kind === 'resulted_in')).toBe(false);
      // The last node is the connector into the review run, which is the last step.
      const last = trail.nodes[trail.nodes.length - 1];
      expect(last).toMatchObject({
        type: 'connector',
        details: { linkKind: 'reviewed_by', targetId: 'review:review-1' },
      });
      expect(stepTypes(trail).pop()).toBe('review');
    });

    it('a final outcome still has its node and link: no_action', () => {
      const trail = buildTrail(belowFloor);
      const outcome = onlyNode(trail, 'outcome');

      expect(outcome).toMatchObject({ status: 'completed', details: { outcome: 'no_action' } });
      expect(linkKinds(trail).pop()).toBe('resulted_in');
    });

    const finalProposalOutcomes: Array<[string, Partial<ProposalSummary>, string, string]> = [
      [
        'closed_as_false_positive',
        { status: 'succeeded' },
        'closed_as_false_positive',
        'completed',
      ],
      ['expired', { status: 'expired' }, 'expired', 'completed'],
      ['dismissed', { status: 'no_action', decision: 'dismissed' }, 'dismissed', 'completed'],
      ['action_failed', { status: 'failed' }, 'action_failed', 'failed'],
    ];

    it.each(finalProposalOutcomes)(
      'a final outcome still has its node and link: %s',
      (_name, proposalOverrides, outcomeName, nodeStatus) => {
        const record = mintedProposal.proposals.get('p1');
        if (record?.status !== 'ok')
          throw new Error('The minted proposal fixture must be readable');
        const trail = buildTrail({
          ...mintedProposal,
          proposals: new Map([
            ['p1', { status: 'ok', proposal: { ...record.proposal, ...proposalOverrides } }],
          ]),
          reviews: new Map([['review-1', { status: 'ok', executionStatus: 'completed' }]]),
        });

        const outcome = onlyNode(trail, 'outcome');
        expect(outcome).toMatchObject({
          status: nodeStatus,
          details: { outcome: outcomeName, alertCount: 2 },
        });
        expect(linksOf(trail).filter(({ target }) => target === outcome.id)).toEqual([
          {
            source: 'review:review-1',
            kind: 'resulted_in',
            target: outcome.id,
            state: 'completed',
          },
        ]);
      }
    );

    it('a triage_failed outcome (an alert without a verdict) still has its node and link', () => {
      const trail = buildTrail({
        ...belowFloor,
        alerts: [{ id: 'x1', tags: ['az:triage_failed'] }],
        investigations: new Map(),
        focusAlertId: undefined,
      });

      expect(onlyNode(trail, 'outcome').details.outcome).toBe('triage_failed');
      expect(linkKinds(trail).pop()).toBe('resulted_in');
    });
  });

  describe('connectors', () => {
    const connectorSources: Array<[string, TrailSource]> = [
      ['minted', mintedProposal],
      ['joined', joinedProposal],
      ['below floor', belowFloor],
      ['true positive', truePositive],
      ['pending creation', pendingCreation],
      ['batch failed', batchFailed],
      ['batch running', batchRunning],
      ['unavailable hops', unavailableHops],
      ['re-triaged', reTriaged],
      ['shared investigation', sharedInvestigation],
      ['two candidate groups', twoCandidateGroups],
      ['with a creation run', mintedProposalWithCreation],
      ['two proposals, one creator', twoProposalsOneCreator],
    ];

    it.each(connectorSources)(
      'every link is a connector between its two nodes (%s)',
      (_n, source) => {
        const trail = buildTrail(source);
        const isConnector = new Map(trail.nodes.map(({ id, type }) => [id, type === 'connector']));

        // An edge of the spine always has a connector at exactly one end: never two nodes, never two
        // connectors. A `context` edge is the one edge that joins two nodes directly.
        for (const { source: from, target } of trail.edges.filter(
          ({ kind }) => kind !== 'context'
        )) {
          expect([isConnector.get(from), isConnector.get(target)].filter(Boolean)).toHaveLength(1);
        }
        for (const node of trail.nodes) {
          if (node.type !== 'connector') continue;
          expect(incoming(trail, node.id)).toHaveLength(1);
          expect(outgoing(trail, node.id)).toHaveLength(1);
          expect(trail.nodes.some(({ id }) => id === node.details.sourceId)).toBe(true);
          expect(trail.nodes.some(({ id }) => id === node.details.targetId)).toBe(true);
          expect(incoming(trail, node.id)[0].source).toBe(node.details.sourceId);
          expect(outgoing(trail, node.id)[0].target).toBe(node.details.targetId);
        }
        expect(trail.edges).toHaveLength(
          2 * nodesOfType(trail, 'connector').length + contextEdges(trail).length
        );
      }
    );

    it('draws the links of the minted proposal with seven connectors, and the evidence note with one more edge', () => {
      const trail = buildTrail(mintedProposal);

      expect(nodesOfType(trail, 'connector')).toHaveLength(7);
      expect(trail.nodes).toHaveLength(16);
      // Two edges per connector, plus the one `context` edge of the evidence note.
      expect(trail.edges).toHaveLength(15);
    });

    it.each<[TrailLinkKind, string]>([
      ['raised', 'detection'],
      ['triaged_in', 'execution'],
      ['reviewed_by', 'execution'],
      ['created', 'execution'],
      ['classified_as', 'verdict'],
      ['evaluated', 'verdict'],
      ['recorded_in', 'record'],
      ['opened', 'record'],
      ['resulted_in', 'outcome'],
    ])('connectorKind follows the link kind mapping (%s -> %s)', (linkKind, connectorKind) => {
      expect(TRAIL_CONNECTOR_KIND_BY_LINK[linkKind]).toBe(connectorKind);
    });

    it('connectorKind of every built connector follows the link kind mapping', () => {
      const connectors = connectorSources.flatMap(([, source]) =>
        nodesOfType(buildTrail(source), 'connector')
      );

      const linkKindsSeen = new Set(connectors.map(({ details }) => details.linkKind));
      // The fixtures between them draw all nine link kinds.
      expect([...linkKindsSeen].sort()).toEqual(Object.keys(TRAIL_CONNECTOR_KIND_BY_LINK).sort());
      for (const { details } of connectors) {
        expect(details.connectorKind).toBe(TRAIL_CONNECTOR_KIND_BY_LINK[details.linkKind]);
      }
    });

    it('a link into a skipped node is a skipped connector', () => {
      const trail = buildTrail({
        ...mintedProposal,
        reviews: new Map([['review-1', { status: 'ok', executionStatus: 'skipped' }]]),
      });

      const review = onlyNode(trail, 'review');
      expect(review.status).toBe('skipped');
      const connector = nodesOfType(trail, 'connector').find(
        ({ details }) => details.targetId === review.id
      );
      expect(connector).toMatchObject({
        status: 'skipped',
        details: { connectorKind: 'execution', linkKind: 'reviewed_by' },
      });
      const edges = [
        ...incoming(trail, connector?.id ?? ''),
        ...outgoing(trail, connector?.id ?? ''),
      ];
      expect(edges).toHaveLength(2);
      edges.forEach(({ state, kind }) => {
        expect(state).toBe('skipped');
        expect(kind).toBe('reviewed_by');
      });
      // Every other link of the trail stays solid.
      expect(linksOf(trail).filter(({ state }) => state === 'skipped')).toHaveLength(1);
    });

    it('a link into an in-progress node is a completed (solid) link', () => {
      const trail = buildTrail(mintedProposal);

      const proposal = onlyNode(trail, 'proposal');
      const review = onlyNode(trail, 'review');
      expect(proposal.status).toBe('in_progress');
      expect(review.status).toBe('in_progress');
      for (const target of [proposal.id, review.id]) {
        const connector = nodesOfType(trail, 'connector').find(
          ({ details }) => details.targetId === target
        );
        expect(connector?.status).toBe('completed');
        expect(linksOf(trail).find((link) => link.target === target)?.state).toBe('completed');
      }
      linksOf(trail).forEach(({ state }) => expect(state).toBe('completed'));
      // The same holds for a proposal that the review has not created yet.
      const pending = buildTrail(pendingCreation);
      expect(onlyNode(pending, 'proposal').status).toBe('pending_creation');
      linksOf(pending).forEach(({ state }) => expect(state).toBe('completed'));
    });

    it('no connector is in_progress and no edge is pending', () => {
      for (const [, source] of connectorSources) {
        const trail = buildTrail(source);
        nodesOfType(trail, 'connector').forEach(({ status }) =>
          expect(status).not.toBe('in_progress')
        );
        trail.edges.forEach(({ state }) => expect(state).not.toBe('pending'));
      }
    });

    it('has nine link kinds mapped onto five connector kinds', () => {
      expect(Object.keys(TRAIL_CONNECTOR_KIND_BY_LINK)).toHaveLength(9);
      expect(new Set(Object.values(TRAIL_CONNECTOR_KIND_BY_LINK)).size).toBe(5);
    });

    it('connector status mirrors the state of its link on every edge', () => {
      const statusByState = { completed: 'completed', pending: 'in_progress', skipped: 'skipped' };
      for (const [, source] of connectorSources) {
        const trail = buildTrail(source);
        for (const connector of nodesOfType(trail, 'connector')) {
          [...incoming(trail, connector.id), ...outgoing(trail, connector.id)].forEach(
            ({ state, kind }) => {
              expect(statusByState[state]).toBe(connector.status);
              expect(kind).toBe(connector.details.linkKind);
            }
          );
        }
      }
    });

    it('connector ids are unique and a shared link yields one connector', () => {
      const trail = buildTrail(twoCandidateGroups);
      const connectors = nodesOfType(trail, 'connector');
      const ids = connectors.map(({ id }) => id);

      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.every((id) => id.startsWith('connector:'))).toBe(true);
      // Two groups share one classification and one Investigation: each shared link once.
      const links = linksOf(trail).map(({ source, kind, target }) => `${source}|${kind}|${target}`);
      expect(new Set(links).size).toBe(links.length);
      expect(connectors.filter(({ details }) => details.linkKind === 'classified_as')).toHaveLength(
        1
      );
      expect(connectors.filter(({ details }) => details.linkKind === 'opened')).toHaveLength(2);
      expect(connectors.filter(({ details }) => details.linkKind === 'recorded_in')).toHaveLength(
        2
      );
    });
  });

  describe('evidence node', () => {
    const [firstAlert] = truePositive.alerts;
    /** A completed batch of `count` true positives, `t0`, `t1`, ... in that order. */
    const manyAlerts = (count: number): TrailSource => ({
      ...truePositive,
      evidence: okEvidence(),
      alerts: Array.from({ length: count }, (_value, index) => ({
        ...firstAlert,
        id: `t${index}`,
      })),
      focusAlertId: undefined,
    });
    const classifiedFrom = (trail: Trail): string[] =>
      linksOf(trail)
        .filter(({ kind }) => kind === 'classified_as')
        .map(({ source }) => source);

    it('is drawn once for a completed batch, completed, as a note tied to the batch', () => {
      const trail = buildTrail(mintedProposal);

      expect(onlyNode(trail, 'evidence')).toEqual({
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
          entities: [{ id: 'host:gke-prod-1', name: 'gke-prod-1', type: 'host' }],
          alerts: [
            {
              alertId: 'a1',
              fields: [{ key: 'event_code', value: '4688' }],
              relatedCount: 3,
              relatedSummary: 'three alerts on the same host',
            },
            {
              alertId: 'a2',
              fields: [
                { key: 'event_code', value: '4624' },
                { key: 'host_name', value: 'web-1' },
              ],
            },
          ],
          alertCount: 2,
        },
      });
      expect(onlyNode(trail, 'evidence').details.truncated).toBeUndefined();
      expect(contextEdges(trail)).toEqual([
        {
          id: 'batch--context--evidence',
          source: 'batch',
          target: 'evidence',
          kind: 'context',
          state: 'completed',
        },
      ]);
    });

    it('draws no connector node for the note: it is not a step of the trail', () => {
      const trail = buildTrail(mintedProposal);

      expect(nodesOfType(trail, 'connector').some(({ id }) => id.includes('evidence'))).toBe(false);
      expect(
        nodesOfType(trail, 'connector').some(
          ({ details }) => details.sourceId === 'evidence' || details.targetId === 'evidence'
        )
      ).toBe(false);
      // The note's only edge is the context edge, and nothing leaves it.
      expect(incoming(trail, 'evidence')).toEqual(contextEdges(trail));
      expect(outgoing(trail, 'evidence')).toEqual([]);
      expect(Object.keys(TRAIL_CONNECTOR_KIND_BY_LINK)).not.toContain('context');
    });

    it('links each classification from the batch, not from the evidence note', () => {
      const trail = buildTrail(sharedInvestigation);

      expect(nodesOfType(trail, 'classification')).toHaveLength(2);
      expect(classifiedFrom(trail)).toEqual(['batch', 'batch']);
      expect(
        linksOf(trail).some(({ source, target }) => source === 'evidence' || target === 'evidence')
      ).toBe(false);
    });

    it('draws the node unavailable with the code of the record, still joined to the batch, and the same links', () => {
      const trail = buildTrail({
        ...mintedProposal,
        evidence: { status: 'unavailable', reason: 'evidence_unreadable' },
      });

      expect(onlyNode(trail, 'evidence')).toEqual({
        id: 'evidence',
        type: 'evidence',
        status: 'unavailable',
        title: 'Evidence',
        unavailableReason: 'evidence_unreadable',
        unavailableDetail: undefined,
        details: { alerts: [], alertCount: 2 },
      });
      expect(linkKinds(trail)).toEqual(linkKinds(buildTrail(mintedProposal)));
      expect(contextEdges(trail)).toEqual(contextEdges(buildTrail(mintedProposal)));
      expect(contextEdges(trail)).toEqual([
        {
          id: 'batch--context--evidence',
          source: 'batch',
          target: 'evidence',
          kind: 'context',
          state: 'completed',
        },
      ]);
      expect(classifiedFrom(trail)).toEqual(['batch']);
      // The rest of the trail is intact.
      expect(stepTypes(trail)).toEqual(stepTypes(buildTrail(mintedProposal)));
    });

    it.each(['evidence_not_recorded', 'evidence_not_found', 'evidence_unreadable'] as const)(
      'passes the code %s through',
      (reason) => {
        const trail = buildTrail({
          ...mintedProposal,
          evidence: { status: 'unavailable', reason },
        });

        expect(onlyNode(trail, 'evidence')).toMatchObject({
          status: 'unavailable',
          unavailableReason: reason,
        });
      }
    );

    it('a completed batch given no evidence record draws the node unavailable as not recorded', () => {
      const trail = buildTrail({ ...mintedProposal, evidence: undefined });

      expect(onlyNode(trail, 'evidence')).toMatchObject({
        status: 'unavailable',
        unavailableReason: 'evidence_not_recorded',
      });
      expect(contextEdges(trail)).toHaveLength(1);
      expect(classifiedFrom(trail)).toEqual(['batch']);
    });

    it.each<[string, TrailSource]>([
      ['running', { ...batchRunning, evidence: okEvidence() }],
      ['failed', { ...batchFailed, evidence: okEvidence() }],
      [
        'skipped',
        {
          ...mintedProposal,
          batch: { ...mintedProposal.batch, status: 'skipped' },
          evidence: okEvidence(),
        },
      ],
      [
        'of an unrecognised status',
        {
          ...mintedProposal,
          batch: { ...mintedProposal.batch, status: 'weird' },
          evidence: okEvidence(),
        },
      ],
    ])(
      'a batch that is %s has no evidence node and no context edge, even given a record',
      (_name, source) => {
        const trail = buildTrail(source);

        expect(nodesOfType(trail, 'evidence')).toHaveLength(0);
        expect(trail.nodes.some(({ id }) => id === 'evidence')).toBe(false);
        expect(contextEdges(trail)).toEqual([]);
        expect(trail.edges.some(({ id }) => id.includes('evidence'))).toBe(false);
        // Nothing is classified in such a batch: no classification hangs off the batch either.
        expect(nodesOfType(trail, 'classification')).toHaveLength(0);
      }
    );

    it('lists the alerts in the order of the batch, with an empty field list for an alert with no document', () => {
      const trail = buildTrail({
        ...mintedProposal,
        alerts: [...mintedProposal.alerts].reverse(),
        alertEvidenceFields: new Map([['a1', [{ key: 'event_code', value: '4688' }]]]),
      });

      const { alerts } = onlyNode(trail, 'evidence').details;
      expect(alerts.map(({ alertId }) => alertId)).toEqual(['a2', 'a1']);
      expect(alerts[0]).toEqual({ alertId: 'a2', fields: [] });
      expect(alerts[1]).toEqual({
        alertId: 'a1',
        fields: [{ key: 'event_code', value: '4688' }],
        relatedCount: 3,
        relatedSummary: 'three alerts on the same host',
      });
    });

    it('keeps a related count that has no summary, and leaves both out for an alert the run did not relate', () => {
      const trail = buildTrail({
        ...mintedProposal,
        evidence: okEvidence({ related: new Map([['a2', { count: 0 }]]) }),
      });

      const [first, second] = onlyNode(trail, 'evidence').details.alerts;
      expect(first).toEqual({ alertId: 'a1', fields: [{ key: 'event_code', value: '4688' }] });
      expect(second).toMatchObject({ alertId: 'a2', relatedCount: 0 });
      expect(second.relatedSummary).toBeUndefined();
    });

    it('ignores a related entry for an alert the batch does not have', () => {
      const trail = buildTrail({
        ...mintedProposal,
        evidence: okEvidence({ related: new Map([['elsewhere', { count: 9 }]]) }),
      });

      expect(onlyNode(trail, 'evidence').details.alerts.map(({ alertId }) => alertId)).toEqual([
        'a1',
        'a2',
      ]);
    });

    it('is not truncated at the cap, and truncated one over it, with the real total either way', () => {
      const { maxAlerts } = TRAIL_EVIDENCE_BOUNDS;
      expect(maxAlerts).toBe(100);

      const atCap = onlyNode(buildTrail(manyAlerts(maxAlerts)), 'evidence').details;
      expect(atCap.alerts).toHaveLength(maxAlerts);
      expect(atCap.alertCount).toBe(maxAlerts);
      expect(atCap.truncated).toBeUndefined();

      const overCap = onlyNode(buildTrail(manyAlerts(maxAlerts + 1)), 'evidence').details;
      expect(overCap.alerts).toHaveLength(maxAlerts);
      expect(overCap.alerts.map(({ alertId }) => alertId)).toEqual(
        Array.from({ length: maxAlerts }, (_value, index) => `t${index}`)
      );
      expect(overCap.alertCount).toBe(maxAlerts + 1);
      expect(overCap.truncated).toBe(true);
    });

    it('alertCount is the real total however many alerts are cut, and matches the alerts node', () => {
      const trail = buildTrail(manyAlerts(250));

      const { details } = onlyNode(trail, 'evidence');
      expect(details.alerts).toHaveLength(TRAIL_EVIDENCE_BOUNDS.maxAlerts);
      expect(details.alertCount).toBe(250);
      expect(details.truncated).toBe(true);
      expect(onlyNode(trail, 'alerts').details.alertCount).toBe(250);
    });

    it('an unavailable node over the cap still reports the real total', () => {
      const trail = buildTrail({
        ...manyAlerts(150),
        evidence: { status: 'unavailable', reason: 'evidence_not_found' },
      });

      expect(onlyNode(trail, 'evidence').details).toEqual({ alerts: [], alertCount: 150 });
    });

    it('a completed batch with no alerts has one evidence node with an empty list', () => {
      const trail = buildTrail({ ...mintedProposal, alerts: [], focusAlertId: undefined });

      expect(onlyNode(trail, 'evidence')).toMatchObject({
        id: 'evidence',
        status: 'completed',
        details: { alerts: [], alertCount: 0 },
      });
      expect(onlyNode(trail, 'evidence').details.truncated).toBeUndefined();
      expect(contextEdges(trail)).toHaveLength(1);
      expect(linkKinds(trail)).toEqual(['raised', 'triaged_in']);
      expect(nodesOfType(trail, 'classification')).toHaveLength(0);
    });

    it('keeps hostile text in a field as it is', () => {
      const hostile = '<img src=x onerror=alert(1)> [x](https://evil.example)';
      const trail = buildTrail({
        ...mintedProposal,
        alertEvidenceFields: new Map([['a1', [{ key: 'process_command_line', value: hostile }]]]),
      });

      expect(onlyNode(trail, 'evidence').details.alerts[0].fields).toEqual([
        { key: 'process_command_line', value: hostile },
      ]);
    });

    it('keeps the payload JSON-clean: a round trip changes nothing, in every evidence state', () => {
      const sources: TrailSource[] = [
        mintedProposal,
        { ...mintedProposal, evidence: undefined },
        { ...mintedProposal, evidence: { status: 'unavailable', reason: 'evidence_not_found' } },
      ];

      for (const source of sources) {
        const trail = buildTrail(source);

        expect(JSON.parse(JSON.stringify(trail))).toEqual(trail);
        expect(contextEdges(trail)).toHaveLength(1);
      }
    });

    it('does not mutate the evidence record or the fields it reads', () => {
      const snapshot = (source: TrailSource) =>
        JSON.stringify(source, (_key, value) => (value instanceof Map ? [...value] : value));
      const before = snapshot(mintedProposal);

      const first = buildTrail(mintedProposal);
      const second = buildTrail(mintedProposal);

      expect(snapshot(mintedProposal)).toBe(before);
      expect(second).toEqual(first);
    });
  });

  describe('proposal creation node', () => {
    const creationNodes = (trail: Trail) => nodesOfType(trail, 'proposal_creation');

    it('draws the run that created the proposal right before it, with a created link into it', () => {
      const trail = buildTrail(mintedProposalWithCreation);

      expect(nodeTypes(trail)).toEqual([
        'detection_rule',
        'alerts',
        'connector',
        'triage_batch',
        'connector',
        'evidence',
        'classification',
        'connector',
        'triage_decision',
        'connector',
        'investigation',
        'connector',
        'proposal_creation',
        'proposal',
        // The connector of each link follows its target: the proposal's two incoming links.
        'connector',
        'connector',
        'review',
        'connector',
      ]);
      const creation = onlyNode(trail, 'proposal_creation');
      const proposal = onlyNode(trail, 'proposal');
      const connectors = nodesOfType(trail, 'connector');
      const createdConnector = connectors.find(({ details }) => details.linkKind === 'created');

      expect(creation.id).toBe('creation:creation-1');
      expect(createdConnector).toMatchObject({
        id: `connector:created:${creation.id}:${proposal.id}`,
        status: 'completed',
        details: {
          connectorKind: 'execution',
          linkKind: 'created',
          sourceId: creation.id,
          targetId: proposal.id,
        },
      });
      expect(trail.edges.filter(({ kind }) => kind === 'created')).toEqual([
        {
          id: `${creation.id}--created--${createdConnector?.id}`,
          source: creation.id,
          target: createdConnector?.id,
          kind: 'created',
          state: 'completed',
        },
        {
          id: `${createdConnector?.id}--created--${proposal.id}`,
          source: createdConnector?.id,
          target: proposal.id,
          kind: 'created',
          state: 'completed',
        },
      ]);
      // The creator has no incoming edge: it is a source that feeds the proposal.
      expect(incoming(trail, creation.id)).toHaveLength(0);
      expect(trail.nodes.indexOf(creation)).toBe(trail.nodes.indexOf(proposal) - 1);
    });

    it('keeps the main flow untouched: the same links and the same review node', () => {
      const without = buildTrail(mintedProposal);
      const withCreation = buildTrail(mintedProposalWithCreation);

      expect(linksOf(withCreation).filter(({ kind }) => kind !== 'created')).toEqual(
        linksOf(without)
      );
      expect(linkKinds(withCreation)).toEqual([
        'raised',
        'triaged_in',
        'classified_as',
        'evaluated',
        'recorded_in',
        'opened',
        'created',
        'reviewed_by',
      ]);
      expect(onlyNode(withCreation, 'review')).toEqual(onlyNode(without, 'review'));
      expect(onlyNode(withCreation, 'proposal')).toEqual(onlyNode(without, 'proposal'));
      // The proposal is fed by two actors: the Investigation and the creator run.
      const proposal = onlyNode(withCreation, 'proposal');
      expect(
        linksOf(withCreation)
          .filter(({ target }) => target === proposal.id)
          .map(({ source }) => source)
      ).toEqual(['investigation:conv-1', 'creation:creation-1']);
      expect(linksOf(withCreation).filter(({ state }) => state !== 'completed')).toEqual([]);
    });

    it('carries the run on the node: status, start, duration, trigger and workflow', () => {
      const trail = buildTrail(mintedProposalWithCreation);

      expect(onlyNode(trail, 'proposal_creation')).toEqual({
        id: 'creation:creation-1',
        type: 'proposal_creation',
        status: 'completed',
        title: 'Proposal creation',
        timestamp: '2026-11-20T10:04:00.000Z',
        details: {
          executionId: 'creation-1',
          workflowId: 'system-create-alertzero-proposal',
          executionStatus: 'completed',
          triggeredBy: 'workflow-step',
          durationMs: 1_500,
        },
      });
    });

    it.each([
      ['waiting_for_child', 'in_progress'],
      ['running', 'in_progress'],
      ['completed', 'completed'],
      ['failed', 'failed'],
      ['timed_out', 'failed'],
      ['skipped', 'skipped'],
    ] as const)('maps the execution status %s through the shared mapper to %s', (status, node) => {
      const trail = buildTrail({
        ...mintedProposal,
        creations: new Map([['p1', creationRecord('creation-1', { executionStatus: status })]]),
      });

      expect(onlyNode(trail, 'proposal_creation')).toMatchObject({ status: node });
      expect(onlyNode(trail, 'proposal_creation').unavailableReason).toBeUndefined();
    });

    it('a status the mapper does not know is unavailable with the status as detail', () => {
      const trail = buildTrail({
        ...mintedProposal,
        creations: new Map([['p1', creationRecord('creation-1', { executionStatus: 'weird' })]]),
      });

      expect(onlyNode(trail, 'proposal_creation')).toMatchObject({
        status: 'unavailable',
        unavailableReason: 'unrecognized_execution_status',
        unavailableDetail: 'weird',
        details: { executionStatus: 'weird' },
      });
    });

    it.each(['creation_not_found', 'creation_unreadable'] as const)(
      'a creator that could not be read is still drawn, unavailable with the code %s',
      (reason) => {
        const trail = buildTrail({
          ...mintedProposal,
          creations: new Map([
            ['p1', { status: 'unavailable', executionId: 'creation-1', reason }],
          ]),
        });

        expect(onlyNode(trail, 'proposal_creation')).toMatchObject({
          id: 'creation:creation-1',
          status: 'unavailable',
          unavailableReason: reason,
          details: {
            executionId: 'creation-1',
            workflowId: 'system-create-alertzero-proposal',
          },
        });
        // The link is still drawn: the node exists, so the rest of the trail is intact.
        expect(linkKinds(trail)).toContain('created');
        expect(onlyNode(trail, 'proposal').status).toBe('in_progress');
      }
    );

    it('draws one creator node with one created connector per proposal it created', () => {
      const trail = buildTrail(twoProposalsOneCreator);

      expect(creationNodes(trail)).toHaveLength(1);
      const [creation] = creationNodes(trail);
      const nodeIds = trail.nodes.map(({ id }) => id);
      expect(new Set(nodeIds).size).toBe(nodeIds.length);
      const created = linksOf(trail).filter(({ kind }) => kind === 'created');
      expect(created.map(({ source, target }) => [source, target])).toEqual([
        [creation.id, 'proposal:p1'],
        [creation.id, 'proposal:p2'],
      ]);
      const links = linksOf(trail).map(({ source, kind, target }) => `${source}|${kind}|${target}`);
      expect(new Set(links).size).toBe(links.length);
    });

    it('draws a creator node for each proposal when the creators differ', () => {
      const trail = buildTrail({
        ...twoCandidateGroups,
        creations: new Map([
          ['p1', creationRecord('creation-1')],
          ['p2', creationRecord('creation-2')],
        ]),
      });

      expect(creationNodes(trail).map(({ id }) => id)).toEqual([
        'creation:creation-1',
        'creation:creation-2',
      ]);
    });

    it('draws nothing without a creation record, as for every trail built before', () => {
      for (const source of [mintedProposal, joinedProposal, belowFloor, pendingCreation]) {
        const trail = buildTrail(source);
        expect(creationNodes(trail)).toHaveLength(0);
        expect(linkKinds(trail)).not.toContain('created');
      }
      expect(buildTrail({ ...mintedProposal, creations: new Map() }).nodes).toEqual(
        buildTrail(mintedProposal).nodes
      );
    });

    it('draws no creator for a proposal that has no node of its own to link to', () => {
      const orphan = { creations: new Map([['p1', creationRecord()]]) };

      // The review has not created the proposal yet, so there is no proposal node to link.
      expect(creationNodes(buildTrail({ ...pendingCreation, ...orphan }))).toHaveLength(0);
      // An unreadable proposal is an unavailable node and gets no creator either.
      const unreadable = buildTrail({
        ...mintedProposal,
        proposals: new Map([['p1', { status: 'unavailable', reason: 'proposals_unreadable' }]]),
        ...orphan,
      });
      expect(creationNodes(unreadable)).toHaveLength(0);
    });

    it('ignores a creator record keyed by a proposal the trail does not draw', () => {
      const trail = buildTrail({
        ...mintedProposal,
        creations: new Map([['other-proposal', creationRecord()]]),
      });

      expect(creationNodes(trail)).toHaveLength(0);
    });
  });
  describe('the Investigation summary, entities and activity', () => {
    const okRecord = (extra: object = {}): InvestigationRecord => ({
      status: 'ok',
      title: 'Closure proposal investigation',
      investigationStatus: 'open',
      workflowExecutionIds: ['batch-1'],
      summary: 'Two alerts from one host, both a known admin tool.',
      updatedAt: '2026-11-30T12:00:00.000Z',
      ...extra,
    });

    const events: TrailInvestigationEvent[] = [
      { id: 'e1', kind: 'message', time: '2026-11-30T11:00:00.000Z', author: 'ana', text: 'note' },
      { id: 'e2', kind: 'attachment', time: '2026-11-30T11:30:00.000Z', attachmentType: 'text' },
    ];

    const okDetails: InvestigationDetails = {
      status: 'ok',
      entities: [{ id: 'host-1', name: 'web-1', type: 'host' }],
      eventCount: 2,
      events,
    };

    const withRecord = (record: InvestigationRecord): TrailSource => ({
      ...mintedProposal,
      investigations: new Map([['conv-1', record]]),
    });

    const detailsOf = (source: TrailSource) =>
      onlyNode(buildTrail(source), 'investigation').details;

    it('carries the summary, the update time, the entities and the activity of an ok record with ok details', () => {
      const details = detailsOf(withRecord(okRecord({ details: okDetails })));

      expect(details).toMatchObject({
        conversationId: 'conv-1',
        investigationStatus: 'open',
        summary: 'Two alerts from one host, both a known admin tool.',
        updatedAt: '2026-11-30T12:00:00.000Z',
        entities: [{ id: 'host-1', name: 'web-1', type: 'host' }],
        activity: { eventCount: 2, events },
      });
      expect(details.detailsUnavailableReason).toBeUndefined();
    });

    it('keeps the summary and says why when the details are unavailable', () => {
      const details = detailsOf(
        withRecord(
          okRecord({
            details: { status: 'unavailable', reason: 'investigation_details_unreadable' },
          })
        )
      );

      expect(details.summary).toBe('Two alerts from one host, both a known admin tool.');
      expect(details.updatedAt).toBe('2026-11-30T12:00:00.000Z');
      expect(details.detailsUnavailableReason).toBe('investigation_details_unreadable');
      expect('entities' in details).toBe(false);
      expect('activity' in details).toBe(false);
    });

    it('passes the not-loaded reason through', () => {
      const details = detailsOf(
        withRecord(
          okRecord({
            details: { status: 'unavailable', reason: 'investigation_details_not_loaded' },
          })
        )
      );

      expect(details.detailsUnavailableReason).toBe('investigation_details_not_loaded');
    });

    it('adds nothing when no details were loaded, and only what the record has', () => {
      const details = detailsOf(withRecord(okRecord()));

      expect(details.summary).toBe('Two alerts from one host, both a known admin tool.');
      expect('entities' in details).toBe(false);
      expect('activity' in details).toBe(false);
      expect('detailsUnavailableReason' in details).toBe(false);

      const bare = detailsOf(
        withRecord({
          status: 'ok',
          investigationStatus: 'open',
          workflowExecutionIds: ['batch-1'],
        })
      );
      expect('summary' in bare).toBe(false);
      expect('updatedAt' in bare).toBe(false);
    });

    it('leaves out empty entities and an activity with no events', () => {
      const details = detailsOf(
        withRecord(okRecord({ details: { status: 'ok', entities: [], eventCount: 0, events: [] } }))
      );

      expect('entities' in details).toBe(false);
      expect('activity' in details).toBe(false);
      expect('detailsUnavailableReason' in details).toBe(false);
    });

    it('carries entities alone, or activity alone', () => {
      const entitiesOnly = detailsOf(
        withRecord(okRecord({ details: { ...okDetails, eventCount: 0, events: [] } }))
      );
      expect(entitiesOnly.entities).toHaveLength(1);
      expect('activity' in entitiesOnly).toBe(false);

      const activityOnly = detailsOf(
        withRecord(okRecord({ details: { ...okDetails, entities: [] } }))
      );
      expect('entities' in activityOnly).toBe(false);
      expect(activityOnly.activity?.eventCount).toBe(2);
    });

    it('keeps the node as unavailable, with none of the new fields, for an unavailable record', () => {
      const trail = buildTrail(
        withRecord({ status: 'unavailable', reason: 'investigation_unreadable' })
      );
      const node = onlyNode(trail, 'investigation');

      expect(node).toMatchObject({
        status: 'unavailable',
        unavailableReason: 'investigation_unreadable',
      });
      for (const key of [
        'summary',
        'updatedAt',
        'entities',
        'activity',
        'detailsUnavailableReason',
      ]) {
        expect(key in node.details).toBe(false);
      }
    });

    it('is JSON-clean: a round trip changes nothing and no key holds undefined', () => {
      const trail = buildTrail(withRecord(okRecord({ details: okDetails })));
      const { details } = onlyNode(trail, 'investigation');

      expect(JSON.parse(JSON.stringify(details))).toStrictEqual(details);
      for (const key of ['summary', 'updatedAt', 'entities', 'activity']) {
        expect(details).toHaveProperty(key);
      }
      const bare = detailsOf(withRecord(okRecord()));
      for (const key of ['entities', 'activity', 'detailsUnavailableReason']) {
        expect(Object.keys(bare)).not.toContain(key);
      }
    });

    it('gives an Investigation shared by two groups one node, with the details once', () => {
      const trail = buildTrail({
        ...sharedInvestigation,
        investigations: new Map([['conv-1', okRecord({ details: okDetails })]]),
      });

      const node = onlyNode(trail, 'investigation');
      expect(node.details.alertCount).toBe(2);
      expect(node.details.activity).toEqual({ eventCount: 2, events });
      expect(node.details.entities).toEqual([{ id: 'host-1', name: 'web-1', type: 'host' }]);
    });
  });
});
