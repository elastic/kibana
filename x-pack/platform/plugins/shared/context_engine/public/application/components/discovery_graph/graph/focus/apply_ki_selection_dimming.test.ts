/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiscoveryEdge, GroupNode, KiNode, RenderedNode, TypeNode } from '../../types';
import { applyKiSelectionDimming } from './apply_ki_selection_dimming';

const typeNode: TypeNode = {
  id: 'type:playbook',
  level: 'type',
  groupId: 'fact',
  key: 'playbook',
  label: 'Playbook',
  count: 2,
  parentId: 'group:facts',
  cx: 100,
  cy: 200,
  r: 50,
};

const groupNode: GroupNode = {
  id: 'group:facts',
  level: 'group',
  groupId: 'fact',
  key: 'facts',
  label: 'Facts',
  count: 10,
  cx: 0,
  cy: 0,
  r: 100,
};

const ki = (id: string): KiNode => ({
  id,
  level: 'ki',
  groupId: 'fact',
  key: `${id}-key`,
  label: id,
  parentId: typeNode.id,
  cx: 10,
  cy: 20,
  r: 15,
  dotR: 3,
  ki: { id: `${id}-doc`, index: 'idx' },
});

const renderedKi = (node: KiNode, isDimmed = false): RenderedNode => ({
  node,
  isContainer: false,
  isSelected: false,
  isDimmed,
  isLabelVisible: true,
});

const renderedType = (isDimmed: boolean): RenderedNode => ({
  node: typeNode,
  isContainer: false,
  isSelected: false,
  isDimmed,
  isLabelVisible: true,
});

const renderedGroup = (): RenderedNode => ({
  node: groupNode,
  isContainer: true,
  isSelected: true,
  isDimmed: false,
  isLabelVisible: false,
});

const sourceKi = ki('ki:source');
const connectedKi = ki('ki:connected');
const unrelatedKi = ki('ki:unrelated');

const threeKiNodes: RenderedNode[] = [
  renderedKi(sourceKi),
  renderedKi(connectedKi),
  renderedKi(unrelatedKi),
];

const edgeTo = (kiNodeId: string): DiscoveryEdge => ({
  id: 'edge-1',
  sourceId: sourceKi.id,
  targetId: kiNodeId,
  targetGroupId: 'fact',
  label: 'Ref',
  relation: 'about',
  count: 1,
  destination: { focusId: typeNode.id, kiNodeId },
});

describe('applyKiSelectionDimming', () => {
  it('returns the same reference when nothing is selected', () => {
    const renderedNodes = threeKiNodes;

    const result = applyKiSelectionDimming({
      renderedNodes,
      edges: [edgeTo(connectedKi.id)],
      selectedKiId: undefined,
    });

    expect(result).toBe(renderedNodes);
    expect(result.every(({ isDimmed }) => !isDimmed)).toBe(true);
  });

  it('dims unrelated KIs but keeps the selection and edge targets bright', () => {
    const result = applyKiSelectionDimming({
      renderedNodes: threeKiNodes,
      edges: [edgeTo(connectedKi.id)],
      selectedKiId: sourceKi.id,
    });

    const byId = new Map(result.map((entry) => [entry.node.id, entry]));

    expect(byId.get(sourceKi.id)?.isDimmed).toBe(false);
    expect(byId.get(connectedKi.id)?.isDimmed).toBe(false);
    expect(byId.get(unrelatedKi.id)?.isDimmed).toBe(true);
  });

  it('does not change non-KI nodes', () => {
    const typeEntry = renderedType(true);
    const groupEntry = renderedGroup();
    const renderedNodes: RenderedNode[] = [groupEntry, typeEntry, ...threeKiNodes];

    const result = applyKiSelectionDimming({
      renderedNodes,
      edges: [],
      selectedKiId: sourceKi.id,
    });

    expect(result[0]).toBe(groupEntry);
    expect(result[1]).toBe(typeEntry);
    expect(result[1].isDimmed).toBe(true);
  });

  it('still dims other KIs when an edge points at a KI not on the canvas', () => {
    const result = applyKiSelectionDimming({
      renderedNodes: threeKiNodes,
      edges: [edgeTo('ki:missing')],
      selectedKiId: sourceKi.id,
    });

    expect(result.find(({ node }) => node.id === sourceKi.id)?.isDimmed).toBe(false);
    expect(result.find(({ node }) => node.id === connectedKi.id)?.isDimmed).toBe(true);
    expect(result.find(({ node }) => node.id === unrelatedKi.id)?.isDimmed).toBe(true);
  });
});
