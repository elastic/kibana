/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type DiscoveryGroupId = 'fact' | 'entity';

export type DiscoveryFocus =
  | { level: 'root' }
  | { level: 'group'; group: DiscoveryGroupId }
  | { level: 'type'; group: DiscoveryGroupId; type: string };

/** A dot offset from the circle centre, in world units. */
export interface DiscoveryPreviewDot {
  x: number;
  y: number;
  r: number;
}

export interface DiscoveryCircle {
  /** `group:fact`, `type:fact.query` or `ki:<index>:<id>`. */
  id: string;
  kind: 'group' | 'type' | 'ki';
  label: string;
  count?: number;
  /** Centre and radius in world coordinates. */
  cx: number;
  cy: number;
  r: number;
  /** Used for visibility only, not React Flow parenting. */
  parentId?: string;
  /** Decorative dots hinting at the circle's contents; not interactive. */
  previewDots?: DiscoveryPreviewDot[];
}

/** How a circle is drawn for the current focus. */
export type DiscoveryVisibility =
  /** Drawn normally and clickable. */
  | 'visible'
  /** An expanded ancestor: transparent fill, title pinned to the top, children drawn inside. */
  | 'container'
  /** Context only: faint and not clickable. */
  | 'dimmed'
  /** Not shown yet or anymore: fully transparent and not clickable. */
  | 'hidden';
