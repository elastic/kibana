/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JourneyLink, JourneyNode, JourneyResult } from '../../../common/journey';

export interface SankeyBox {
  node: JourneyNode;
  x: number;
  y: number;
  height: number;
}

export interface SankeyRibbon {
  link: JourneyLink;
  source: SankeyBox;
  target: SankeyBox;
  /** The centre line of the ribbon, a curve from the source to the target. */
  path: string;
  /** The thickness of the ribbon: its sessions at the layout's scale. */
  thickness: number;
}

export interface SankeyLayout {
  columns: number;
  nodeWidth: number;
  boxes: SankeyBox[];
  ribbons: SankeyRibbon[];
}

export interface SankeyLayoutOptions {
  width: number;
  height: number;
  nodeWidth: number;
  nodePadding: number;
}

const MIN_THICKNESS = 1;

/** Within a column the busiest pages come first, the other pages after them and the exit last. */
const columnRank = ({ kind }: JourneyNode): number => (kind === 'page' ? 0 : kind === 'other' ? 1 : 2);

/**
 * Places the nodes of a journey in columns, one per step, tall as the sessions that go through
 * them, and the links between them as ribbons whose ends stack on their nodes in the order of the
 * nodes they connect, so that ribbons do not cross more than they must. Every column uses the same
 * scale, set by the one that needs the most room.
 */
export const layoutSankey = (
  { nodes, links }: Pick<JourneyResult, 'nodes' | 'links'>,
  { width, height, nodeWidth, nodePadding }: SankeyLayoutOptions
): SankeyLayout => {
  const columns = nodes.reduce((most, { step }) => Math.max(most, step + 1), 0);
  const byStep = Array.from({ length: columns }, (_, step) =>
    nodes
      .filter((node) => node.step === step)
      .sort((a, b) => columnRank(a) - columnRank(b) || b.sessions - a.sessions)
  );
  const scale = byStep.reduce((smallest, column) => {
    const total = column.reduce((sum, { sessions }) => sum + sessions, 0);
    return total === 0
      ? smallest
      : Math.min(smallest, (height - nodePadding * (column.length - 1)) / total);
  }, Infinity);
  const sessionScale = Number.isFinite(scale) ? Math.max(scale, 0) : 0;

  const columnGap = columns > 1 ? (width - nodeWidth) / (columns - 1) : 0;
  const boxes = new Map<string, SankeyBox>();
  byStep.forEach((column, step) => {
    let y = 0;
    column.forEach((node) => {
      const boxHeight = Math.max(node.sessions * sessionScale, MIN_THICKNESS);
      boxes.set(node.id, { node, x: step * columnGap, y, height: boxHeight });
      y += boxHeight + nodePadding;
    });
  });

  const placed = links.flatMap((link) => {
    const source = boxes.get(link.source);
    const target = boxes.get(link.target);
    return source && target ? [{ link, source, target }] : [];
  });
  const outgoingOffset = new Map<string, number>();
  const incomingOffset = new Map<string, number>();
  const ends = new Map<
    JourneyLink,
    { thickness: number; sourceY: number; targetY: number }
  >();
  const bySourceThenTarget = [...placed].sort(
    (a, b) => a.source.y - b.source.y || a.target.y - b.target.y
  );
  bySourceThenTarget.forEach(({ link, source }) => {
    const thickness = Math.max(link.sessions * sessionScale, MIN_THICKNESS);
    const offset = outgoingOffset.get(source.node.id) ?? 0;
    outgoingOffset.set(source.node.id, offset + thickness);
    ends.set(link, { thickness, sourceY: source.y + offset + thickness / 2, targetY: 0 });
  });
  [...placed]
    .sort((a, b) => a.target.y - b.target.y || a.source.y - b.source.y)
    .forEach(({ link, target }) => {
      const end = ends.get(link);
      if (!end) {
        return;
      }
      const offset = incomingOffset.get(target.node.id) ?? 0;
      incomingOffset.set(target.node.id, offset + end.thickness);
      end.targetY = target.y + offset + end.thickness / 2;
    });

  const ribbons = placed.flatMap(({ link, source, target }): SankeyRibbon[] => {
    const end = ends.get(link);
    if (!end) {
      return [];
    }
    const startX = source.x + nodeWidth;
    const endX = target.x;
    const middleX = (startX + endX) / 2;
    return [
      {
        link,
        source,
        target,
        thickness: end.thickness,
        path: `M${startX},${end.sourceY} C${middleX},${end.sourceY} ${middleX},${end.targetY} ${endX},${end.targetY}`,
      },
    ];
  });

  return { columns, nodeWidth, boxes: [...boxes.values()], ribbons };
};
