/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import type { Trail, TrailNode } from '@kbn/alertzero-common';
import {
  alertRef,
  alertsNode,
  batchNode,
  classificationNode,
  connect,
  connectLinks,
  creationTrail,
  decisionNode,
  edge,
  evidenceNode,
  forkedTrail,
  investigationNode,
  outcomeNode,
  proposalNode,
  recordedInvestigationNode,
  reviewNode,
  twoCandidateTrail,
  withEvidenceNote,
} from '../graph/__fixtures__/trail_fixtures';
import { renderWithProviders } from '../graph/__fixtures__/render_with_providers';
import { TrailNodeCardContent } from '../graph/trail_node_card';
import { getNodeContent } from '../graph/trail_node_content';
import {
  GRAPH_DECISION_LABELS,
  GRAPH_NODE_STATUS_LABELS,
  GRAPH_OUTCOME_LABELS,
  getGraphUnavailableReason,
  labelOrRaw,
} from '../translations';
import { buildTrailExplanation } from './trail_explanation';
import { TrailSummaryPanel } from './trail_summary_panel';

/**
 * The Summary must never contradict the graph drawn from the same trail. These tests read the
 * graph's own nodes (the cards `getNodeContent` words) and check that the Summary has one group for
 * each group the graph draws, and that each group means what the graph's cards say.
 */

const NOW = Date.parse('2026-11-30T12:00:00.000Z');
const FUTURE = '2026-12-01T12:00:00.000Z';
const PAST = '2026-11-29T12:00:00.000Z';

type NodeOf<T extends TrailNode['type']> = Extract<TrailNode, { type: T }>;

interface GraphGroup {
  groupId: string;
  decision?: NodeOf<'triage_decision'>;
  outcome?: NodeOf<'outcome'>;
  proposal?: NodeOf<'proposal'>;
}

/** The groups the graph draws: a decision node each, plus an outcome node with no decision (no verdict). */
const getGraphGroups = ({ nodes }: Trail): GraphGroup[] => {
  const decisions = nodes.filter(
    (node): node is NodeOf<'triage_decision'> => node.type === 'triage_decision'
  );
  const outcomes = nodes.filter((node): node is NodeOf<'outcome'> => node.type === 'outcome');
  const proposals = nodes.filter((node): node is NodeOf<'proposal'> => node.type === 'proposal');
  const decidedGroupIds = new Set(decisions.map(({ details }) => details.groupId));

  return [
    ...decisions.map((decision) => ({
      groupId: decision.details.groupId,
      decision,
      outcome: outcomes.find(({ details }) => details.groupId === decision.details.groupId),
      // The graph draws a proposal only for a proposal candidate, whatever tag the alerts carry.
      proposal:
        decision.details.outcome === 'proposal_candidate'
          ? proposals.find(
              ({ details }) =>
                decision.details.proposalId !== undefined &&
                details.rootProposalId === decision.details.proposalId
            )
          : undefined,
    })),
    ...outcomes
      .filter(({ details }) => !decidedGroupIds.has(details.groupId))
      .map((outcome) => ({ groupId: outcome.details.groupId, outcome })),
  ];
};

const statusCellOf = (node: TrailNode): string | undefined =>
  getNodeContent(node, NOW).details.find(({ key }) => key === 'status')?.value;

const hasPastExpiryHint = (node: TrailNode): boolean =>
  getNodeContent(node, NOW).details.some(
    ({ key, hint }) => key === 'expires' && hint !== undefined
  );

/** What the graph's cards say a group means, read from its nodes and nothing else. */
const getGraphMeaning = ({ decision, outcome, proposal }: GraphGroup): string => {
  const decided = decision?.details.outcome;
  if (decided === 'below_floor' || decided === 'not_a_false_positive') return decided;
  // A failed decision or a group with no verdict ends at its outcome node.
  if (outcome && outcome.details.outcome !== 'awaiting_decision') return outcome.details.outcome;
  if (!proposal) return 'no_proposal_node';
  if (proposal.status === 'unavailable') return 'unavailable';
  if (proposal.status === 'pending_creation') return 'proposal_pending_creation';
  const status = statusCellOf(proposal);
  if (status === 'pending')
    return hasPastExpiryHint(proposal) ? 'awaiting_expired' : 'awaiting_decision';
  return status ?? 'no_status';
};

