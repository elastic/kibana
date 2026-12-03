/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  DiscoveryFocus,
  DiscoveryLayout,
  DiscoveryNode,
  DiscoveryVisibility,
  RenderedNode,
} from '../../types';
import { ROOT_ID } from './focus';

/**
 * On the focus path → container; direct child of the deepest focus → visible;
 * other descendant of a path node → dimmed; everything else → hidden.
 */
export const getVisibility = (node: DiscoveryNode, focus: DiscoveryFocus): DiscoveryVisibility => {
  if (focus.includes(node.id)) {
    return 'container';
  }
  const parentDepth = [ROOT_ID, ...focus].indexOf(node.parentId);
  if (parentDepth === -1) {
    return 'hidden';
  }
  if (parentDepth === focus.length) {
    return 'visible';
  }
  return 'dimmed';
};

export const getRenderedNodes = (params: {
  layout: DiscoveryLayout;
  kiNodes: readonly DiscoveryNode[];
  focus: DiscoveryFocus;
}): RenderedNode[] => {
  const { layout, kiNodes, focus } = params;
  return [...layout.nodes, ...kiNodes]
    .map((node) => ({ node, visibility: getVisibility(node, focus) }))
    .filter(({ visibility }) => visibility !== 'hidden');
};
