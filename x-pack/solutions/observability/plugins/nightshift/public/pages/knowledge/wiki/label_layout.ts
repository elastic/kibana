/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Which map labels to draw. Pure, so the rule is testable: below a zoom threshold only the labels
 * that must show (the selected or hovered node) are drawn; above it, labels are placed biggest
 * first and any whose box would overlap an already placed one is skipped.
 */

export interface LabelCandidate {
  id: string;
  /** Where the label's text is centred, in screen pixels. */
  x: number;
  y: number;
  /** The text, to estimate its width. */
  text: string;
  fontPx: number;
  /** Bigger is placed first: a group's size, a team before a service. */
  priority: number;
  /** Always drawn (selected, hovered, matched), and it takes its place before the others. */
  force?: boolean;
}

/** Labels are not drawn below this zoom unless forced: they could not be read. */
export const MIN_LABEL_ZOOM = 0.45;

const CHAR_WIDTH = 0.56;
const LINE_HEIGHT = 1.25;
const PADDING_PX = 3;

const boxOf = (label: LabelCandidate) => {
  const width = label.text.length * label.fontPx * CHAR_WIDTH + PADDING_PX * 2;
  const height = label.fontPx * LINE_HEIGHT + PADDING_PX * 2;
  return {
    left: label.x - width / 2,
    right: label.x + width / 2,
    top: label.y - height / 2,
    bottom: label.y + height / 2,
  };
};

const overlaps = (a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** The ids of the labels to draw at this zoom. */
export const visibleLabels = (candidates: readonly LabelCandidate[], zoom: number): Set<string> => {
  const placed: Array<ReturnType<typeof boxOf>> = [];
  const shown = new Set<string>();
  const ordered = [...candidates].sort(
    (a, b) => Number(Boolean(b.force)) - Number(Boolean(a.force)) || b.priority - a.priority
  );
  for (const label of ordered) {
    if (!label.force && zoom < MIN_LABEL_ZOOM) {
      continue;
    }
    const box = boxOf(label);
    if (!label.force && placed.some((other) => overlaps(box, other))) {
      continue;
    }
    placed.push(box);
    shown.add(label.id);
  }
  return shown;
};

/** Edge labels are never drawn below this zoom unless the edge is lit: there is no room for them. */
export const EDGE_LABEL_ZOOM = 1.25;

export interface EdgeLabelCandidate extends Omit<LabelCandidate, 'priority' | 'force'> {
  /** The edge touches the hovered or selected node. */
  lit: boolean;
}

/**
 * Which edge labels to draw. Never all at once: an edge touching the hovered or selected node
 * always shows its label; the rest only when zoomed in past EDGE_LABEL_ZOOM, and then only those
 * whose box clears every label already placed (lit ones first).
 */
export const visibleEdgeLabels = (
  candidates: readonly EdgeLabelCandidate[],
  zoom: number
): Set<string> => {
  const eligible = candidates.filter((candidate) => candidate.lit || zoom >= EDGE_LABEL_ZOOM);
  return visibleLabels(
    eligible.map((candidate) => ({
      ...candidate,
      priority: candidate.lit ? 1 : 0,
      force: candidate.lit,
    })),
    Math.max(zoom, MIN_LABEL_ZOOM)
  );
};
