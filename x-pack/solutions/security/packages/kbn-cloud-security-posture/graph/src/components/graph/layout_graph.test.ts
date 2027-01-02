/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Node, Edge } from '@xyflow/react';
import type { NodeViewModel, EdgeViewModel, EntityNodeViewModel } from '../types';
import { layoutGraph } from './layout_graph';
import {
  ENTITY_NODE_TOTAL_HEIGHT,
  ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT,
  ENTITY_NODE_RISK_SCORE_SECTION_HEIGHT,
  ENTITY_NODE_BADGES_ROW_HEIGHT,
} from '../constants';

describe('layoutGraph', () => {
  describe('fan-out scenario (one label → multiple targets)', () => {
    it('should position multiple target nodes at distinct Y coordinates when connected to a single event node', () => {
      // Graph structure: Actor → Label → Target1
      //                              └─→ Target2
      const nodes: Array<Node<NodeViewModel>> = [
        {
          id: 'actor',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'actor',
            label: 'Actor',
            color: 'primary',
            kind: 'entity',
            icon: 'user',
          },
        },
        {
          id: 'label',
          type: 'event',
          position: { x: 0, y: 0 },
          data: {
            id: 'label',
            label: 'Action',
            color: 'primary',
            kind: 'event',
          },
        },
        {
          id: 'target1',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'target1',
            label: 'Target 1',
            color: 'primary',
            kind: 'entity',
            icon: 'storage',
          },
        },
        {
          id: 'target2',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'target2',
            label: 'Target 2',
            color: 'primary',
            kind: 'entity',
            icon: 'storage',
          },
        },
      ];

      const edges: Array<Edge<EdgeViewModel>> = [
        {
          id: 'actor-label',
          source: 'actor',
          target: 'label',
        },
        {
          id: 'label-target1',
          source: 'label',
          target: 'target1',
        },
        {
          id: 'label-target2',
          source: 'label',
          target: 'target2',
        },
      ];

      const result = layoutGraph(nodes, edges);

      // Find the target nodes in the result
      const target1 = result.nodes.find((n) => n.id === 'target1');
      const target2 = result.nodes.find((n) => n.id === 'target2');

      expect(target1).toBeDefined();
      expect(target2).toBeDefined();

      // Target nodes should have different Y coordinates (not overlapping)
      expect(target1!.position.y).not.toBe(target2!.position.y);
    });

    it('should position three target nodes at distinct Y coordinates when connected to a single event node', () => {
      // Graph structure: Actor → Label → Target1
      //                              ├─→ Target2
      //                              └─→ Target3
      const nodes: Array<Node<NodeViewModel>> = [
        {
          id: 'actor',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'actor',
            label: 'Actor',
            color: 'primary',
            kind: 'entity',
            icon: 'user',
          },
        },
        {
          id: 'label',
          type: 'event',
          position: { x: 0, y: 0 },
          data: {
            id: 'label',
            label: 'Action',
            color: 'primary',
            kind: 'event',
          },
        },
        {
          id: 'target1',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'target1',
            label: 'Target 1',
            color: 'primary',
            kind: 'entity',
            icon: 'storage',
          },
        },
        {
          id: 'target2',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'target2',
            label: 'Target 2',
            color: 'primary',
            kind: 'entity',
            icon: 'storage',
          },
        },
        {
          id: 'target3',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'target3',
            label: 'Target 3',
            color: 'primary',
            kind: 'entity',
            icon: 'storage',
          },
        },
      ];

      const edges: Array<Edge<EdgeViewModel>> = [
        {
          id: 'actor-label',
          source: 'actor',
          target: 'label',
        },
        {
          id: 'label-target1',
          source: 'label',
          target: 'target1',
        },
        {
          id: 'label-target2',
          source: 'label',
          target: 'target2',
        },
        {
          id: 'label-target3',
          source: 'label',
          target: 'target3',
        },
      ];

      const result = layoutGraph(nodes, edges);

      // Find the target nodes in the result
      const target1 = result.nodes.find((n) => n.id === 'target1');
      const target2 = result.nodes.find((n) => n.id === 'target2');
      const target3 = result.nodes.find((n) => n.id === 'target3');

      expect(target1).toBeDefined();
      expect(target2).toBeDefined();
      expect(target3).toBeDefined();

      // All target nodes should have different Y coordinates
      const yPositions = [target1!.position.y, target2!.position.y, target3!.position.y];
      const uniqueYPositions = new Set(yPositions);
      expect(uniqueYPositions.size).toBe(3);
    });

    it('should still center single child on parent when there are no siblings', () => {
      // Graph structure: Actor → Label → Target (single target, should center on label)
      const nodes: Array<Node<NodeViewModel>> = [
        {
          id: 'actor',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'actor',
            label: 'Actor',
            color: 'primary',
            kind: 'entity',
            icon: 'user',
          },
        },
        {
          id: 'label',
          type: 'event',
          position: { x: 0, y: 0 },
          data: {
            id: 'label',
            label: 'Action',
            color: 'primary',
            kind: 'event',
          },
        },
        {
          id: 'target',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'target',
            label: 'Target',
            color: 'primary',
            kind: 'entity',
            icon: 'storage',
          },
        },
      ];

      const edges: Array<Edge<EdgeViewModel>> = [
        {
          id: 'actor-label',
          source: 'actor',
          target: 'label',
        },
        {
          id: 'label-target',
          source: 'label',
          target: 'target',
        },
      ];

      const result = layoutGraph(nodes, edges);

      // Find the nodes in the result
      const label = result.nodes.find((n) => n.id === 'label');
      const target = result.nodes.find((n) => n.id === 'target');

      expect(label).toBeDefined();
      expect(target).toBeDefined();

      // The layout should complete without errors and nodes should have positions
      expect(typeof target!.position.x).toBe('number');
      expect(typeof target!.position.y).toBe('number');
    });
  });

  describe('mixed label and relationship nodes', () => {
    it('should position label and relationship nodes at distinct coordinates', () => {
      // Graph structure: Actor → RelationshipNode → Target1
      //                       → EventNode         → Target2
      const nodes: Array<Node<NodeViewModel>> = [
        {
          id: 'actor',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'actor',
            label: 'Actor',
            color: 'primary',
            kind: 'entity',
            icon: 'user',
          },
        },
        {
          id: 'rel',
          type: 'relationship',
          position: { x: 0, y: 0 },
          data: {
            id: 'rel',
            label: 'Owns',
            kind: 'relationship',
          },
        },
        {
          id: 'label',
          type: 'event',
          position: { x: 0, y: 0 },
          data: {
            id: 'label',
            label: 'Action',
            color: 'primary',
            kind: 'event',
          },
        },
        {
          id: 'target1',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'target1',
            label: 'Target 1',
            color: 'primary',
            kind: 'entity',
            icon: 'storage',
          },
        },
        {
          id: 'target2',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'target2',
            label: 'Target 2',
            color: 'primary',
            kind: 'entity',
            icon: 'storage',
          },
        },
      ];

      const edges: Array<Edge<EdgeViewModel>> = [
        { id: 'actor-rel', source: 'actor', target: 'rel' },
        { id: 'actor-label', source: 'actor', target: 'label' },
        { id: 'rel-target1', source: 'rel', target: 'target1' },
        { id: 'label-target2', source: 'label', target: 'target2' },
      ];

      const result = layoutGraph(nodes, edges);

      const relNode = result.nodes.find((n) => n.id === 'rel');
      const eventNode = result.nodes.find((n) => n.id === 'label');
      const target1 = result.nodes.find((n) => n.id === 'target1');
      const target2 = result.nodes.find((n) => n.id === 'target2');

      expect(relNode).toBeDefined();
      expect(eventNode).toBeDefined();
      expect(target1).toBeDefined();
      expect(target2).toBeDefined();

      // Relationship and event nodes should not overlap
      expect(relNode!.position.y).not.toBe(eventNode!.position.y);

      // Target nodes should have different Y coordinates
      expect(target1!.position.y).not.toBe(target2!.position.y);
    });

    it('should layout relationship node connected between two entity nodes', () => {
      // Graph structure: Entity1 → Relationship → Entity2
      const nodes: Array<Node<NodeViewModel>> = [
        {
          id: 'entity1',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'entity1',
            label: 'Entity 1',
            color: 'primary',
            kind: 'entity',
            icon: 'user',
          },
        },
        {
          id: 'rel',
          type: 'relationship',
          position: { x: 0, y: 0 },
          data: {
            id: 'rel',
            label: 'Depends on',
            kind: 'relationship',
          },
        },
        {
          id: 'entity2',
          type: 'entity',
          position: { x: 0, y: 0 },
          data: {
            id: 'entity2',
            label: 'Entity 2',
            color: 'primary',
            kind: 'entity',
            icon: 'storage',
          },
        },
      ];

      const edges: Array<Edge<EdgeViewModel>> = [
        { id: 'e1-rel', source: 'entity1', target: 'rel' },
        { id: 'rel-e2', source: 'rel', target: 'entity2' },
      ];

      const result = layoutGraph(nodes, edges);

      const entity1 = result.nodes.find((n) => n.id === 'entity1');
      const relNode = result.nodes.find((n) => n.id === 'rel');
      const entity2 = result.nodes.find((n) => n.id === 'entity2');

      expect(entity1).toBeDefined();
      expect(relNode).toBeDefined();
      expect(entity2).toBeDefined();

      // Nodes should be laid out left-to-right (increasing X)
      expect(relNode!.position.x).toBeGreaterThan(entity1!.position.x);
      expect(entity2!.position.x).toBeGreaterThan(relNode!.position.x);
    });
  });

  describe('entity node height reservation', () => {
    const AI_SUMMARY = { text: 'Summary' };
    const DAGRE_DEFAULT_NODE_SEPARATION = 50;

    /**
     * actor -> label -> two targets; returns the vertical gap between the two targets.
     * `nodeOverrides` are applied to the targets that carry a summary, `targetData` to each target.
     */
    const getTargetsGap = (
      aiSummaryByTarget: Record<'target1' | 'target2', boolean>,
      nodeOverrides: { interactive?: boolean; count?: number } = { interactive: true },
      targetData: Partial<Record<'target1' | 'target2', Partial<EntityNodeViewModel>>> = {}
    ): number => {
      const entity = (id: 'target1' | 'target2'): Node<NodeViewModel> => ({
        id,
        type: 'entity',
        position: { x: 0, y: 0 },
        data: {
          id,
          label: id,
          color: 'primary',
          kind: 'entity',
          icon: 'storage',
          ...(aiSummaryByTarget[id]
            ? {
                ...nodeOverrides,
                documentsData: [{ id, type: 'entity', entity: { aiSummary: AI_SUMMARY } }],
              }
            : {}),
          ...targetData[id],
        },
      });
      const nodes: Array<Node<NodeViewModel>> = [
        {
          id: 'label',
          type: 'event',
          position: { x: 0, y: 0 },
          data: { id: 'label', label: 'Action', color: 'primary', kind: 'event' },
        },
        entity('target1'),
        entity('target2'),
      ];
      const edges: Array<Edge<EdgeViewModel>> = [
        { id: 'label-target1', source: 'label', target: 'target1' },
        { id: 'label-target2', source: 'label', target: 'target2' },
      ];

      const { nodes: laidOut } = layoutGraph(nodes, edges);
      const y1 = laidOut.find((n) => n.id === 'target1')!.position.y;
      const y2 = laidOut.find((n) => n.id === 'target2')!.position.y;
      return Math.abs(y1 - y2);
    };

    it('reserves ENTITY_NODE_TOTAL_HEIGHT for entity nodes without aiSummary', () => {
      // Siblings are laid out one reserved height apart plus dagre's default node separation.
      expect(getTargetsGap({ target1: false, target2: false })).toBe(
        ENTITY_NODE_TOTAL_HEIGHT + DAGRE_DEFAULT_NODE_SEPARATION
      );
    });

    it('reserves ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT for interactive entity nodes whose first doc has aiSummary', () => {
      const baseline = getTargetsGap({ target1: false, target2: false });
      const oneSummary = getTargetsGap({ target1: true, target2: false });
      const bothSummary = getTargetsGap({ target1: true, target2: true });

      const extra = ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT - ENTITY_NODE_TOTAL_HEIGHT;
      expect(oneSummary - baseline).toBe(extra / 2);
      expect(bothSummary - baseline).toBe(extra);
    });

    it.each([
      ['not interactive', { interactive: false }],
      ['interactive flag is absent', {}],
      ['grouped', { interactive: true, count: 3 }],
    ])('keeps the regular reservation when the node with aiSummary is %s', (_label, overrides) => {
      // The card does not render the panel in these cases, so no extra height is reserved.
      const baseline = getTargetsGap({ target1: false, target2: false });

      expect(getTargetsGap({ target1: true, target2: true }, overrides)).toBe(baseline);
    });

    const ORIGIN_WITH_RISK: Partial<EntityNodeViewModel> = {
      interactive: true,
      isOrigin: true,
      riskScore: { min: 72, max: 72 },
    };

    it('reserves the risk score section and the badge row more for an origin node with a risk score', () => {
      const baseline = getTargetsGap({ target1: false, target2: false });

      expect(
        getTargetsGap({ target1: false, target2: false }, undefined, { target1: ORIGIN_WITH_RISK })
      ).toBe(
        baseline + (ENTITY_NODE_RISK_SCORE_SECTION_HEIGHT + ENTITY_NODE_BADGES_ROW_HEIGHT) / 2
      );
    });

    it('reserves only the badge row more for an origin node without a risk score', () => {
      const baseline = getTargetsGap({ target1: false, target2: false });

      expect(
        getTargetsGap({ target1: false, target2: false }, undefined, {
          target1: { ...ORIGIN_WITH_RISK, riskScore: undefined },
        })
      ).toBe(baseline + ENTITY_NODE_BADGES_ROW_HEIGHT / 2);
    });

    it('reserves the AI summary panel, the risk score section and the badge row when the card shows all', () => {
      const baseline = getTargetsGap({ target1: false, target2: false });

      expect(
        getTargetsGap({ target1: true, target2: true }, undefined, {
          target1: ORIGIN_WITH_RISK,
          target2: ORIGIN_WITH_RISK,
        })
      ).toBe(
        baseline +
          ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT -
          ENTITY_NODE_TOTAL_HEIGHT +
          ENTITY_NODE_RISK_SCORE_SECTION_HEIGHT +
          ENTITY_NODE_BADGES_ROW_HEIGHT
      );
    });

    it.each([
      ['not interactive', { ...ORIGIN_WITH_RISK, interactive: false }],
      ['neither the origin nor carrying risk details', { ...ORIGIN_WITH_RISK, isOrigin: false }],
    ])('keeps the regular reservation for a node %s', (_label, data) => {
      const baseline = getTargetsGap({ target1: false, target2: false });

      expect(
        getTargetsGap({ target1: false, target2: false }, undefined, {
          target1: data,
          target2: data,
        })
      ).toBe(baseline);
    });
  });

  describe('fan-out target that has its own outgoing chain', () => {
    it('should not move a target with a single-child chain into its sibling target', () => {
      // Graph structure: Actor → Event → Target1
      //                              └─→ Target2 → Relationship → Entity
      const entity = (id: string): Node<NodeViewModel> => ({
        id,
        type: 'entity',
        position: { x: 0, y: 0 },
        data: { id, label: id, color: 'primary', kind: 'entity', icon: 'storage' },
      });
      // Node and edge order as the graph API returns them (Dagre output depends on it).
      const nodes: Array<Node<NodeViewModel>> = [
        {
          id: 'rel',
          type: 'relationship',
          position: { x: 0, y: 0 },
          data: { id: 'rel', label: 'Communicates with', kind: 'relationship' },
        },
        {
          id: 'event',
          type: 'event',
          position: { x: 0, y: 0 },
          data: { id: 'event', label: 'Action', color: 'primary', kind: 'event' },
        },
        entity('actor'),
        entity('target1'),
        entity('target2'),
        entity('related'),
      ];
      const edges: Array<Edge<EdgeViewModel>> = [
        { id: 'target2-rel', source: 'target2', target: 'rel' },
        { id: 'rel-related', source: 'rel', target: 'related' },
        { id: 'event-target2', source: 'event', target: 'target2' },
        { id: 'event-target1', source: 'event', target: 'target1' },
        { id: 'actor-event', source: 'actor', target: 'event' },
      ];

      const { nodes: laidOut } = layoutGraph(nodes, edges);
      const y = (id: string) => laidOut.find((n) => n.id === id)!.position.y;

      // The layout reserves ENTITY_NODE_TOTAL_HEIGHT per entity card so cards never overlap;
      // aligning target2's chain must not pull it closer to its sibling than that.
      expect(Math.abs(y('target1') - y('target2'))).toBeGreaterThanOrEqual(
        ENTITY_NODE_TOTAL_HEIGHT
      );

      // The chain hanging off target2 stays horizontally aligned with it.
      expect(y('related')).toBe(y('target2'));
    });

    it('should not centre a node between its children into a node below it in the same column', () => {
      // Graph structure (node and edge order as the graph API returns them):
      //   Caller → callerRel ─┐
      //   Root → owns → Host  │
      //            ├──→ Identity ←┘ → group[dependsOn, supervises] → Delegate
      //            │        └──→ identityRel → Vpc
      //            └──→ Service
      //   Root → event → Host, Identity
      // Centring Identity between its two children used to pull it onto Service below it.
      const entity = (id: string): Node<NodeViewModel> => ({
        id,
        type: 'entity',
        position: { x: 0, y: 0 },
        data: { id, label: id, color: 'primary', kind: 'entity', icon: 'user' },
      });
      const relationship = (id: string, parentId?: string): Node<NodeViewModel> => ({
        id,
        type: 'relationship',
        position: { x: 0, y: 0 },
        ...(parentId ? { parentId } : {}),
        data: { id, label: id, kind: 'relationship', ...(parentId ? { parentId } : {}) },
      });
      const nodes: Array<Node<NodeViewModel>> = [
        {
          id: 'group',
          type: 'connectorGroup',
          position: { x: 0, y: 0 },
          data: { id: 'group', kind: 'connectorGroup' },
        },
        relationship('callerRel'),
        relationship('identityRel'),
        relationship('dependsOn', 'group'),
        relationship('owns'),
        relationship('supervises', 'group'),
        {
          id: 'event',
          type: 'event',
          position: { x: 0, y: 0 },
          data: { id: 'event', label: 'Action', color: 'primary', kind: 'event' },
        },
        entity('root'),
        entity('host'),
        entity('identity'),
        entity('caller'),
        entity('vpc'),
        entity('delegate'),
        entity('service'),
      ];
      const edges: Array<Edge<EdgeViewModel>> = [
        ['group', 'dependsOn'],
        ['group', 'supervises'],
        ['callerRel', 'identity'],
        ['identityRel', 'vpc'],
        ['dependsOn', 'group'],
        ['supervises', 'group'],
        ['owns', 'host'],
        ['owns', 'service'],
        ['owns', 'identity'],
        ['caller', 'callerRel'],
        ['identity', 'identityRel'],
        ['root', 'owns'],
        ['event', 'host'],
        ['event', 'identity'],
        ['root', 'event'],
        ['group', 'delegate'],
        ['identity', 'group'],
      ].map(([source, target]) => ({ id: `${source}-${target}`, source, target }));

      const { nodes: laidOut } = layoutGraph(nodes, edges);
      const position = (id: string) => laidOut.find((n) => n.id === id)!.position;

      expect(position('identity').x).toBe(position('service').x);
      expect(Math.abs(position('identity').y - position('service').y)).toBeGreaterThanOrEqual(
        ENTITY_NODE_TOTAL_HEIGHT
      );
    });
  });
});
