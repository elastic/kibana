/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Node } from '@xyflow/react';
import type { RenderedNode } from '../../types';
import { LEVELS, type LevelId, type NodeShape } from '../levels';

// React Flow requires node data to extend `Record<string, unknown>`.
export interface DiscoveryNodeData extends Record<string, unknown> {
  level: LevelId;
  label: string;
  count?: number;
  r: number;
  isContainer: boolean;
  isSelected: boolean;
  onActivate: (id: string) => void;
}

export type DiscoveryFlowNode = Node<DiscoveryNodeData, NodeShape>;

/** Children are drawn above their parent. */
const LEVEL_Z_INDEX: Record<LevelId, number> = { group: 1, type: 2, ki: 3 };

export const toFlowNode = (
  { node, isContainer, isSelected }: RenderedNode,
  onActivate: (id: string) => void
): DiscoveryFlowNode => {
  const { id, level, cx, cy, r, label, count } = node;
  return {
    id,
    type: LEVELS[level].shape,
    position: { x: cx - r, y: cy - r },
    width: 2 * r,
    height: 2 * r,
    zIndex: LEVEL_Z_INDEX[level],
    focusable: false,
    selectable: false,
    draggable: false,
    data: { level, label, count, r, isContainer, isSelected, onActivate },
  };
};
