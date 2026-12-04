/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiscoveryFocus, DiscoveryLayout, DiscoveryNode, RenderedNode } from '../../types';
import { getFocusPath } from './focus';

/** Show nodes whose parent is on the focus path (top-level nodes always qualify). */
export const getRenderedNodes = ({
  layout,
  kiNodes,
  focus,
}: {
  layout: DiscoveryLayout;
  kiNodes: readonly DiscoveryNode[];
  focus: DiscoveryFocus;
}): RenderedNode[] => {
  const path = getFocusPath(layout, focus);
  const pathIds = new Set(path.map(({ id }) => id));

  return [...layout.nodes, ...kiNodes]
    // This filter only applies to Groups and types because the KI documents are only fetched when the type is focused. 
    .filter(({ parentId }) => parentId === undefined || pathIds.has(parentId))
    .map((node) => ({
      node,
      isContainer: pathIds.has(node.id),
      isSelected: node.id === focus,
    }));
};