const expectAgreement = (trail: Trail): void => {
  const graphGroups = getGraphGroups(trail);
  const { groups } = buildTrailExplanation(trail, NOW);

  expect(graphGroups.length).toBeGreaterThan(0);
  expect(groups).toHaveLength(graphGroups.length);
  expect(groups.map(({ groupId }) => groupId).sort()).toEqual(
    graphGroups.map(({ groupId }) => groupId).sort()
  );

  graphGroups.forEach((graphGroup) => {
    const group = groups.find(({ groupId }) => groupId === graphGroup.groupId);

    expect(group?.meaning.kind).toBe(getGraphMeaning(graphGroup));

    // The graph's own words agree with the kind the Summary words: its outcome card, its decision card.
    const { decision, outcome } = graphGroup;
    const kind = group?.meaning.kind ?? '';
    if (decision && kind === decision.details.outcome) {
      expect(labelOrRaw(GRAPH_DECISION_LABELS, kind)).toBe(getNodeContent(decision, NOW).title);
    } else if (outcome && kind === outcome.details.outcome) {
      expect(labelOrRaw(GRAPH_OUTCOME_LABELS, kind)).toBe(getNodeContent(outcome, NOW).title);
    }
  });
};

/** One confident false-positive group whose proposal node is the given one. */
const singleCandidateTrail = (proposal: TrailNode, extraNodes: TrailNode[] = []): Trail => {
  const alerts = [alertRef('a1', 'false_positive', { confidence: 0.9 })];
  return connectLinks({
    batchExecutionId: 'batch-exec-1',
    nodes: [
      alertsNode(),
      batchNode(),
      classificationNode(alerts),
      decisionNode('g1', alerts, { mode: 'mint', confidenceFloor: 0.85, proposalId: 'prop-1' }),
      investigationNode('inv-1'),
      proposal,
      ...extraNodes,
    ],
    edges: [
      edge('alerts', 'triaged_in', 'batch'),
      edge('batch', 'classified_as', 'class:false_positive'),
      edge('class:false_positive', 'evaluated', 'decision:g1'),
      edge('decision:g1', 'recorded_in', 'investigation:inv-1'),
      edge('investigation:inv-1', 'opened', proposal.id),
    ],
  });
};

const recordedProposal = (proposalStatus: string, expiresAt?: string): TrailNode =>
  proposalNode('prop-1', {
    details: {
      proposalId: 'prop-1',
      rootProposalId: 'prop-1',
      proposalStatus,
      category: 'false_positive',
      expiresAt,
    },
  });

/** The forked trail plus alerts that got no verdict: an outcome node and no decision. */
const withNoVerdictGroup = (trail: Trail): Trail => {
  const link = connect('batch', 'resulted_in', 'outcome:nv');
  return {
    ...trail,
    nodes: [...trail.nodes, outcomeNode('nv', 'triage_failed', 2), link.node],
    edges: [...trail.edges, ...link.edges],
  };
};

