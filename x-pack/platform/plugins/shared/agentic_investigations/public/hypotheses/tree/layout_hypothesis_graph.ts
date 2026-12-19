/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  HypothesisGraph,
  HypothesisGraphNode,
  HypothesisTreeNodeData,
  HypothesisTreeNodeKind,
} from './build_hypothesis_graph';

/** Edge-to-edge vertical gap between every row; it is also the connector budget. */
export const HYPOTHESIS_TREE_ROW_GAP = 56;
/** Edge-to-edge gap between sibling hypothesis cards. */
export const HYPOTHESIS_TREE_SIBLING_GAP = 24;

/** Card widths; `undefined` for chips, which hug their content. */
const HYPOTHESIS_TREE_NODE_WIDTH: Record<HypothesisTreeNodeKind, number | undefined> = {
  trigger: 320,
  hypotheses: undefined,
  hypothesis: 296,
  moreHypotheses: undefined,
  conclusion: 520,
  actions: 320,
};

/**
 * Several alerts have no single title to show, so their trigger is a header-only chip. A mix with
 * other subjects keeps the card, so its "+N more" shows they are there.
 */
export const isHeaderOnlyTrigger = (data: HypothesisTreeNodeData): boolean =>
  data.kind === 'trigger' &&
  data.subjects.length > 1 &&
  data.subjects.every(({ type }) => type === 'alert');

/** A node's fixed width, or `undefined` for a chip that hugs its content. */
export const getHypothesisTreeNodeWidth = (data: HypothesisTreeNodeData): number | undefined =>
  isHeaderOnlyTrigger(data) ? undefined : HYPOTHESIS_TREE_NODE_WIDTH[data.kind];

/** Used until the rendered node has been measured. Hypothesis cards render at exactly this size. */
export const HYPOTHESIS_TREE_ESTIMATED_NODE_SIZE: Record<
  HypothesisTreeNodeKind,
  { width: number; height: number }
> = {
  trigger: { width: 320, height: 120 },
  hypotheses: { width: 160, height: 58 },
  hypothesis: { width: 296, height: 134 },
  moreHypotheses: { width: 130, height: 58 },
  conclusion: { width: 520, height: 170 },
  actions: { width: 320, height: 220 },
};

export interface NodeSize {
  width: number;
  height: number;
}

export interface PositionedHypothesisGraphNode extends HypothesisGraphNode {
  position: { x: number; y: number };
  width: number;
  height: number;
}

const ROWS: ReadonlyArray<readonly HypothesisTreeNodeKind[]> = [
  ['trigger'],
  ['hypotheses'],
  ['hypothesis', 'moreHypotheses'],
  ['conclusion'],
  ['actions'],
];

/**
 * Lays the tree out in rows on one centred spine: Trigger, Hypotheses chip, the hypothesis row,
 * Conclusion and Actions share the same centre, and the hypothesis row is packed edge-to-edge and
 * centred on it. Each row starts `HYPOTHESIS_TREE_ROW_GAP` below the tallest node of the previous
 * one, and a node shorter than the row sits on its middle.
 */
export const layoutHypothesisGraph = (
  { nodes }: HypothesisGraph,
  measuredSizes: Readonly<Record<string, NodeSize>> = {}
): PositionedHypothesisGraphNode[] => {
  const getSize = ({ id, data }: HypothesisGraphNode): NodeSize => {
    const estimated = HYPOTHESIS_TREE_ESTIMATED_NODE_SIZE[data.kind];
    const measured = measuredSizes[id];
    return {
      width: getHypothesisTreeNodeWidth(data) ?? measured?.width ?? estimated.width,
      height: measured?.height ?? estimated.height,
    };
  };

  const positioned: PositionedHypothesisGraphNode[] = [];
  let rowTop = 0;

  ROWS.forEach((kinds) => {
    const row = nodes.filter(({ data }) => kinds.includes(data.kind));
    if (row.length === 0) {
      return;
    }

    const sizes = row.map(getSize);
    const rowWidth =
      sizes.reduce((total, { width }) => total + width, 0) +
      (row.length - 1) * HYPOTHESIS_TREE_SIBLING_GAP;
    const rowHeight = Math.max(...sizes.map(({ height }) => height));
    let left = -rowWidth / 2;

    row.forEach((node, index) => {
      const { width, height } = sizes[index];
      positioned.push({
        ...node,
        width,
        height,
        position: { x: left, y: rowTop + (rowHeight - height) / 2 },
      });
      left += width + HYPOTHESIS_TREE_SIBLING_GAP;
    });

    rowTop += rowHeight + HYPOTHESIS_TREE_ROW_GAP;
  });

  return positioned;
};
