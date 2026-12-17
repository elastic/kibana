/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Base spacing unit. Node centers snap to it. */
export const GRID_SIZE = 8;
export const RANK_SEPARATION = GRID_SIZE * 10;
export const NODE_SEPARATION = GRID_SIZE * 4;
/**
 * Vertical distance between the bottom edge of a side note (a node with `asideOf`) and the top edge
 * of its anchor; the layout also moves a note up in steps of it until it overlaps no other node.
 * A multiple of `GRID_SIZE`.
 */
export const ASIDE_GAP = GRID_SIZE * 5;

/** `zIndex` of the edges `GraphCanvas`'s `highlightedEdgeIds` names: above every other edge, so a crossing edge never hides them. */
export const PATH_EDGE_Z_INDEX = 1;

/** Stroke width, in px, of an edge named by `highlightedEdgeIds`. */
export const PATH_EDGE_STROKE_WIDTH = 3;
