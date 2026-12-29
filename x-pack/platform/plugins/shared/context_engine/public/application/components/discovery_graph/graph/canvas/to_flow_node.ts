/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Node } from '@xyflow/react';
import { getBoundingBoxOrigin } from '../../helpers';
import type { RenderedNode } from '../../types';
import { LEVELS, RELATED_KI_Z_INDEX, type GroupId, type LevelId, type NodeShape } from '../levels';

// React Flow requires node data to extend `Record<string, unknown>`.
export interface DiscoveryNodeData extends Record<string, unknown> {
  level: LevelId;
  groupId: GroupId;
  label: string;
  count?: number;
  r: number;
  dotR?: number;
  isContainer: boolean;
  isDimmed: boolean;
  isLabelVisible: boolean;
}

export type DiscoveryFlowNode = Node<DiscoveryNodeData, NodeShape>;

export const toFlowNode = ({
  node,
  isContainer,
  isSelected,
  isDimmed,
  isLabelVisible,
}: RenderedNode): DiscoveryFlowNode => {
  const { id, level, groupId, cx, cy, r, label, count } = node;
  const dotR = node.level === 'ki' ? node.dotR : undefined;
  const diameter = 2 * r;
  return {
    id,
    type: LEVELS[level].shape,
    // The layout gives the circle centre; React Flow wants the top-left corner.
    position: getBoundingBoxOrigin({ cx, cy, r }),
    width: diameter,
    height: diameter,
    zIndex: level === 'ki' && !isDimmed ? RELATED_KI_Z_INDEX : LEVELS[level].depth,
    focusable: false,
    selectable: false,
    draggable: false,
    // The square wrapper must not catch clicks; the node shapes opt back in.
    style: { pointerEvents: 'none' },
    // The app's drill-down focus; React Flow's own selection is never applied.
    selected: isSelected,
    data: { level, groupId, label, count, r, dotR, isContainer, isDimmed, isLabelVisible },
  };
};
