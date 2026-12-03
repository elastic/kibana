/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hierarchy, pack } from 'd3-hierarchy';
import type { KiTypeCount } from '../../../../../../common/http_api/ai_indices';
import type { KiListItem } from '../../../../../../common/http_api/knowledge_indicators';
import { KI_MAX_RADIUS_RATIO, PACK_PADDING, WORLD_SIZE } from '../../constants';
import { getNodeId } from '../../helpers';
import type { DiscoveryLayout, DiscoveryNode } from '../../types';
import { getGroupForType, GROUPS } from '../levels';

type NodeInfo = Omit<DiscoveryNode, 'cx' | 'cy' | 'r'>;

interface PackDatum {
  /** Missing on the invisible root. */
  info?: NodeInfo;
  value: number;
  children?: PackDatum[];
}

const packNodes = (root: PackDatum, size: number, padding: number): DiscoveryNode[] =>
  pack<PackDatum>()
    .size([size, size])
    .padding(padding)(
      hierarchy(root)
        .sum(({ value }) => value)
        .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
    )
    .descendants()
    .flatMap(({ data: { info }, x, y, r }) => (info ? [{ ...info, cx: x, cy: y, r }] : []));

/** Deterministic pseudo-random number in [0, 1) derived from a string. */
const hashToUnit = (text: string): number => {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) % 2147483647;
  }
  const scrambled = Math.sin(hash) * 10000;
  return scrambled - Math.floor(scrambled);
};

export const packTypeLayout = (types: KiTypeCount[], size = WORLD_SIZE): DiscoveryLayout => {
  const groups = GROUPS.flatMap((group) => {
    const groupTypes = types.filter((item) => getGroupForType(item.type)?.id === group.id);
    if (groupTypes.length === 0) {
      return [];
    }
    const info: NodeInfo = {
      id: getNodeId('group', group.id),
      level: 'group',
      key: group.id,
      label: group.getLabel(),
      count: groupTypes.reduce((sum, { count }) => sum + count, 0),
    };
    return [
      {
        info,
        value: 0,
        children: groupTypes.map(({ type, count }) => ({
          info: {
            id: getNodeId('type', type),
            level: 'type' as const,
            key: type,
            label: type.slice(group.prefix.length),
            count,
            parentId: info.id,
          },
          // sqrt so one huge type doesn't shrink all the others
          value: Math.sqrt(count),
        })),
      },
    ];
  });

  const nodes = packNodes({ value: 0, children: groups }, size, PACK_PADDING);

  return { nodes, byId: new Map(nodes.map((node) => [node.id, node])) };
};

export const packKiLayout = (typeNode: DiscoveryNode, kis: KiListItem[]): DiscoveryNode[] => {
  const { id, cx, cy, r } = typeNode;
  const root: PackDatum = {
    value: 0,
    children: kis.map((ki) => {
      const key = `${ki.index}:${ki.id}`;
      return {
        info: {
          id: getNodeId('ki', key),
          level: 'ki',
          key,
          label: ki.title ?? ki.id,
          parentId: id,
        },
        // Equal values pack into a rigid grid. A stable per-KI variation makes it look organic.
        value: 0.3 + 1.4 * hashToUnit(key),
      };
    }),
  };

  // The pack fills a square of the type's size; shift it onto the type circle.
  const cells = packNodes(root, 2 * r, 0).map((node) => ({
    ...node,
    cx: cx - r + node.cx,
    cy: cy - r + node.cy,
  }));

  // Every KI gets the same size (capped so a lone KI isn't huge), placed at a stable random spot
  // inside its own cell.
  const kiR = Math.min(r * KI_MAX_RADIUS_RATIO, ...cells.map((cell) => cell.r));
  return cells.map((cell) => {
    const angle = 2 * Math.PI * hashToUnit(`${cell.key}:angle`);
    const distance = (cell.r - kiR) * hashToUnit(`${cell.key}:distance`);
    return {
      ...cell,
      cx: cell.cx + distance * Math.cos(angle),
      cy: cell.cy + distance * Math.sin(angle),
      r: kiR,
    };
  });
};
