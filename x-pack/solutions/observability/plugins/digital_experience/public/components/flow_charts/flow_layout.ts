/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FlowChartLink, FlowChartNode } from './types';

export interface FlowBox {
  node: FlowChartNode;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlowRibbon {
  link: FlowChartLink;
  /** The centre line of the ribbon, a curve from the source to the target. */
  path: string;
  /** The thickness of the ribbon: its value at the layout's scale. */
  thickness: number;
}

export interface FlowLayout {
  columns: number;
  /** The extent of the flow. */
  width: number;
  height: number;
  boxes: FlowBox[];
  ribbons: FlowRibbon[];
}

export interface FlowLayoutOptions {
  nodeWidth: number;
  columnGap: number;
  /** The room the tallest column may take before node heights grow past their value. */
  height: number;
  nodePadding: number;
  minNodeHeight: number;
}

const MIN_THICKNESS = 1;

const kindRank = ({ kind = 'default' }: FlowChartNode): number =>
  kind === 'default' ? 0 : kind === 'other' ? 1 : 2;

/**
 * Places the nodes in columns, each as tall as its value at one scale for all columns (so heights
 * compare across the flow), and the links between them as ribbons as thick as their values. The
 * ribbons that leave or enter a node stack in the order of the nodes they connect, centred on the
 * node, so that they cross no more than they must. Within a column, default nodes come first by
 * value, then the `other` nodes and the `exit` nodes.
 */
export const layoutFlow = (
  nodes: readonly FlowChartNode[],
  links: readonly FlowChartLink[],
  { nodeWidth, columnGap, height, nodePadding, minNodeHeight }: FlowLayoutOptions
): FlowLayout => {
  const columns = nodes.reduce((most, { column }) => Math.max(most, column + 1), 0);
  const byColumn = Array.from({ length: columns }, (_, column) =>
    nodes
      .filter((node) => node.column === column)
      .sort(
        (a, b) => kindRank(a) - kindRank(b) || b.value - a.value || a.label.localeCompare(b.label)
      )
  );
  const scale = byColumn.reduce((smallest, members) => {
    const total = members.reduce((sum, { value }) => sum + Math.max(value, 0), 0);
    return total === 0
      ? smallest
      : Math.min(smallest, (height - nodePadding * (members.length - 1)) / total);
  }, Infinity);
  const unit = Number.isFinite(scale) ? Math.max(scale, 0) : 0;

  const boxes = new Map<string, FlowBox>();
  let extent = 0;
  byColumn.forEach((members, column) => {
    let y = 0;
    members.forEach((node) => {
      const boxHeight = Math.max(node.value * unit, minNodeHeight);
      boxes.set(node.id, {
        node,
        x: column * (nodeWidth + columnGap),
        y,
        width: nodeWidth,
        height: boxHeight,
      });
      y += boxHeight + nodePadding;
    });
    extent = Math.max(extent, y - nodePadding);
  });

  const placed = links.flatMap((link) => {
    const source = boxes.get(link.source);
    const target = boxes.get(link.target);
    return source && target && link.value > 0 ? [{ link, source, target }] : [];
  });
  const thicknessOf = (link: FlowChartLink) => Math.max(link.value * unit, MIN_THICKNESS);
  const total = (end: 'source' | 'target') => {
    const sums = new Map<string, number>();
    placed.forEach((item) => {
      const id = item[end].node.id;
      sums.set(id, (sums.get(id) ?? 0) + thicknessOf(item.link));
    });
    return sums;
  };
  const outgoingTotal = total('source');
  const incomingTotal = total('target');

  const ends = new Map<FlowChartLink, { sourceY: number; targetY: number }>();
  const outgoingUsed = new Map<string, number>();
  [...placed]
    .sort((a, b) => a.source.y - b.source.y || a.target.y - b.target.y)
    .forEach(({ link, source }) => {
      const thickness = thicknessOf(link);
      const used = outgoingUsed.get(source.node.id) ?? 0;
      outgoingUsed.set(source.node.id, used + thickness);
      const top = source.y + (source.height - (outgoingTotal.get(source.node.id) ?? 0)) / 2;
      ends.set(link, { sourceY: top + used + thickness / 2, targetY: 0 });
    });
  const incomingUsed = new Map<string, number>();
  [...placed]
    .sort((a, b) => a.target.y - b.target.y || a.source.y - b.source.y)
    .forEach(({ link, target }) => {
      const thickness = thicknessOf(link);
      const used = incomingUsed.get(target.node.id) ?? 0;
      incomingUsed.set(target.node.id, used + thickness);
      const top = target.y + (target.height - (incomingTotal.get(target.node.id) ?? 0)) / 2;
      const end = ends.get(link);
      if (end) {
        end.targetY = top + used + thickness / 2;
      }
    });

  const ribbons = placed.flatMap(({ link, source, target }): FlowRibbon[] => {
    const end = ends.get(link);
    if (!end) {
      return [];
    }
    const startX = source.x + source.width;
    const endX = target.x;
    const middleX = (startX + endX) / 2;
    return [
      {
        link,
        thickness: thicknessOf(link),
        path: `M${startX},${end.sourceY} C${middleX},${end.sourceY} ${middleX},${end.targetY} ${endX},${end.targetY}`,
      },
    ];
  });

  return {
    columns,
    width: columns === 0 ? 0 : columns * nodeWidth + (columns - 1) * columnGap,
    height: Math.max(extent, 0),
    boxes: [...boxes.values()],
    ribbons,
  };
};
