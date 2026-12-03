/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiscoveryFocus, DiscoveryLayout } from '../../types';

/** Parent id of the top-level nodes. It is not a node in the layout. */
export const ROOT_ID = 'root';

export const ROOT_FOCUS: DiscoveryFocus = [];

export const getParentFocus = (focus: DiscoveryFocus): DiscoveryFocus => focus.slice(0, -1);

/** Id of the focused node, or `ROOT_ID` when nothing is focused. */
export const getFocusId = (focus: DiscoveryFocus): string => focus.at(-1) ?? ROOT_ID;

export const focusEqual = (a: DiscoveryFocus, b: DiscoveryFocus): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/** The focus that zooms onto a node: the ids of its ancestors, outermost first, then its own. */
export const getFocusPath = (layout: DiscoveryLayout, nodeId: string): DiscoveryFocus => {
  const node = layout.byId.get(nodeId);
  return node === undefined ? [] : [...getFocusPath(layout, node.parentId), node.id];
};
