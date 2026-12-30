/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiscoveryFocus, DiscoveryLayout, DiscoveryNode } from '../../types';

/** The focused node and its ancestors, outermost first. Empty for the whole graph. */
export const getFocusPath = (layout: DiscoveryLayout, focus: DiscoveryFocus): DiscoveryNode[] => {
  const node = focus === undefined ? undefined : layout.byId.get(focus);
  if (node === undefined) {
    return [];
  }
  return [...getFocusPath(layout, node.parentId), node];
};

/** Whether the node is drawn: it is top-level, or its parent is on the focus path. */
export const isShownAtFocus = (
  { parentId }: DiscoveryNode,
  focusPathIds: ReadonlySet<string>
): boolean => parentId === undefined || focusPathIds.has(parentId);

/** Whether moving from `focus` to `next` goes back up the focus path (or to the whole graph). */
export const isZoomingOut = (
  layout: DiscoveryLayout,
  focus: DiscoveryFocus,
  next: DiscoveryFocus
): boolean =>
  focus !== undefined &&
  (next === undefined || getFocusPath(layout, focus).some(({ id }) => id === next));
