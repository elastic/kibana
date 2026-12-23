/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** What kind of place sessions went through, which gives a card and the links that leave it their color. */
export type JourneyNodeType = 'page' | 'click' | 'action';

/** Something a node's sessions ran into far more than usual, which its card calls out. */
export interface JourneyNodeBadge {
  /** Unique among the badges of its node. */
  id: string;
  iconType: string;
  /** Short, e.g. `21%`. */
  label: string;
  /** What it means, in a sentence. */
  tooltip: string;
}

/** A place sessions went through, such as a page, a click or an action. */
export interface JourneyNode {
  /** Unique among the nodes of its column: a page can be in a column before the step and one after it. */
  id: string;
  /** `page` when left out. */
  type?: JourneyNodeType;
  /** What the node is, in words, e.g. `Viewed page`. */
  kind: string;
  label: string;
  /** How many sessions went through it. */
  value: number;
  /** Stands for the nodes of its column that were left out, e.g. `4 more events`. */
  isOther?: boolean;
  /** Stands for the sessions that ended before this step, or started after it. */
  boundary?: 'exit' | 'entry';
  /**
   * Stands for the sessions the chart stops showing here: those that went on past its last step (or
   * came from before its first), or those whose steps past here were not read.
   */
  limit?: 'continues' | 'cutOff';
  /** Never a button, even on a chart whose cards are: clicking it would do nothing. */
  isStatic?: boolean;
  /** What its sessions ran into far more than usual, the most first. */
  badges?: readonly JourneyNodeBadge[];
  /** How its share of the column changed against an earlier time range, when it is compared. */
  change?: JourneyNodeChange;
}

/** A change in a node's share of its column, e.g. `▲ 6.4 pp`, and what it means. */
export interface JourneyNodeChange {
  label: string;
  /** `danger` for a change for the worse, such as more sessions ending, else `subdued`. */
  color: 'danger' | 'success' | 'subdued';
  /** The share before, in words. */
  tooltip: string;
}

/** The nodes that are the same number of steps away from the step the journey is about. */
export interface JourneyColumn {
  /** Unique among the columns. */
  id: string;
  /** The column of the step the journey is about, which is made to stand out from the ones around it. */
  isAnchor?: boolean;
  /** E.g. `2 steps before`. */
  title: string;
  /** The sessions that have a node in the column. */
  value: number;
  /** In the order they are shown, from the top. */
  nodes: readonly JourneyNode[];
}

/** Sessions that went from a node to a node of a column after its own. */
export interface JourneyLink {
  /** The id of the column of `source`. */
  sourceColumn: string;
  /** The id of a node of `sourceColumn`. */
  source: string;
  /** The id of the column of `target`. */
  targetColumn: string;
  /** The id of a node of `targetColumn`. */
  target: string;
  value: number;
}

export interface JourneyRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where a link meets a node, in the coordinates of the node: a block as thick as the link. */
export interface JourneyHandle {
  linkId: string;
  y: number;
  height: number;
}

export interface JourneyNodeLayout {
  /** Tells the node from every other of the chart, see `getNodeKey`. */
  key: string;
  node: JourneyNode;
  columnIndex: number;
  /** In the coordinates of the chart. */
  rect: JourneyRect;
  /** Where the links that leave the node start, from the top. */
  outgoing: JourneyHandle[];
  /** Where the links that reach the node end, from the top. */
  incoming: JourneyHandle[];
}

export interface JourneyLinkLayout {
  id: string;
  /** The key of the node the link leaves. */
  source: string;
  /** The key of the node the link reaches. */
  target: string;
  value: number;
  /** As thick as the links of a node that every session went through are on its card. */
  thickness: number;
}

export interface JourneyColumnLayout {
  column: JourneyColumn;
  index: number;
  /** The title of the column and its sessions, above its nodes. */
  header: JourneyRect;
}

export interface JourneyLayout {
  width: number;
  height: number;
  columns: JourneyColumnLayout[];
  nodes: JourneyNodeLayout[];
  links: JourneyLinkLayout[];
}

export const CARD_WIDTH = 260;
export const CARD_HEIGHT = 104;
/** Between two columns: where the links run. */
export const COLUMN_GAP = 180;
export const ROW_GAP = 24;
export const HEADER_HEIGHT = 48;
const HEADER_GAP = 16;
/** Between the top of a card and the first link that leaves or reaches it. */
const HANDLE_PADDING = 12;
/** The thinnest link, so that it can still be seen. */
const MIN_THICKNESS = 2;

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * What tells a node from every other node of the chart: the id of a node is only unique in its column,
 * and the same page can be in more than one. The index comes first so that no id can run into it.
 */
export const getNodeKey = (columnIndex: number, nodeId: string): string =>
  `${columnIndex}:${nodeId}`;

/** The id of the link between two nodes, by their keys. */
export const getLinkId = (sourceKey: string, targetKey: string): string =>
  `${sourceKey}->${targetKey}`;

