/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface CanvasNode<T extends Record<string, unknown> = Record<string, unknown>> {
  id: string;
  /** Key into the `nodeTypes` map passed to `GraphCanvas`. */
  type: string;
  data: T;
}

export type CanvasEdgeState = 'completed' | 'pending' | 'skipped';

export interface CanvasEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  state?: CanvasEdgeState;
  /** Draws the arrowhead at the target end. Defaults to true. */
  showArrow?: boolean;
}

export interface CanvasNodeSize {
  width: number;
  height: number;
}

export type CanvasDirection = 'LR' | 'TB';