describe('the Summary agrees with the graph', () => {
  describe.each([
    ['forkedTrail', () => forkedTrail()],
    ['forkedTrail with a focus alert', () => forkedTrail('a3')],
    ['twoCandidateTrail', () => twoCandidateTrail()],
    ['creationTrail', () => creationTrail()],
  ])('on the fixture %s', (_name, makeTrail) => {
    it('has one group for each group the graph draws, each meaning what the graph says', () => {
      expectAgreement(makeTrail());
    });
  });

  it('counts the alerts with no verdict, which have an outcome node and no decision', () => {
    const trail = withNoVerdictGroup(forkedTrail());

    expect(getGraphGroups(trail)).toHaveLength(4);
    expectAgreement(trail);
    expect(
      buildTrailExplanation(trail, NOW).groups.find(({ groupId }) => groupId === 'nv')?.meaning.kind
    ).toBe('triage_failed');
  });

  it('agrees on a below-floor group whose alerts still carry the tag of a proposal', () => {
    const belowAlerts = [alertRef('a2', 'false_positive', { confidence: 0.4 })];
    const trail = singleCandidateTrail(recordedProposal('pending', FUTURE), [
      reviewNode('review-1'),
      decisionNode('g-below', belowAlerts, {
        outcome: 'below_floor',
        confidenceFloor: 0.85,
        proposalId: 'prop-1',
      }),
      outcomeNode('g-below', 'no_action'),
    ]);
    const graphGroups = getGraphGroups(trail);

    expectAgreement(trail);
    expect(graphGroups.find(({ groupId }) => groupId === 'g-below')?.proposal).toBeUndefined();
    expect(
      buildTrailExplanation(trail, NOW).groups.find(({ groupId }) => groupId === 'g-below')
        ?.proposal
    ).toBeUndefined();
  });

  it('agrees on a proposal that is tagged on the alerts but not created yet', () => {
    const trail = singleCandidateTrail(
      proposalNode('prop-1', {
        status: 'pending_creation',
        details: { proposalId: 'prop-1', rootProposalId: 'prop-1' },
      })
    );

    expectAgreement(trail);
    expect(buildTrailExplanation(trail, NOW).groups[0].meaning.kind).toBe(
      'proposal_pending_creation'
    );
  });

  it('agrees on an approved proposal whose action is executing, which has no outcome node', () => {
    const trail = singleCandidateTrail(recordedProposal('executing'), [reviewNode('review-1')]);

    expectAgreement(trail);
    expect(buildTrailExplanation(trail, NOW).groups[0].meaning.kind).toBe('executing');
  });

  it('agrees on an unavailable proposal', () => {
    const trail = singleCandidateTrail(
      proposalNode('prop-1', {
        status: 'unavailable',
        unavailableReason: 'unrecognized_proposal_status',
        unavailableDetail: 'foo',
        details: { proposalId: 'prop-1', rootProposalId: 'prop-1' },
      })
    );

    expectAgreement(trail);
    expect(buildTrailExplanation(trail, NOW).groups[0].meaning.kind).toBe('unavailable');
  });

  it.each([
    ['awaiting_decision', FUTURE],
    ['awaiting_expired', PAST],
  ])(
    'agrees on a pending proposal read as %s, by the expiry hint of the graph',
    (kind, expiresAt) => {
      const trail = singleCandidateTrail(recordedProposal('pending', expiresAt), [
        reviewNode('review-1'),
      ]);

      expectAgreement(trail);
      expect(buildTrailExplanation(trail, NOW).groups[0].meaning.kind).toBe(kind);
    }
  );

  describe('the evidence node', () => {
    /** The trail as the server draws it: the evidence is a note tied to the batch, off the spine. */
    const withEvidence = (trail: Trail, node: NodeOf<'evidence'>): Trail =>
      withEvidenceNote(trail, node);

    it('keeps the group count and the groups with and without the evidence node', () => {
      const without = forkedTrail();
      const withNode = withEvidence(without, evidenceNode());

      // The note is off the spine: one context edge to it, and no link of any kind runs through it.
      expect(withNode.edges.filter(({ target }) => target === 'evidence')).toHaveLength(1);
      expect(withNode.edges.filter(({ source }) => source === 'evidence')).toHaveLength(0);

      expectAgreement(withNode);
      expect(buildTrailExplanation(withNode, NOW).groups).toEqual(
        buildTrailExplanation(without, NOW).groups
      );
      expect(getGraphGroups(withNode)).toHaveLength(getGraphGroups(without).length);
    });

    it('reads an unavailable evidence node as unavailable in the Summary and in the graph', () => {
      const node = evidenceNode({
        status: 'unavailable',
        unavailableReason: 'evidence_unreadable',
        details: { alerts: [], alertCount: 0 },
      });
      const trail = withEvidence(forkedTrail(), node);

      expectAgreement(trail);
      const { evidence } = buildTrailExplanation(trail, NOW);

      // The Summary: unavailable, with the reason the card words.
      expect(evidence).toEqual({
        status: 'unavailable',
        reason: 'evidence_unreadable',
        detail: undefined,
      });
      const reasonCopy = getGraphUnavailableReason(evidence?.reason ?? '', evidence?.detail);
      expect(reasonCopy).toBe('The evidence could not be read');

      // The graph: `getNodeContent` states no fact of the node, and its card reads unavailable with
      // that same reason copy.
      const content = getNodeContent(node, NOW);
      expect(content.details).toEqual([]);
      expect(content.notes).toEqual([]);
      const { unmount } = renderWithProviders(React.createElement(TrailNodeCardContent, { node }));
      expect(screen.getByTestId('trailNodeStatus')).toHaveTextContent(
        GRAPH_NODE_STATUS_LABELS.unavailable
      );
      expect(screen.getByTestId('trailNodeUnavailableReason')).toHaveTextContent(reasonCopy);
      unmount();

      // And the Summary tab shows the very same sentence for the same trail.
      renderWithProviders(React.createElement(TrailSummaryPanel, { trail }));
      screen
        .getAllByTestId(/^trailSummaryEvidenceUnavailable-/)
        .forEach((line) => expect(line).toHaveTextContent(reasonCopy));
    });

    it('reads a completed evidence node as ok in the Summary and not as unavailable in the graph', () => {
      const node = evidenceNode();
      const trail = withEvidence(forkedTrail(), node);

      expect(buildTrailExplanation(trail, NOW).evidence?.status).toBe('ok');
      expect(node.status).toBe('completed');
    });
  });

  describe('what the investigation recorded', () => {
    const withInvestigation = (node: NodeOf<'investigation'>): Trail => {
      const trail = forkedTrail();
      return { ...trail, nodes: trail.nodes.map((n) => (n.id === node.id ? node : n)) };
    };
    const firstInvestigationNode = (trail: Trail) =>
      trail.nodes.find(
        (node): node is NodeOf<'investigation'> => node.id === 'investigation:inv-1'
      ) as NodeOf<'investigation'>;

    it('counts the entities and events as the card says, in the Summary and in its block', () => {
      const trail = withInvestigation(recordedInvestigationNode('inv-1'));
      const node = firstInvestigationNode(trail);
      const { investigation } = buildTrailExplanation(trail, NOW).groups[0];

      expectAgreement(trail);
      // The explanation counts what the card counts.
      expect(investigation?.entityCount).toBe(2);
      expect(investigation?.eventCount).toBe(4);
      expect(getNodeContent(node, NOW).notes).toEqual(['2 entities, 4 events']);

      // The Summary's block says the same numbers: its entities list and its event count line.
      renderWithProviders(React.createElement(TrailSummaryPanel, { trail }));
      fireEvent.click(
        screen.getAllByRole('button', { name: 'What the investigation recorded' })[0]
      );
      expect(screen.getByTestId('investigationFactsEventCount')).toHaveTextContent('4 events');
      expect(
        within(screen.getByTestId('investigationFactsEntities')).getAllByRole('listitem')
      ).toHaveLength(2);
    });

    it('carries the same summary and update time on the node, the explanation and the block', () => {
      const trail = withInvestigation(recordedInvestigationNode('inv-1'));
      const node = firstInvestigationNode(trail);
      const { investigation } = buildTrailExplanation(trail, NOW).groups[0];

      expect(investigation?.summary).toBe(node.details.summary);
      expect(investigation?.updatedAt).toBe(node.details.updatedAt);
    });

    it('reads details that could not be read the same way in the Summary and on the card', () => {
      const node = investigationNode('inv-1', {
        summary: 'Stored summary.',
        detailsUnavailableReason: 'investigation_details_unreadable',
      });
      const trail = withInvestigation(node);
      const { investigation, unavailable, notRecorded } = buildTrailExplanation(trail, NOW)
        .groups[0];
      const reasonCopy = getGraphUnavailableReason('investigation_details_unreadable');

      expectAgreement(trail);
      // Neither the graph nor the Summary count the step as failed: the node is completed.
      expect(node.status).toBe('completed');
      expect(unavailable).toEqual([]);
      expect(notRecorded).toEqual([]);
      expect(investigation?.detailsUnavailableReason).toBe('investigation_details_unreadable');

      // The card says nothing more than it does for a node with no entities or events.
      expect(getNodeContent(node, NOW).notes).toEqual([]);
      const { unmount } = renderWithProviders(React.createElement(TrailNodeCardContent, { node }));
      expect(screen.queryByTestId('trailNodeUnavailableReason')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailNodeNote')).not.toBeInTheDocument();
      unmount();

      // The Summary's block says it with the existing reason copy.
      renderWithProviders(React.createElement(TrailSummaryPanel, { trail }));
      fireEvent.click(
        screen.getAllByRole('button', { name: 'What the investigation recorded' })[0]
      );
      expect(screen.getByTestId('investigationFactsUnavailable')).toHaveTextContent(reasonCopy);
    });

    it('says nothing for an investigation that recorded nothing, on the card and in the Summary', () => {
      const trail = withInvestigation(investigationNode('inv-1'));
      const node = firstInvestigationNode(trail);

      expect(getNodeContent(node, NOW).notes).toEqual([]);
      renderWithProviders(React.createElement(TrailSummaryPanel, { trail }));
      expect(screen.queryByTestId(/^trailSummaryInvestigationRecorded/)).not.toBeInTheDocument();
      expect(screen.queryByTestId(/^trailSummaryInvestigationUnavailable/)).not.toBeInTheDocument();
    });

    it('keeps the groups with and without what the investigations recorded', () => {
      const without = forkedTrail();
      const withNode = withInvestigation(recordedInvestigationNode('inv-1'));
      const strip = (trail: Trail) =>
        buildTrailExplanation(trail, NOW).groups.map(({ investigation, ...group }) => ({
          ...group,
          investigationNodeId: investigation?.nodeId,
        }));

      expect(strip(withNode)).toEqual(strip(without));
    });
  });
});
