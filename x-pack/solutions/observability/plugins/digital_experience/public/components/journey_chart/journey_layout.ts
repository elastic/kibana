/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** What kind of place sessions went through, which gives a card and the links that leave it their color. */
export type JourneyNodeType = 'page' | 'click' | 'action';

/** A place sessions went through, such as a page, a click or an action. */
export interface JourneyNode {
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
}

/** The nodes that are the same number of steps away from the step the journey is about. */
export interface JourneyColumn {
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
  source: string;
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
  source: string;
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

export const getLinkId = ({ source, target }: Pick<JourneyLink, 'source' | 'target'>): string =>
  `${source}->${target}`;

/**
 * Puts the columns side by side and their nodes in rows, as cards of one size, and works out where
 * each link leaves and reaches a card. The links of a card are stacked on it, in the order of the
 * rows they go to or come from, so they cross as little as they can without moving the cards. All
 * links share one scale: the thickest, which is that of every session of the biggest node, fills its
 * card, so thicker is always more sessions.
 *
 * A link is dropped when one of its nodes is not in the chart, when it does not go forward, or when
 * nobody took it.
 */
export const computeJourneyLayout = (
  columns: readonly JourneyColumn[],
  links: readonly JourneyLink[]
): JourneyLayout => {
  const nodeLayouts = new Map<string, JourneyNodeLayout>();
  columns.forEach((column, columnIndex) => {
    column.nodes.forEach((node, row) => {
      nodeLayouts.set(node.id, {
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

  const validLinks: JourneyLinkLayout[] = links.flatMap((link) => {
    const source = nodeLayouts.get(link.source);
    const target = nodeLayouts.get(link.target);
    if (!source || !target || source.columnIndex >= target.columnIndex) {
      return [];
    }
    const value = Number.isFinite(link.value) ? link.value : 0;
    if (value <= 0) {
      return [];
    }
    return [
      {
        id: getLinkId(link),
        source: link.source,
        target: link.target,
        value,
        thickness: round(Math.max(MIN_THICKNESS, value * scale)),
      },
    ];
  });

  /** Stacks the links of one side of a card, from the top, centered on the card. */
  const stack = (side: 'outgoing' | 'incoming', nodeId: string, otherEnd: 'target' | 'source') => {
    const layout = nodeLayouts.get(nodeId);
    if (!layout) {
      return;
    }
    const own = side === 'outgoing' ? 'source' : 'target';
    const ofNode = validLinks
      .filter((link) => link[own] === nodeId)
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
  nodeLayouts.forEach((_, nodeId) => {
    stack('outgoing', nodeId, 'target');
    stack('incoming', nodeId, 'source');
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
