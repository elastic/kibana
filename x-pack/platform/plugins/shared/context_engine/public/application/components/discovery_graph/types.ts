/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LevelId } from './graph/levels';

/**
 * Node ids from the outermost level down to the focused node. `[]` is the whole graph.
 * Example: `['group:fact', 'type:fact.person']`.
 */
export type DiscoveryFocus = readonly string[];

export interface DiscoveryNode {
  id: string;
  level: LevelId;
  /** What the node was built from: group id, KI type, or `<index>:<id>` for a KI. */
  key: string;
  label: string;
  count?: number;
  /** `ROOT_ID` for top-level nodes. */
  parentId: string;
  /** Circle centre and radius, in world units. */
  cx: number;
  cy: number;
  r: number;
}

export interface WorldBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DiscoveryLayout {
  /** Groups and types, flat. KIs are packed on demand and are not part of the layout. */
  nodes: readonly DiscoveryNode[];
  byId: ReadonlyMap<string, DiscoveryNode>;
  worldBounds: WorldBounds;
}

/** How a node is drawn for the current focus. */
export type DiscoveryVisibility = 'visible' | 'container' | 'dimmed' | 'hidden';

export interface RenderedNode {
  node: DiscoveryNode;
  visibility: DiscoveryVisibility;
}
