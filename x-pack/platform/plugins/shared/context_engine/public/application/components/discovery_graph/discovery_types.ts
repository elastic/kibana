/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiListItem } from '../../../../common/http_api/knowledge_indicators';

export type DiscoveryGroupId = 'fact' | 'entity';

export type DiscoveryFocus =
  | { level: 'root' }
  | { level: 'group'; group: DiscoveryGroupId }
  | { level: 'type'; group: DiscoveryGroupId; type: string };

interface DiscoveryNodeBase {
  id: string;
  label: string;
  cx: number;
  cy: number;
  r: number;
  parent?: DiscoveryNode;
  children: DiscoveryNode[];
}

export type DiscoveryNode =
  | (DiscoveryNodeBase & { kind: 'group'; group: DiscoveryGroupId; count: number })
  | (DiscoveryNodeBase & { kind: 'type'; group: DiscoveryGroupId; type: string; count: number })
  | (DiscoveryNodeBase & { kind: 'kiSlot' })
  | (DiscoveryNodeBase & { kind: 'ki'; ki: KiListItem });

export interface DiscoveryLayout {
  groups: DiscoveryNode[];
  byId: ReadonlyMap<string, DiscoveryNode>;
  worldBounds: { x: number; y: number; width: number; height: number };
}

/** How a node is drawn for the current focus. */
export type DiscoveryVisibility =
  | 'visible'
  | 'container'
  | 'dimmed'
  | 'preview'
  | 'hidden';

export interface DiscoveryReveal {
  focus: DiscoveryFocus;
  kiId: string | undefined;
}