/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Trail, TrailNode } from '@kbn/alertzero-common';
import { getFocusTargets } from './trail_focus_targets';
import { GRAPH_FOCUS_LABELS } from '../translations';
import {
  connect,
  creationNode,
  creationTrail,
  forkedTrail,
  investigationNode,
  proposalNode,
  reviewNode,
  twoCandidateTrail,
  withEvidenceNote,
} from './__fixtures__/trail_fixtures';

const withNodes = (trail: Trail, update: (node: TrailNode) => TrailNode): Trail => ({
  ...trail,
  nodes: trail.nodes.map(update),
});

const withProposalStatus = (trail: Trail, proposalId: string, status: TrailNode['status']): Trail =>
  withNodes(trail, (node) =>
    node.type === 'proposal' && node.id === `proposal:${proposalId}` ? { ...node, status } : node
  );

const ids = (trail: Trail) => getFocusTargets(trail).map(({ id }) => id);

describe('getFocusTargets', () => {
  const ALERT_GROUP_NODES = [
    'class:false_positive',
    'decision:fp-candidate',
    'investigation:inv-1',
  ];

  describe('the active group', () => {
    it('is the group whose proposal node is in progress, found by the proposal id of its decision', () => {
      const [first, second] = getFocusTargets(creationTrail('a1'));

      expect(first).toEqual({
        id: 'proposal:proposal:prop-1',
        kind: 'proposal',
        label: GRAPH_FOCUS_LABELS.proposalPending,
        nodeIds: [
          'investigation:inv-1',
          'creation:creation-exec-1',
          'proposal:prop-1',
          'review:review-exec-1',
        ],
      });
      expect(second).toEqual({
        id: 'alert_group',
        kind: 'alert_group',
        label: GRAPH_FOCUS_LABELS.alertGroup,
        nodeIds: ALERT_GROUP_NODES,
      });
    });

    it.each(['completed', 'failed', 'skipped', 'unavailable', 'pending_creation'] as const)(
      'is not a proposal with the status %s',
      (status) => {
        const trail = withProposalStatus(creationTrail('a1'), 'prop-1', status);

        expect(getFocusTargets(trail).map(({ kind }) => kind)).toEqual(['alert_group', 'origin']);
      }
    );

    it('does not follow the proposal creation run: only the proposal node decides', () => {
      const trail = withNodes(
        withProposalStatus(creationTrail('a1'), 'prop-1', 'completed'),
        (node) => (node.type === 'proposal_creation' ? { ...node, status: 'in_progress' } : node)
      );

      expect(getFocusTargets(trail).map(({ kind }) => kind)).toEqual(['alert_group', 'origin']);
    });

    it('does not follow the review run or the investigation either', () => {
      const trail = withProposalStatus(forkedTrail('a1'), 'prop-1', 'completed');
      const busy = withNodes(trail, (node) =>
        node.type === 'review' || node.type === 'investigation'
          ? { ...node, status: 'in_progress' }
          : node
      );

      expect(getFocusTargets(busy).map(({ kind }) => kind)).toEqual(['alert_group', 'origin']);
    });
  });

  describe('the order', () => {
    it('puts the proposal of the focus group first, then the group', () => {
      expect(ids(creationTrail('a1'))).toEqual([
        'proposal:proposal:prop-1',
        'alert_group',
        'origin',
      ]);
    });

    it('puts the group first when its proposal is not in progress', () => {
      const trail = withProposalStatus(twoCandidateTrail('a1'), 'prop-1', 'completed');
      const open = withProposalStatus(trail, 'prop-2', 'in_progress');

      expect(ids(open)).toEqual(['alert_group', 'proposal:proposal:prop-2', 'origin']);
    });

    it('with two proposals in progress, starts with the proposal of the focus group, then the group, then the other proposal', () => {
      const trail = withProposalStatus(
        withProposalStatus(twoCandidateTrail('a2'), 'prop-1', 'in_progress'),
        'prop-2',
        'in_progress'
      );

      expect(ids(trail)).toEqual([
        'proposal:proposal:prop-2',
        'alert_group',
        'proposal:proposal:prop-1',
        'origin',
      ]);
      expect(
        ids(
          withProposalStatus(
            withProposalStatus(twoCandidateTrail('a1'), 'prop-1', 'in_progress'),
            'prop-2',
            'in_progress'
          )
        )
      ).toEqual(['proposal:proposal:prop-1', 'alert_group', 'proposal:proposal:prop-2', 'origin']);
    });

    it('without a focus alert starts with the first proposal in progress, in trail order', () => {
      const trail = withProposalStatus(
        withProposalStatus(twoCandidateTrail(), 'prop-1', 'in_progress'),
        'prop-2',
        'in_progress'
      );

      expect(ids(trail)).toEqual([
        'proposal:proposal:prop-1',
        'proposal:proposal:prop-2',
        'origin',
      ]);
    });

    it('with a focus alert that is in no group, starts with the first proposal in progress', () => {
      expect(ids(creationTrail('ghost'))).toEqual(['proposal:proposal:prop-1', 'origin']);
    });

    it('has the start of the trail alone without a focus group and without a proposal in progress', () => {
      expect(ids(twoCandidateTrail())).toEqual(['origin']);
      expect(ids(twoCandidateTrail('ghost'))).toEqual(['origin']);
    });

    it('has no target at all on a trail with no node', () => {
      expect(getFocusTargets({ batchExecutionId: 'batch', nodes: [], edges: [] })).toEqual([]);
    });

    it('has the group alone when it has no proposal in progress', () => {
      expect(ids(twoCandidateTrail('a1'))).toEqual(['alert_group', 'origin']);
    });

    it('matches the proposal of a group only for a candidate: another outcome is no proposal of the group', () => {
      const trail = withNodes(creationTrail('a1'), (node) =>
        node.type === 'triage_decision'
          ? { ...node, details: { ...node.details, outcome: 'below_floor' } }
          : node
      );

      expect(ids(trail)).toEqual(['alert_group', 'proposal:proposal:prop-1', 'origin']);
    });

    it('matches a revised proposal by the root id of its chain', () => {
      const trail = withNodes(creationTrail('a1'), (node) =>
        node.type === 'proposal'
          ? { ...node, details: { ...node.details, proposalId: 'rev-2', rootProposalId: 'prop-1' } }
          : node
      );

      expect(ids(trail)[0]).toBe('proposal:proposal:prop-1');
    });
  });

  describe('a proposal the trail was opened from', () => {
    const bothInProgress = (focusAlertId?: string): Trail =>
      withProposalStatus(
        withProposalStatus(twoCandidateTrail(focusAlertId), 'prop-1', 'in_progress'),
        'prop-2',
        'in_progress'
      );
    const opened = (trail: Trail, proposalId: string | undefined) =>
      getFocusTargets(trail, { proposalId });

    it('puts the pipeline of that proposal first, before the first proposal in progress', () => {
      const targets = opened(bothInProgress(), 'prop-2');

      expect(targets.map(({ id }) => id)).toEqual([
        'proposal:proposal:prop-2',
        'proposal:proposal:prop-1',
        'origin',
      ]);
      expect(targets[0]).toEqual({
        id: 'proposal:proposal:prop-2',
        kind: 'proposal',
        label: GRAPH_FOCUS_LABELS.proposalPending,
        nodeIds: ['investigation:inv-1', 'proposal:prop-2', 'review:review-2'],
      });
    });

    it('lists it once, and keeps the order of the other targets', () => {
      const trail = bothInProgress('a2');
      expect(ids(trail)).toEqual([
        'proposal:proposal:prop-2',
        'alert_group',
        'proposal:proposal:prop-1',
        'origin',
      ]);

      expect(opened(trail, 'prop-1').map(({ id }) => id)).toEqual([
        'proposal:proposal:prop-1',
        'proposal:proposal:prop-2',
        'alert_group',
        'origin',
      ]);
      expect(opened(trail, 'prop-2').map(({ id }) => id)).toEqual(ids(trail));
    });

    it('builds the pipeline of a proposal that is not in progress, with its creation run', () => {
      const trail = withProposalStatus(creationTrail(), 'prop-1', 'completed');
      expect(ids(trail)).toEqual(['origin']);

      const [first, ...rest] = opened(trail, 'prop-1');

      expect(first).toEqual({
        id: 'proposal:proposal:prop-1',
        kind: 'proposal',
        label: GRAPH_FOCUS_LABELS.proposalOpened,
        nodeIds: [
          'investigation:inv-1',
          'creation:creation-exec-1',
          'proposal:prop-1',
          'review:review-exec-1',
        ],
      });
      expect(rest.map(({ kind }) => kind)).toEqual(['origin']);
    });

    it.each(['completed', 'failed', 'skipped', 'unavailable', 'pending_creation'] as const)(
      'also puts a proposal with the status %s first',
      (status) => {
        const trail = withProposalStatus(twoCandidateTrail(), 'prop-2', status);

        expect(opened(trail, 'prop-2')[0].id).toBe('proposal:proposal:prop-2');
      }
    );

    it('keeps the label of a proposal in progress', () => {
      expect(opened(bothInProgress(), 'prop-2')[0].label).toBe(GRAPH_FOCUS_LABELS.proposalPending);
    });

    it('matches the root id of a revised proposal, not the id of its latest revision', () => {
      const trail = withNodes(twoCandidateTrail(), (node) =>
        node.type === 'proposal' && node.id === 'proposal:prop-2'
          ? { ...node, details: { ...node.details, proposalId: 'rev-2', rootProposalId: 'prop-2' } }
          : node
      );

      expect(opened(trail, 'prop-2')[0].id).toBe('proposal:proposal:prop-2');
      expect(opened(trail, 'rev-2').map(({ id }) => id)).toEqual(ids(trail));
    });

    it('ignores an id that names no proposal of the trail', () => {
      const trail = bothInProgress('a1');

      expect(opened(trail, 'ghost')).toEqual(getFocusTargets(trail));
      expect(opened(trail, undefined)).toEqual(getFocusTargets(trail));
      expect(getFocusTargets(trail, {})).toEqual(getFocusTargets(trail));
    });

    it('leaves the other targets as they are, whether the proposal is in progress or not', () => {
      const trail = withProposalStatus(forkedTrail('a1'), 'prop-1', 'completed');
      const without = getFocusTargets(trail);

      expect(without.map(({ kind }) => kind)).toEqual(['alert_group', 'origin']);
      expect(opened(trail, 'prop-1').slice(1)).toEqual(without);
    });

    it('takes the initial fit of the view model: its nodes', () => {
      expect(opened(bothInProgress(), 'prop-2')[0].nodeIds).toEqual([
        'investigation:inv-1',
        'proposal:prop-2',
        'review:review-2',
      ]);
    });

    it('does not repeat the start of the trail when the pipeline holds exactly its nodes', () => {
      const trail: Trail = {
        batchExecutionId: 'batch',
        nodes: [{ ...proposalNode('solo'), status: 'completed' }],
        edges: [],
      };

      expect(opened(trail, 'solo').map(({ id }) => id)).toEqual(['proposal:proposal:solo']);
    });
  });

  describe('the labels', () => {
    const labelOf = (proposalStatus: string | undefined) => {
      const trail = withNodes(creationTrail('a1'), (node) =>
        node.type === 'proposal' ? { ...node, details: { ...node.details, proposalStatus } } : node
      );
      return getFocusTargets(trail)[0].label;
    };

    it('names a pending proposal as awaiting a decision', () => {
      expect(labelOf('pending')).toBe('Proposal awaiting a decision');
    });

    it('names an executing proposal as an action running', () => {
      expect(labelOf('executing')).toBe('Proposal action running');
    });

    it('names any other proposal in progress, or one without a status, as in progress', () => {
      expect(labelOf('approved')).toBe('Proposal in progress');
      expect(labelOf(undefined)).toBe('Proposal in progress');
    });

    it('names the group of the focus alert as such', () => {
      expect(
        getFocusTargets(forkedTrail('a1')).find(({ kind }) => kind === 'alert_group')?.label
      ).toBe("Opened alert's group");
    });
  });

  describe('the nodes of a target', () => {
    it('are the investigation, the creation run, the proposal and the review, in trail order, without connectors', () => {
      const [proposal] = getFocusTargets(creationTrail());

      expect(proposal.nodeIds).toEqual([
        'investigation:inv-1',
        'creation:creation-exec-1',
        'proposal:prop-1',
        'review:review-exec-1',
      ]);
    });

    it('drop a creation run or a review the proposal does not have', () => {
      const trail = creationTrail();
      const without = (type: TrailNode['type']): Trail => {
        const dropped = new Set(
          trail.nodes.flatMap((node) =>
            node.type === type ||
            (node.type === 'connector' &&
              (node.details.sourceId.startsWith(`${type}:`) ||
                node.details.targetId.startsWith(`${type}:`)))
              ? [node.id]
              : []
          )
        );
        return {
          ...trail,
          nodes: trail.nodes.filter(({ id }) => !dropped.has(id)),
          edges: trail.edges.filter(
            ({ source, target }) => !dropped.has(source) && !dropped.has(target)
          ),
        };
      };

      expect(getFocusTargets(without('proposal_creation'))[0].nodeIds).toEqual([
        'investigation:inv-1',
        'proposal:prop-1',
        'review:review-exec-1',
      ]);
      expect(getFocusTargets(without('review'))[0].nodeIds).toEqual([
        'investigation:inv-1',
        'creation:creation-exec-1',
        'proposal:prop-1',
      ]);
    });

    it('keep the proposal alone when it has no links at all', () => {
      const trail: Trail = {
        batchExecutionId: 'batch',
        nodes: [proposalNode('solo')],
        edges: [],
      };

      expect(getFocusTargets(trail)).toEqual([
        {
          id: 'proposal:proposal:solo',
          kind: 'proposal',
          label: GRAPH_FOCUS_LABELS.proposalPending,
          nodeIds: ['proposal:solo'],
        },
      ]);
    });

    it('take only the links of their own proposal', () => {
      const trail = withProposalStatus(
        withProposalStatus(twoCandidateTrail(), 'prop-1', 'in_progress'),
        'prop-2',
        'in_progress'
      );
      const [first, second] = getFocusTargets(trail);

      expect(first.nodeIds).toEqual(['investigation:inv-1', 'proposal:prop-1', 'review:review-1']);
      expect(second.nodeIds).toEqual(['investigation:inv-1', 'proposal:prop-2', 'review:review-2']);
    });

    it('follow only the links that make a pipeline: opened, created and reviewed_by', () => {
      const trail = creationTrail('a1');
      const extra = [
        connect('investigation:other', 'resulted_in', 'proposal:prop-1'),
        connect('creation:other', 'evaluated', 'proposal:prop-1'),
        connect('proposal:prop-1', 'resulted_in', 'review:other'),
      ];
      const stray: Trail = {
        ...trail,
        nodes: [
          ...trail.nodes,
          investigationNode('other'),
          creationNode('other'),
          reviewNode('other'),
          ...extra.map(({ node }) => node),
        ],
        edges: [...trail.edges, ...extra.flatMap(({ edges }) => edges)],
      };

      expect(getFocusTargets(stray)[0].nodeIds).toEqual([
        'investigation:inv-1',
        'creation:creation-exec-1',
        'proposal:prop-1',
        'review:review-exec-1',
      ]);
    });

    it('follow a link only from the kind of node it should come from', () => {
      const trail = creationTrail('a1');
      const extra = [
        connect('class:false_positive', 'opened', 'proposal:prop-1'),
        connect('class:false_positive', 'created', 'proposal:prop-1'),
        connect('proposal:prop-1', 'reviewed_by', 'class:false_positive'),
      ];
      const stray: Trail = {
        ...trail,
        nodes: [...trail.nodes, ...extra.map(({ node }) => node)],
        edges: [...trail.edges, ...extra.flatMap(({ edges }) => edges)],
      };

      expect(getFocusTargets(stray)[0].nodeIds).not.toContain('class:false_positive');
    });

    it('list a node once', () => {
      const trail = creationTrail('a1');
      const doubled: Trail = { ...trail, nodes: [...trail.nodes, ...trail.nodes] };

      getFocusTargets(doubled).forEach(({ nodeIds }) => {
        expect(new Set(nodeIds).size).toBe(nodeIds.length);
      });
    });

    it('never name a target with no node left', () => {
      getFocusTargets(creationTrail('a1')).forEach(({ nodeIds }) => {
        expect(nodeIds.length).toBeGreaterThan(0);
      });
    });
  });

  describe('the start of the trail', () => {
    const origin = (trail: Trail) => getFocusTargets(trail).find(({ kind }) => kind === 'origin');

    it('is the last target, whatever comes before it, labelled "Start of the trail"', () => {
      const trail = withProposalStatus(
        withProposalStatus(twoCandidateTrail('a2'), 'prop-1', 'in_progress'),
        'prop-2',
        'in_progress'
      );
      const targets = getFocusTargets(trail);

      expect(targets).toHaveLength(4);
      expect(targets[targets.length - 1]).toMatchObject({
        id: 'origin',
        kind: 'origin',
        label: 'Start of the trail',
      });
      expect(targets.filter(({ kind }) => kind === 'origin')).toHaveLength(1);
    });

    it('holds the nodes of the first-nodes view: the first six and the evidence note', () => {
      const trail = creationTrail('a1');

      expect(origin(trail)?.nodeIds).toEqual(trail.nodes.slice(0, 6).map(({ id }) => id));
      expect(origin(trail)?.nodeIds).toContain('alerts');
      expect(origin(withEvidenceNote(forkedTrail('a1')))?.nodeIds).toContain('evidence');
    });

    it('is the only target, and the initial one, without a focus group and without a proposal in progress', () => {
      const [only, ...rest] = getFocusTargets(twoCandidateTrail());

      expect(rest).toEqual([]);
      expect(only.nodeIds).toEqual(
        twoCandidateTrail()
          .nodes.slice(0, 6)
          .map(({ id }) => id)
      );
    });

    it('is not added a second time when another target holds exactly its nodes', () => {
      const trail: Trail = { batchExecutionId: 'batch', nodes: [proposalNode('solo')], edges: [] };

      expect(ids(trail)).toEqual(['proposal:proposal:solo']);
    });

    it('is added when another target holds only part of its nodes, or more', () => {
      const trail: Trail = {
        batchExecutionId: 'batch',
        nodes: [proposalNode('solo'), proposalNode('other')],
        edges: [],
      };

      expect(ids(trail)).toEqual(['proposal:proposal:solo', 'proposal:proposal:other', 'origin']);
    });
  });

  it('never throws on nodes that are not what the types say', () => {
    const malformed = {
      batchExecutionId: 'batch',
      focusAlertId: 'a1',
      nodes: [
        { id: 'x', type: 'classification' },
        { id: 'y', type: 'triage_decision', details: { alerts: 'not a list' } },
        { id: 'p', type: 'proposal', status: 'in_progress', details: null },
        { id: 'z', type: 'mystery', details: null },
      ],
      edges: [{ id: 'e', source: 'x', target: 'nowhere' }],
    } as unknown as Trail;

    expect(() => getFocusTargets(malformed)).not.toThrow();
    expect(getFocusTargets(malformed).map(({ nodeIds }) => nodeIds)).toEqual([
      ['p'],
      ['x', 'y', 'p', 'z'],
    ]);
  });
});
