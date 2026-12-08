/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hierarchy, pack } from 'd3-hierarchy';
import type { KiTypeCount } from '../../../../../../common/http_api/ai_indices';
import type { KiListItem } from '../../../../../../common/http_api/knowledge_indicators';
import { KI_PACK_WEIGHT_MAX_SPREAD, MAX_TYPES_PER_GROUP, WORLD_SIZE } from '../../constants';
import { getNodeId, hashToUnit } from '../../helpers';
import type { LayoutSettings, GeometrySettings } from '../../settings/types';
import type { DiscoveryLayout, DiscoveryNode } from '../../types';
import { getGroupForType, GROUPS } from '../levels';
import { getBlobShapeOptions, getShapeInnerRadiusRatio } from '../shapes/shape_path';

type NodeInfo = Omit<DiscoveryNode, 'cx' | 'cy' | 'r'>;

interface PackDatum {
  /** Missing on the invisible root. */
  info?: NodeInfo;
  /** Only leaves need one; parents get the sum of their children. */
  value?: number;
  children?: PackDatum[];
}

export interface PackLayoutSettings {
  layout: LayoutSettings;
  geometry: GeometrySettings;
}

const typePackWeight = (count: number, scale: LayoutSettings['typeSizeScale']): number => {
  switch (scale) {
    case 'sqrt':
      return Math.sqrt(count);
    case 'linear':
      return count;
    case 'log':
      return Math.log1p(count);
    case 'equal':
      return 1;
  }
};

const packNodes = (root: PackDatum, size: number, padding: number): DiscoveryNode[] =>
  pack<PackDatum>()
    .size([size, size])
    .padding(padding)(
      hierarchy(root)
        .sum(({ value = 0 }) => value)
        .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
    )
    .descendants()
    .flatMap(({ data: { info }, x, y, r }) => (info ? [{ ...info, cx: x, cy: y, r }] : []));

const shrinkTypesIntoGroupShapes = (
  nodes: DiscoveryNode[],
  geometry: GeometrySettings
): DiscoveryNode[] => {
  const groups = new Map(
    nodes.filter((node) => node.level === 'group').map((group) => [group.id, group])
  );

  return nodes.map((node) => {
    if (node.level !== 'type') {
      return node;
    }
    const group = node.parentId === undefined ? undefined : groups.get(node.parentId);
    if (group === undefined) {
      return node;
    }
    const innerScale = getShapeInnerRadiusRatio(
      geometry.shapes.group,
      getBlobShapeOptions(geometry, group.key)
    );
    return {
      ...node,
      cx: group.cx + (node.cx - group.cx) * innerScale,
      cy: group.cy + (node.cy - group.cy) * innerScale,
      r: node.r * innerScale,
    };
  });
};

const typeToPackDatum = (
  { type, count }: KiTypeCount,
  groupPrefix: string,
  parentId: string,
  layoutSettings: LayoutSettings
): PackDatum => ({
  info: {
    id: getNodeId('type', type),
    level: 'type',
    key: type,
    label: type.slice(groupPrefix.length),
    count,
    parentId,
  },
  value: typePackWeight(count, layoutSettings.typeSizeScale),
});

const kiToPackDatum = (ki: KiListItem, parentId: string, layout: LayoutSettings): PackDatum => {
  const key = `${ki.index}:${ki.id}`;
  return {
    info: {
      id: getNodeId('ki', key),
      level: 'ki',
      key,
      label: ki.title ?? ki.id,
      parentId,
    },
    value: 1 + layout.kiSizeVariation * KI_PACK_WEIGHT_MAX_SPREAD * (hashToUnit(key) - 0.5),
  };
};

/** Moves a node to a stable random spot inside its cell, with the given radius. */
const scatterInCell = (cell: DiscoveryNode, r: number, kiPositionJitter: number): DiscoveryNode => {
  const angle = 2 * Math.PI * hashToUnit(`${cell.key}:angle`);
  const distance = (cell.r - r) * hashToUnit(`${cell.key}:distance`) * kiPositionJitter;
  return {
    ...cell,
    cx: cell.cx + distance * Math.cos(angle),
    cy: cell.cy + distance * Math.sin(angle),
    r,
  };
};

export const packTypeLayout = (
  types: KiTypeCount[],
  { layout, geometry }: PackLayoutSettings
): DiscoveryLayout => {
  const groups = GROUPS.flatMap(({ id, prefix, getLabel }) => {
    const groupTypes = types.filter((item) => getGroupForType(item.type)?.id === id);
    if (groupTypes.length === 0) {
      return [];
    }
    const shownTypes = [...groupTypes]
      .sort((a, b) => b.count - a.count)
      .slice(0, MAX_TYPES_PER_GROUP);
    const info: NodeInfo = {
      id: getNodeId('group', id),
      level: 'group',
      key: id,
      label: getLabel(),
      // Counts all types, so the group count doesn't change with the cap.
      count: groupTypes.reduce((sum, { count }) => sum + count, 0),
    };
    return [
      {
        info,
        children: shownTypes.map((item) => typeToPackDatum(item, prefix, info.id, layout)),
      },
    ];
  });

  const packed = packNodes({ children: groups }, WORLD_SIZE, layout.packPadding);
  const nodes = shrinkTypesIntoGroupShapes(packed, geometry);

  return { nodes, byId: new Map(nodes.map((node) => [node.id, node])) };
};

export const packKiLayout = (
  typeNode: DiscoveryNode,
  kis: KiListItem[],
  { layout, geometry }: PackLayoutSettings
): DiscoveryNode[] => {
  const { id, cx, cy, r } = typeNode;
  const innerR =
    r * getShapeInnerRadiusRatio(geometry.shapes.type, getBlobShapeOptions(geometry, typeNode.key));
  const packOriginX = cx - innerR;
  const packOriginY = cy - innerR;

  // The pack fills a square of the type's inscribed circle; shift it onto the type center.
  const cells = packNodes(
    { children: kis.map((ki) => kiToPackDatum(ki, id, layout)) },
    2 * innerR,
    layout.kiPackPadding
  ).map((node) => ({ ...node, cx: packOriginX + node.cx, cy: packOriginY + node.cy }));

  // Every KI gets the same size, capped so a lone KI isn't huge.
  const kiR = Math.min(r * geometry.kiMaxRadiusRatio, ...cells.map((cell) => cell.r));
  return cells.map((cell) => scatterInCell(cell, kiR, layout.kiPositionJitter));
};
