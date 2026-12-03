/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hierarchy, pack } from 'd3-hierarchy';
import type { KiTypeCount } from '../../../../../../common/http_api/ai_indices';
import type { KiListItem } from '../../../../../../common/http_api/knowledge_indicators';
import { WORLD_SIZE } from '../../constants';
import { getNodeId } from '../../helpers';
import type { DiscoveryLayout, DiscoveryNode } from '../../types';
import { ROOT_ID } from '../focus/focus';
import { getGroupForType, GROUPS, LEVELS, type LevelId } from '../levels';

/** Group bubble radius as a fraction of the world square side. */
const GROUP_CIRCLE_RADIUS_RATIO = 0.225;
/** Vertical centre of group circles as a fraction of the world height. */
const GROUP_CY_RATIO = 0.5;
/** Child pack fits in this fraction of the parent radius (title band at top). */
const CHILD_PACK_RADIUS_RATIO = 0.84;
/** Shifts the child pack centre downward to leave room for the parent title. */
const CHILD_PACK_CY_OFFSET_RATIO = 0.12;
/** Gap between sibling circles as a fraction of the parent radius. */
const SIBLING_PACK_PADDING_RATIO = 0.09;

interface PackCircleMeta {
  level: LevelId;
  key: string;
  label: string;
  count?: number;
}

interface PackedCircle extends PackCircleMeta {
  cx: number;
  cy: number;
  r: number;
}

interface PackDatum {
  circle?: PackCircleMeta;
  value: number;
  children?: PackDatum[];
}

interface PackOptions {
  size: number;
  padding: number;
  offsetX?: number;
  offsetY?: number;
}

interface ParentCircle {
  cx: number;
  cy: number;
  r: number;
}

const packCircles = (
  root: PackDatum,
  { size, padding, offsetX = 0, offsetY = 0 }: PackOptions
): PackedCircle[] => {
  const packed = pack<PackDatum>().size([size, size]).padding(padding)(
    hierarchy(root)
      .sum(({ value }) => value)
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
  );

  return packed
    .descendants()
    .flatMap(({ data, x, y, r }) =>
      data.circle ? [{ ...data.circle, cx: offsetX + x, cy: offsetY + y, r }] : []
    );
};

const getGroupCentre = (size: number, cxRatio: number, groupCount: number): ParentCircle => {
  const r = size * GROUP_CIRCLE_RADIUS_RATIO;
  if (groupCount === 1) {
    return { cx: size / 2, cy: size / 2, r };
  }
  return { cx: size * cxRatio, cy: size * GROUP_CY_RATIO, r };
};

/**
 * Shrinks children that exceed `maxRadius`. Radii scale uniformly while centres keep their
 * packed positions, so the children stay spread across the whole child region.
 */
const capChildSize = <T extends { cx: number; cy: number; r: number }>(
  children: T[],
  maxRadius: number
): T[] => {
  const largest = Math.max(...children.map(({ r }) => r));
  if (largest <= maxRadius) {
    return children;
  }
  const radiusScale = maxRadius / largest;
  return children.map((child) => ({ ...child, r: child.r * radiusScale }));
};

/** D3 pack of leaf children into the inset region below the parent title. */
const packChildrenInParent = (
  parent: ParentCircle,
  parentLevel: LevelId,
  root: PackDatum
): PackedCircle[] => {
  const maxChildRadiusRatio = LEVELS[parentLevel].maxChildRadiusRatio ?? 0.1;
  const packRadius = parent.r * CHILD_PACK_RADIUS_RATIO;
  const packSize = packRadius * 2;
  const centre = { x: parent.cx, y: parent.cy + parent.r * CHILD_PACK_CY_OFFSET_RATIO };
  const padding = parent.r * SIBLING_PACK_PADDING_RATIO;

  const packed = packCircles(root, {
    size: packSize,
    padding,
    offsetX: centre.x - packRadius,
    offsetY: centre.y - packRadius,
  });
  if (packed.length === 0) {
    return packed;
  }
  return capChildSize(packed, parent.r * maxChildRadiusRatio);
};

const toTypeChildren = (groupTypes: KiTypeCount[], prefix: string): PackDatum => ({
  value: 0,
  children: groupTypes.map(({ type, count }) => ({
    circle: {
      level: 'type' as const,
      key: type,
      label: type.slice(prefix.length),
      count,
    },
    // sqrt so one huge type doesn't shrink all the others
    value: Math.sqrt(count),
  })),
});

export const packTypeLayout = (types: KiTypeCount[], size = WORLD_SIZE): DiscoveryLayout => {
  const worldBounds = { x: 0, y: 0, width: size, height: size };

  const activeGroups = GROUPS.flatMap((group) => {
    const groupTypes = types.filter((item) => getGroupForType(item.type)?.id === group.id);
    return groupTypes.length > 0 ? [{ group, groupTypes }] : [];
  });

  if (activeGroups.length === 0) {
    return { nodes: [], byId: new Map(), worldBounds };
  }

  const nodes = activeGroups.flatMap(({ group, groupTypes }) => {
    const parent = getGroupCentre(size, group.cxRatio, activeGroups.length);
    const groupId = getNodeId('group', group.id);
    const groupNode: DiscoveryNode = {
      id: groupId,
      level: 'group',
      key: group.id,
      label: group.getLabel(),
      count: groupTypes.reduce((sum, { count }) => sum + count, 0),
      parentId: ROOT_ID,
      cx: parent.cx,
      cy: parent.cy,
      r: parent.r,
    };

    const typePacked = packChildrenInParent(
      parent,
      'group',
      toTypeChildren(groupTypes, group.prefix)
    );
    const typeNodes: DiscoveryNode[] = typePacked.map((packed) => ({
      id: getNodeId('type', packed.key),
      level: 'type',
      key: packed.key,
      label: packed.label,
      count: packed.count,
      parentId: groupId,
      cx: packed.cx,
      cy: packed.cy,
      r: packed.r,
    }));

    return [groupNode, ...typeNodes];
  });

  return {
    nodes,
    byId: new Map(nodes.map((node) => [node.id, node])),
    worldBounds,
  };
};

export const packKiLayout = (typeNode: DiscoveryNode, kis: KiListItem[]): DiscoveryNode[] => {
  if (kis.length === 0) {
    return [];
  }

  const root: PackDatum = {
    value: 0,
    children: kis.map((ki) => {
      const key = `${ki.index}:${ki.id}`;
      return {
        circle: {
          level: 'ki' as const,
          key,
          label: ki.title ?? ki.id,
        },
        value: 1,
      };
    }),
  };

  const parent = { cx: typeNode.cx, cy: typeNode.cy, r: typeNode.r };

  return packChildrenInParent(parent, 'type', root).map((packed) => ({
    id: getNodeId('ki', packed.key),
    level: 'ki',
    key: packed.key,
    label: packed.label,
    parentId: typeNode.id,
    cx: packed.cx,
    cy: packed.cy,
    r: packed.r,
  }));
};
