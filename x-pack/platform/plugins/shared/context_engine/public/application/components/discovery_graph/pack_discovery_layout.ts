/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hierarchy, pack } from 'd3-hierarchy';
import { MAX_KI_PAGE_SIZE } from '../../../../common/constants';
import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../common/dreaming';
import type { KiTypeCount } from '../../../../common/http_api/ai_indices';
import type { KiListItem } from '../../../../common/http_api/knowledge_indicators';
import { getGroupLabel } from './discovery_labels';
import type { DiscoveryGroupId, DiscoveryLayout, DiscoveryNode } from './discovery_types';

export const WORLD_SIZE = 2000;
/** Equal group bubble size as a fraction of the world square. */
const GROUP_CIRCLE_RADIUS_RATIO = 0.225;
/** Horizontal centres when both fact and entity groups are shown. */
const GROUP_CX_FACT_RATIO = 0.25;
const GROUP_CX_ENTITY_RATIO = 0.75;
const GROUP_CY_RATIO = 0.5;
/** Child pack fits in this fraction of the parent radius (title band at top). */
const CHILD_PACK_RADIUS_RATIO = 0.84;
/** Shifts the child pack centre downward to leave room for the parent title. */
const CHILD_PACK_CY_OFFSET_RATIO = 0.12;
/** Gap between sibling circles as a fraction of the parent radius. */
const SIBLING_PACK_PADDING_RATIO = 0.09;
/** A child circle is at most this fraction of its parent radius (10% of the parent size). */
const MAX_CHILD_RADIUS_RATIO = 0.1;
/** KIs carry readable text, so they may be larger than other children. */
const MAX_KI_RADIUS_RATIO = 0.234;

const GROUP_IDS: Record<DiscoveryGroupId, string> = {
  fact: 'group:fact',
  entity: 'group:entity',
};

const GROUP_ORDER: readonly DiscoveryGroupId[] = ['fact', 'entity'];

type PackCircleKind = 'group' | 'type' | 'ki' | 'kiSlot';

interface PackCircleMeta {
  id: string;
  kind: PackCircleKind;
  label: string;
  count?: number;
}

interface PackedCircle extends PackCircleMeta {
  cx: number;
  cy: number;
  r: number;
}

