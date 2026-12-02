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
} from './discovery_types';

const parentType = (node: DiscoveryNode): Extract<DiscoveryNode, { kind: 'type' }> | undefined => {
  const parent = node.parent;
  if (parent === undefined || parent.kind !== 'type') {
    return undefined;
  }
  return parent;
};

export const getNodeVisibility = (node: DiscoveryNode, focus: DiscoveryFocus): DiscoveryVisibility => {
  if (focus.level === 'root') {
    if (node.kind === 'group') {
      return 'visible';
    }
    if (node.kind === 'type') {
      return 'preview';
    }
    return 'hidden';
  }

  if (focus.level === 'group') {
    const focusedGroupId = `group:${focus.group}`;
    if (node.kind === 'group') {
      if (node.id === focusedGroupId) {
        return 'container';
      }
      return 'dimmed';
    }
    if (node.kind === 'type') {
      if (node.group === focus.group) {
        return 'visible';
      }
      return 'hidden';
    }
    if (node.kind === 'kiSlot') {
      const typeNode = parentType(node);
      if (typeNode !== undefined && typeNode.group === focus.group) {
        return 'preview';
      }
      return 'hidden';
    }
    return 'hidden';
  }

  const focusedGroupId = `group:${focus.group}`;
  const focusedTypeId = `type:${focus.type}`;

  if (node.kind === 'group') {
    if (node.id === focusedGroupId) {
      return 'container';
    }
    return 'dimmed';
  }

  if (node.kind === 'type') {
    if (node.id === focusedTypeId) {
      return 'container';
    }
    if (node.group === focus.group) {
      return 'dimmed';
    }
    return 'hidden';
  }

  const typeNode = parentType(node);
  if (typeNode !== undefined && typeNode.id === focusedTypeId) {
    return 'visible';
  }

  return 'hidden';
};

export const getRenderedNodes = (params: {
  layout: DiscoveryLayout;
  focus: DiscoveryFocus;
  slotNodes: readonly DiscoveryNode[];
  kiNodes: readonly DiscoveryNode[];
}): Array<{ node: DiscoveryNode; visibility: DiscoveryVisibility }> => {
  const { layout, focus, slotNodes, kiNodes } = params;
  const rendered: Array<{ node: DiscoveryNode; visibility: DiscoveryVisibility }> = [];

  for (const group of layout.groups) {
    const groupVisibility = getNodeVisibility(group, focus);
    if (groupVisibility !== 'hidden') {
      rendered.push({ node: group, visibility: groupVisibility });
    }
    for (const typeNode of group.children) {
      const typeVisibility = getNodeVisibility(typeNode, focus);
      if (typeVisibility !== 'hidden') {
        rendered.push({ node: typeNode, visibility: typeVisibility });
      }
    }
  }

  const leafNodes = kiNodes.length > 0 ? kiNodes : slotNodes;
  for (const node of leafNodes) {
    const visibility = getNodeVisibility(node, focus);
    if (visibility !== 'hidden') {
      rendered.push({ node, visibility });
    }
  }

  return rendered;
};