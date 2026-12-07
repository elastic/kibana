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
import { getBoundingBoxOrigin, getNodeId, hashToUnit } from '../../helpers';
import type { LayoutSettings, GeometrySettings, TypeSizeScaleId } from '../../settings/types';
import type { DiscoveryLayout, DiscoveryNode } from '../../types';
import { getGroupForType, GROUPS } from '../levels';

type NodeInfo = Omit<DiscoveryNode, 'cx' | 'cy' | 'r'>;

interface PackDatum {
  /** Missing on the invisible root. */
  info?: NodeInfo;
  /** Only leaves need one; parents get the sum of their children. */
  value?: number;
  children?: PackDatum[];
}

export interface PackKiLayoutSettings {
  layout: LayoutSettings;
  geometry: GeometrySettings;
}

const typePackWeight = (count: number, scale: TypeSizeScaleId): number => {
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
  layoutSettings: LayoutSettings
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
        children: shownTypes.map((item) => typeToPackDatum(item, prefix, info.id, layoutSettings)),
      },
    ];
  });

  const nodes = packNodes({ children: groups }, WORLD_SIZE, layoutSettings.packPadding);

  return { nodes, byId: new Map(nodes.map((node) => [node.id, node])) };
};

export const packKiLayout = (
  typeNode: DiscoveryNode,
  kis: KiListItem[],
  { layout, geometry }: PackKiLayoutSettings
): DiscoveryNode[] => {
  const { id, r } = typeNode;
  const { x, y } = getBoundingBoxOrigin(typeNode);

  // The pack fills a square of the type's size; shift it onto the type circle.
  const cells = packNodes(
    { children: kis.map((ki) => kiToPackDatum(ki, id, layout)) },
    2 * r,
    layout.kiPackPadding
  ).map((node) => ({ ...node, cx: x + node.cx, cy: y + node.cy }));

  // Every KI gets the same size, capped so a lone KI isn't huge.
  const kiR = Math.min(r * geometry.kiMaxRadiusRatio, ...cells.map((cell) => cell.r));
  return cells.map((cell) => scatterInCell(cell, kiR, layout.kiPositionJitter));
};