interface PackDatum {
  /** Missing on the invisible root. */
  circle?: PackCircleMeta;
  /** Leaf weight; parents get theirs from their children. */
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

type TypeDiscoveryNode = DiscoveryNode & { kind: 'type' };

const dropTypePrefix = (type: string): string => {
  if (type.startsWith(FACT_TYPE_PREFIX)) {
    return type.slice(FACT_TYPE_PREFIX.length);
  }
  if (type.startsWith(ENTITY_TYPE_PREFIX)) {
    return type.slice(ENTITY_TYPE_PREFIX.length);
  }
  return type;
};

export const getDiscoveryGroupId = (type: string): DiscoveryGroupId =>
  type.startsWith(FACT_TYPE_PREFIX) ? 'fact' : 'entity';

export const getKiCircleId = (ki: Pick<KiListItem, 'index' | 'id'>): string =>
  `ki:${ki.index}:${ki.id}`;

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

const getGroupCentre = (size: number, groupIndex: number, groupCount: number): ParentCircle => {
  const r = size * GROUP_CIRCLE_RADIUS_RATIO;
  if (groupCount === 1) {
    return { cx: size / 2, cy: size / 2, r };
  }
  const cx = groupIndex === 0 ? size * GROUP_CX_FACT_RATIO : size * GROUP_CX_ENTITY_RATIO;
  return { cx, cy: size * GROUP_CY_RATIO, r };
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
  root: PackDatum,
  maxRadiusRatio = MAX_CHILD_RADIUS_RATIO
): PackedCircle[] => {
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
  return capChildSize(packed, parent.r * maxRadiusRatio);
};

const equalWeightRoot = (count: number): PackDatum => ({
  value: 0,
  children: Array.from({ length: count }, (_, index) => ({
    circle: { id: `slot:pack:${index}`, kind: 'kiSlot', label: '' },
    value: 1,
  })),
});

const typeFromPackedId = (id: string): string => (id.startsWith('type:') ? id.slice('type:'.length) : id);

const toTypeChildren = (types: KiTypeCount[]): PackDatum => ({
  value: 0,
  children: types.map(({ type, count }) => ({
    circle: {
      id: `type:${type}`,
      kind: 'type',
      label: dropTypePrefix(type),
      count,
    },
    // sqrt so one huge type doesn't shrink all the others
    value: Math.sqrt(count),
  })),
});

/** Levels 1 and 2: a group per fact/entity bucket, each holding one node per type. */
export const packTypeLayout = (types: KiTypeCount[], size = WORLD_SIZE): DiscoveryLayout => {
  const worldBounds = { x: 0, y: 0, width: size, height: size };
  const groups = GROUP_ORDER.flatMap((group) => {
    const groupTypes = types.filter(({ type }) => getDiscoveryGroupId(type) === group);
    return groupTypes.length > 0 ? [{ group, groupTypes }] : [];
  });

  if (groups.length === 0) {
    return { groups: [], byId: new Map(), worldBounds };
  }

  const byId = new Map<string, DiscoveryNode>();
  const groupNodes: DiscoveryNode[] = [];

  groups.forEach(({ group, groupTypes }, index) => {
    const parent = getGroupCentre(size, index, groups.length);
    const groupNode: DiscoveryNode = {
      id: GROUP_IDS[group],
      kind: 'group',
      group,
      label: getGroupLabel(group),
      count: groupTypes.reduce((sum, { count }) => sum + count, 0),
      cx: parent.cx,
      cy: parent.cy,
      r: parent.r,
      children: [],
    };

    const typePacked = packChildrenInParent(parent, toTypeChildren(groupTypes));
    const typeNodes: DiscoveryNode[] = typePacked.map((packed) => {
      const typeName = typeFromPackedId(packed.id);
      const matched = groupTypes.find(({ type }) => type === typeName);
      const count = matched?.count ?? packed.count ?? 0;
      const typeNode: DiscoveryNode = {
        id: packed.id,
        kind: 'type',
        group,
        type: typeName,
        label: packed.label,
        count,
        cx: packed.cx,
        cy: packed.cy,
        r: packed.r,
        parent: groupNode,
        children: [],
      };
      return typeNode;
    });

    groupNode.children = typeNodes;
    groupNodes.push(groupNode);
    byId.set(groupNode.id, groupNode);
    typeNodes.forEach((typeNode) => byId.set(typeNode.id, typeNode));
  });

  return { groups: groupNodes, byId, worldBounds };
};

export const packKiSlots = (typeNode: TypeDiscoveryNode, count: number): DiscoveryNode[] => {
  const n = Math.min(count, MAX_KI_PAGE_SIZE);
  if (n <= 0) {
    return [];
  }

  const root: PackDatum = {
    value: 0,
    children: Array.from({ length: n }, (_, index) => ({
      circle: {
        id: `slot:${typeNode.type}:${index}`,
        kind: 'kiSlot',
        label: '',
      },
      value: 1,
    })),
  };

  const parent = { cx: typeNode.cx, cy: typeNode.cy, r: typeNode.r };
  return packChildrenInParent(parent, root, MAX_KI_RADIUS_RATIO).map((packed) => ({
    id: packed.id,
    kind: 'kiSlot',
    label: '',
    cx: packed.cx,
    cy: packed.cy,
    r: packed.r,
    parent: typeNode,
    children: [],
  }));
};

/** Level 3: KI nodes packed inside the focused type node (same positions as slots when counts match). */
export const packKiLayout = (typeNode: TypeDiscoveryNode, kis: KiListItem[]): DiscoveryNode[] => {
  if (kis.length === 0) {
    return [];
  }

  const root: PackDatum = equalWeightRoot(kis.length);
  root.children = kis.map((ki) => ({
    circle: { id: getKiCircleId(ki), kind: 'ki', label: ki.title ?? ki.id },
    value: 1,
  }));

  const parent = { cx: typeNode.cx, cy: typeNode.cy, r: typeNode.r };
  const kiById = new Map(kis.map((ki) => [getKiCircleId(ki), ki] as const));

  return packChildrenInParent(parent, root, MAX_KI_RADIUS_RATIO).flatMap((packed) => {
    const ki = kiById.get(packed.id);
    if (ki === undefined) {
      return [];
    }
    const node: DiscoveryNode = {
      id: packed.id,
      kind: 'ki',
      label: ki.title ?? ki.id,
      ki,
      cx: packed.cx,
      cy: packed.cy,
      r: packed.r,
      parent: typeNode,
      children: [],
    };
    return [node];
  });
};