/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hierarchy, pack } from 'd3-hierarchy';
import type { KiTypeCount } from '../../../../../../common/http_api/ai_indices';
import type { KiListItem } from '../../../../../../common/http_api/knowledge_indicators';
import {
  KI_AREA_RATIO,
  KI_DOT_RADIUS_RATIO,
  KI_PACK_WEIGHT_MIN,
  KI_PACK_WEIGHT_SPREAD,
  MAX_TYPES_PER_GROUP,
  PACK_PADDING,
  WORLD_SIZE,
} from '../../constants';
import { formatKiTypeLabel } from '../../../../utils/ki_display';
import { getKiKey, getNodeId, hashToUnit } from '../../helpers';
import type { DiscoveryLayout, DiscoveryNode, GroupNode, KiNode, TypeNode } from '../../types';
import { getGroupForType, GROUPS, type GroupId } from '../levels';

type Circle = Pick<DiscoveryNode, 'cx' | 'cy' | 'r'>;
type NodeInfo<TNode extends DiscoveryNode> = Omit<TNode, keyof Circle>;
type TypeLayoutInfo = NodeInfo<GroupNode> | NodeInfo<TypeNode>;

interface PackDatum<TInfo> {
  /** Missing on the invisible root. */
  info?: TInfo;
  /** Only leaves need one; parents get the sum of their children. */
  value?: number;
  children?: PackDatum<TInfo>[];
}

const packNodes = <TInfo extends object>(
  root: PackDatum<TInfo>,
  size: number,
  padding: number
): Array<TInfo & Circle> =>
  pack<PackDatum<TInfo>>()
    .size([size, size])
    .padding(padding)(
      hierarchy(root)
        .sum(({ value = 0 }) => value)
        .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
    )
    .descendants()
    .flatMap(({ data: { info }, x, y, r }) => (info ? [{ ...info, cx: x, cy: y, r }] : []));

export const toLayout = (nodes: readonly DiscoveryNode[]): DiscoveryLayout => ({
  nodes,
  byId: new Map(nodes.map((node) => [node.id, node])),
});

const typeToPackDatum = (
  { type, count }: KiTypeCount,
  groupId: GroupId,
  groupPrefix: string,
  parentId: string
): PackDatum<TypeLayoutInfo> => ({
  info: {
    id: getNodeId('type', type),
    level: 'type',
    groupId,
    key: type,
    label: formatKiTypeLabel(type.slice(groupPrefix.length)),
    count,
    parentId,
  },
  // sqrt so one huge type doesn't shrink all the others
  value: Math.sqrt(count),
});

const kiToPackDatum = (
  ki: KiListItem,
  groupId: GroupId,
  parentId: string
): PackDatum<NodeInfo<KiNode>> => {
  const key = getKiKey(ki);
  return {
    info: {
      id: getNodeId('ki', key),
      level: 'ki',
      groupId,
      key,
      label: ki.title ?? ki.id,
      parentId,
      ki: { id: ki.id, index: ki.index },
    },
    // Random but stable weight: equal weights pack into a rigid grid, varied ones look organic.
    value: KI_PACK_WEIGHT_MIN + KI_PACK_WEIGHT_SPREAD * hashToUnit(key),
  };
};

/** Moves a KI dot to a stable random spot inside its cell. The cell radius stays as label room. */
const scatterInCell = (cell: KiNode, dotR: number): KiNode => {
  const angle = 2 * Math.PI * hashToUnit(`${cell.key}:angle`);
  const distance = Math.max(0, cell.r - dotR) * hashToUnit(`${cell.key}:distance`);
  return {
    ...cell,
    cx: cell.cx + distance * Math.cos(angle),
    cy: cell.cy + distance * Math.sin(angle),
    dotR,
  };
};

export const packTypeLayout = (types: KiTypeCount[]): DiscoveryLayout => {
  const groups = GROUPS.flatMap(({ id, prefix, getLabel }) => {
    const groupTypes = types.filter((item) => getGroupForType(item.type)?.id === id);
    if (groupTypes.length === 0) {
      return [];
    }
    const shownTypes = [...groupTypes]
      .sort((a, b) => b.count - a.count)
      .slice(0, MAX_TYPES_PER_GROUP);
    const info: NodeInfo<GroupNode> = {
      id: getNodeId('group', id),
      level: 'group',
      groupId: id,
      key: id,
      label: getLabel(),
      // Counts all types, so the group count doesn't change with the cap.
      count: groupTypes.reduce((sum, { count }) => sum + count, 0),
    };
    return [
      {
        info,
        children: shownTypes.map((item) => typeToPackDatum(item, id, prefix, info.id)),
      },
    ];
  });

  return toLayout(packNodes<TypeLayoutInfo>({ children: groups }, WORLD_SIZE, PACK_PADDING));
};

export const packKiLayout = (typeNode: TypeNode, kis: KiListItem[]): KiNode[] => {
  const { id, cx, cy, r, groupId } = typeNode;
  // The type diamond only reaches r at its corners.
  // so KIs are packed in a circle of radius r * KI_AREA_RATIO (0.6r) to stay inside it, with margin.
  const packSize = 2 * r * KI_AREA_RATIO;
  const packOrigin = packSize / 2;

  const cells = packNodes(
    { children: kis.map((ki) => kiToPackDatum(ki, groupId, id)) },
    packSize,
    0
  ).map((node) => ({
    ...node,
    cx: cx + node.cx - packOrigin,
    cy: cy + node.cy - packOrigin,
  }));

  return cells.map((cell) => scatterInCell(cell, r * KI_DOT_RADIUS_RATIO));
};
