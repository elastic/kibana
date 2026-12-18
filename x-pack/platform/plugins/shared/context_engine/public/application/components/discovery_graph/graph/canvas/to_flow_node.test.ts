/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBoundingBoxOrigin } from '../../helpers';
import type { GroupNode, KiNode, RenderedNode, TypeNode } from '../../types';
import { LEVELS, RELATED_KI_Z_INDEX } from '../levels';
import { toFlowNode } from './to_flow_node';

const groupNode: GroupNode = {
  id: 'group:fact',
  level: 'group',
  groupId: 'fact',
  key: 'fact',
  label: 'Facts',
  count: 10,
  cx: 500,
  cy: 600,
  r: 120,
};

const typeNode: TypeNode = {
  id: 'type:fact.query',
  level: 'type',
  groupId: 'fact',
  key: 'fact.query',
  label: 'Query',
  count: 4,
  parentId: 'group:fact',
  cx: 200,
  cy: 300,
  r: 40,
};

const kiNode: KiNode = {
  id: 'ki:idx:ki-1',
  level: 'ki',
  groupId: 'fact',
  key: 'idx:ki-1',
  label: 'KI title',
  parentId: 'type:fact.query',
  cx: 80,
  cy: 90,
  r: 15,
  dotR: 3,
  ki: { id: 'ki-1', index: 'idx' },
};

describe('toFlowNode', () => {
  it('maps a group node to a circle flow node with layout and interaction flags', () => {
    const rendered: RenderedNode = {
      node: groupNode,
      isContainer: true,
      isSelected: true,
      isDimmed: false,
      isLabelVisible: false,
    };

    const flow = toFlowNode(rendered);
    const diameter = 2 * groupNode.r;

    expect(flow).toEqual({
      id: groupNode.id,
      type: 'circle',
      position: getBoundingBoxOrigin(groupNode),
      width: diameter,
      height: diameter,
      zIndex: LEVELS.group.depth,
      focusable: false,
      selectable: false,
      draggable: false,
      style: { pointerEvents: 'none' },
      selected: true,
      data: {
        level: 'group',
        groupId: 'fact',
        label: groupNode.label,
        count: groupNode.count,
        r: groupNode.r,
        dotR: undefined,
        isContainer: true,
        isDimmed: false,
        isLabelVisible: false,
      },
    });
  });

  it('maps a type node to a diamond flow node with layout and interaction flags', () => {
    const rendered: RenderedNode = {
      node: typeNode,
      isContainer: false,
      isSelected: false,
      isDimmed: true,
      isLabelVisible: true,
    };

    const flow = toFlowNode(rendered);
    const diameter = 2 * typeNode.r;

    expect(flow).toEqual({
      id: typeNode.id,
      type: 'diamond',
      position: getBoundingBoxOrigin(typeNode),
      width: diameter,
      height: diameter,
      zIndex: LEVELS.type.depth,
      focusable: false,
      selectable: false,
      draggable: false,
      style: { pointerEvents: 'none' },
      selected: false,
      data: {
        level: 'type',
        groupId: 'fact',
        label: typeNode.label,
        count: typeNode.count,
        r: typeNode.r,
        dotR: undefined,
        isContainer: false,
        isDimmed: true,
        isLabelVisible: true,
      },
    });
  });

  it('maps a KI node to a dot flow node and mirrors isSelected', () => {
    const rendered: RenderedNode = {
      node: kiNode,
      isContainer: false,
      isSelected: false,
      isDimmed: false,
      isLabelVisible: true,
    };

    const flow = toFlowNode(rendered);

    expect(flow.type).toBe(LEVELS.ki.shape);
    expect(flow.selected).toBe(false);
    expect(flow.data).toEqual({
      level: 'ki',
      groupId: 'fact',
      label: kiNode.label,
      count: undefined,
      r: kiNode.r,
      dotR: kiNode.dotR,
      isContainer: false,
      isDimmed: false,
      isLabelVisible: true,
    });
    expect(flow.position).toEqual(getBoundingBoxOrigin(kiNode));
    expect(flow.width).toBe(2 * kiNode.r);
    expect(flow.height).toBe(2 * kiNode.r);
  });

  it('assigns RELATED_KI_Z_INDEX to a non-dimmed KI node', () => {
    const flow = toFlowNode({
      node: kiNode,
      isContainer: false,
      isSelected: false,
      isDimmed: false,
      isLabelVisible: true,
    });

    expect(flow.zIndex).toBe(RELATED_KI_Z_INDEX);
  });

  it('keeps LEVELS.ki.depth zIndex when a KI node is dimmed', () => {
    const flow = toFlowNode({
      node: kiNode,
      isContainer: false,
      isSelected: false,
      isDimmed: true,
      isLabelVisible: true,
    });

    expect(flow.zIndex).toBe(LEVELS.ki.depth);
  });
});
