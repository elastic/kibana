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
  /**
   * Id of the node this one is a side note of: the layout places it above that node, outside the
   * dagre layout (it takes no rank and moves no other node), and the edge from that node to this one
   * is drawn as a short dotted line. The edge joining a note to its anchor must run from the anchor
   * (source) to the note (target): an edge in the other direction is not drawn as a note edge.
   * Ignored when that node is absent or itself carries an `asideOf`; the node is then laid out like
   * any other.
   */
  asideOf?: string;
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

/** A place the view can jump to: the canvas fits its `nodeIds` when it is the next one in the cycle. */
export interface CanvasFocusTarget {
  /** Identifies the target: the cycle starts over when the ids of the targets change. */
  id: string;
  /** Names the target in the tooltip of the button and in the announcement of the jump. */
  label: string;
  /** Ids of the nodes to fit; those that are not in the graph are ignored. */
  nodeIds: string[];
}
