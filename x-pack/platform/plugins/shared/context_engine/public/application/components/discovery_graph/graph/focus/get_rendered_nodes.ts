/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  DiscoveryEdge,
  DiscoveryFocus,
  DiscoveryLayout,
  DiscoveryNode,
  KiNode,
  RenderedNode,
} from '../../types';
import { LEVELS } from '../levels';
import { getFocusPath, isShownAtFocus } from './focus';

/** A KI is unrelated when a KI is selected and it is neither that KI nor the target of its edges. */
const isUnrelatedKi = (
  { id, level }: DiscoveryNode,
  selectedKiId: string | undefined,
  edges: readonly DiscoveryEdge[]
): boolean =>
  selectedKiId !== undefined &&
  level === 'ki' &&
  id !== selectedKiId &&
  !edges.some(({ targetId }) => targetId === id);

/** Show nodes whose parent is on the focus path (top-level nodes always qualify). */
export const getRenderedNodes = ({
  layout,
  kiNodes,
  focus,
  selectedKiId,
  edges = [],
}: {
  layout: DiscoveryLayout;
  kiNodes: readonly KiNode[];
  focus: DiscoveryFocus;
  selectedKiId?: string;
  edges?: readonly DiscoveryEdge[];
}): RenderedNode[] => {
  const path = getFocusPath(layout, focus);
  const pathIds = new Set(path.map(({ id }) => id));

  return (
    [...layout.nodes, ...kiNodes]
      // KIs load only for the focused type, so only groups and types are filtered by path.
      .filter((node) => isShownAtFocus(node, pathIds))
      .map((node) => {
        const isSelected = node.id === focus || node.id === selectedKiId;
        const { depth, isLabeledWhenFocused } = LEVELS[node.level];
        const isLabelVisible = depth === path.length || (isSelected && isLabeledWhenFocused);
        const isDimmed =
          (focus !== undefined && !pathIds.has(node.id) && node.parentId !== focus) ||
          isUnrelatedKi(node, selectedKiId, edges);
        return {
          node,
          isContainer: pathIds.has(node.id),
          isSelected,
          isDimmed,
          isLabelVisible,
        };
      })
  );
};