/**
 * Puts the columns side by side and their nodes in rows, as cards of one size, and works out where
 * each link leaves and reaches a card. The links of a card are stacked on it, in the order of the
 * rows they go to or come from, so they cross as little as they can without moving the cards. All
 * links share one scale: the thickest, which is that of every session of the biggest node, fills its
 * card, so thicker is always more sessions.
 *
 * A link is dropped when one of its nodes is not in its column, when it does not go forward, or when
 * nobody took it.
 */
export const computeJourneyLayout = (
  columns: readonly JourneyColumn[],
  links: readonly JourneyLink[]
): JourneyLayout => {
  const nodeLayouts = new Map<string, JourneyNodeLayout>();
  const columnIndexById = new Map<string, number>();
  columns.forEach((column, columnIndex) => {
    if (!columnIndexById.has(column.id)) {
      columnIndexById.set(column.id, columnIndex);
    }
    column.nodes.forEach((node, row) => {
      const key = getNodeKey(columnIndex, node.id);
      nodeLayouts.set(key, {
        key,
        node,
        columnIndex,
        rect: {
          x: columnIndex * (CARD_WIDTH + COLUMN_GAP),
          y: HEADER_HEIGHT + HEADER_GAP + row * (CARD_HEIGHT + ROW_GAP),
          width: CARD_WIDTH,
          height: CARD_HEIGHT,
        },
        outgoing: [],
        incoming: [],
      });
    });
  });

  const maxValue = Math.max(0, ...Array.from(nodeLayouts.values(), ({ node }) => node.value));
  const scale = maxValue > 0 ? (CARD_HEIGHT - 2 * HANDLE_PADDING) / maxValue : 0;

  const nodeKeyOf = (columnId: string, nodeId: string) => {
    const columnIndex = columnIndexById.get(columnId);
    return columnIndex === undefined ? undefined : getNodeKey(columnIndex, nodeId);
  };

  const validLinks: JourneyLinkLayout[] = links.flatMap((link) => {
    const sourceKey = nodeKeyOf(link.sourceColumn, link.source);
    const targetKey = nodeKeyOf(link.targetColumn, link.target);
    const source = sourceKey === undefined ? undefined : nodeLayouts.get(sourceKey);
    const target = targetKey === undefined ? undefined : nodeLayouts.get(targetKey);
    if (
      !sourceKey ||
      !targetKey ||
      !source ||
      !target ||
      source.columnIndex >= target.columnIndex
    ) {
      return [];
    }
    const value = Number.isFinite(link.value) ? link.value : 0;
    if (value <= 0) {
      return [];
    }
    return [
      {
        id: getLinkId(sourceKey, targetKey),
        source: sourceKey,
        target: targetKey,
        value,
        thickness: round(Math.max(MIN_THICKNESS, value * scale)),
      },
    ];
  });

  /** Stacks the links of one side of a card, from the top, centered on the card. */
  const stack = (side: 'outgoing' | 'incoming', nodeKey: string, otherEnd: 'target' | 'source') => {
    const layout = nodeLayouts.get(nodeKey);
    if (!layout) {
      return;
    }
    const own = side === 'outgoing' ? 'source' : 'target';
    const ofNode = validLinks
      .filter((link) => link[own] === nodeKey)
      .sort((a, b) => {
        const rowOf = (link: JourneyLinkLayout) => {
          const other = nodeLayouts.get(link[otherEnd]);
          return other ? other.rect.y : 0;
        };
        const columnOf = (link: JourneyLinkLayout) =>
          nodeLayouts.get(link[otherEnd])?.columnIndex ?? 0;
        return rowOf(a) - rowOf(b) || columnOf(a) - columnOf(b);
      });
    const total = ofNode.reduce((sum, { thickness }) => sum + thickness, 0);
    let y = Math.max(0, (CARD_HEIGHT - total) / 2);
    layout[side] = ofNode.map(({ id, thickness }) => {
      const handle: JourneyHandle = { linkId: id, y: round(y), height: thickness };
      y += thickness;
      return handle;
    });
  };
  nodeLayouts.forEach((_, nodeKey) => {
    stack('outgoing', nodeKey, 'target');
    stack('incoming', nodeKey, 'source');
  });

  const rowCount = Math.max(0, ...columns.map(({ nodes }) => nodes.length));
  return {
    width: columns.length > 0 ? columns.length * CARD_WIDTH + (columns.length - 1) * COLUMN_GAP : 0,
    height:
      columns.length > 0
        ? HEADER_HEIGHT + HEADER_GAP + rowCount * CARD_HEIGHT + Math.max(0, rowCount - 1) * ROW_GAP
        : 0,
    columns: columns.map((column, index) => ({
      column,
      index,
      header: {
        x: index * (CARD_WIDTH + COLUMN_GAP),
        y: 0,
        width: CARD_WIDTH,
        height: HEADER_HEIGHT,
      },
    })),
    nodes: Array.from(nodeLayouts.values()),
    links: validLinks,
  };
};
