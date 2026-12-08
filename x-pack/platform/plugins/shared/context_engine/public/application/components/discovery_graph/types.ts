/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LevelId } from './graph/levels';

/** Id of the focused group or type node. `undefined` is the whole graph. */
export type DiscoveryFocus = string | undefined;

export interface DiscoveryNode {
  id: string;
  level: LevelId;
  /** What the node was built from: group id, KI type, or `<index>:<id>` for a KI. */
  key: string;
  label: string;
  count?: number;
  /** `undefined` for top-level nodes. */
  parentId?: string;
  /** Circle centre and radius, in world units. */
  cx: number;
  cy: number;
  r: number;
}

export interface DiscoveryLayout {
  /** Groups and types, flat. KIs are packed on demand and are not part of the layout. */
  nodes: readonly DiscoveryNode[];
  byId: ReadonlyMap<string, DiscoveryNode>;
}

export interface RenderedNode {
  node: DiscoveryNode;
  /** On the focus path: it holds the children being shown, so it has no label or click. */
  isContainer: boolean;
  /** The focused node. */
  isSelected: boolean;
}
