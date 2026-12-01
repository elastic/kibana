/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hierarchy, pack } from 'd3-hierarchy';
import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../common/dreaming';
import type { KiTypeCount } from '../../../../common/http_api/ai_indices';
import type { KiListItem } from '../../../../common/http_api/knowledge_indicators';
import { getGroupLabel } from './discovery_labels';
import type { DiscoveryCircle, DiscoveryGroupId } from './discovery_types';

export const WORLD_SIZE = 2000;
/** Equal group bubble size as a fraction of the world square. */
const GROUP_CIRCLE_RADIUS_RATIO = 0.225;
/** Horizontal centres when both fact and entity groups are shown. */
const GROUP_CX_FACT_RATIO = 0.25;
const GROUP_CX_ENTITY_RATIO = 0.75;
const GROUP_CY_RATIO = 0.5;
/** Child pack fits in this fraction of the parent radius (title band at top). */
const CHILD_PACK_RADIUS_RATIO = 0.78;
/** Shifts the child pack centre downward to leave room for the parent title. */
const CHILD_PACK_CY_OFFSET_RATIO = 0.12;
/** Gap between sibling circles as a fraction of the parent radius. */
const SIBLING_PACK_PADDING_RATIO = 0.055;

const GROUP_IDS: Record<DiscoveryGroupId, string> = {
  fact: 'group:fact',
  entity: 'group:entity',
};

const GROUP_ORDER: readonly DiscoveryGroupId[] = ['fact', 'entity'];

type CircleMeta = Omit<DiscoveryCircle, 'cx' | 'cy' | 'r'>;

interface PackDatum {
  /** Missing on the invisible root. */
  circle?: CircleMeta;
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
): DiscoveryCircle[] => {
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

/** D3 pack of leaf children into the inset region below the parent title. */
const packChildrenInParent = (parent: ParentCircle, root: PackDatum): DiscoveryCircle[] => {
  const packRadius = parent.r * CHILD_PACK_RADIUS_RATIO;
  const packSize = packRadius * 2;
  const centreX = parent.cx;
  const centreY = parent.cy + parent.r * CHILD_PACK_CY_OFFSET_RATIO;
  const offsetX = centreX - packRadius;
  const offsetY = centreY - packRadius;
  const padding = parent.r * SIBLING_PACK_PADDING_RATIO;

  return packCircles(root, { size: packSize, padding, offsetX, offsetY });
};

const toTypeChildren = (group: DiscoveryGroupId, types: KiTypeCount[]): PackDatum => ({
  value: 0,
  children: types.map(({ type, count }) => ({
    circle: {
      id: `type:${type}`,
      kind: 'type',
      label: dropTypePrefix(type),
      count,
      parentId: GROUP_IDS[group],
    },
    // sqrt so one huge type doesn't shrink all the others
    value: Math.sqrt(count),
  })),
});

/** Levels 1 and 2: a circle per group (facts, entities), each holding one circle per type. */
export const packTypeLayout = (types: KiTypeCount[], size = WORLD_SIZE): DiscoveryCircle[] => {
  const groups = GROUP_ORDER.flatMap((group) => {
    const groupTypes = types.filter(({ type }) => getDiscoveryGroupId(type) === group);
    return groupTypes.length > 0 ? [{ group, groupTypes }] : [];
  });

  if (groups.length === 0) {
    return [];
  }

  const circles: DiscoveryCircle[] = [];

  groups.forEach(({ group, groupTypes }, index) => {
    const parent = getGroupCentre(size, index, groups.length);
    const groupCircle: DiscoveryCircle = {
      id: GROUP_IDS[group],
      kind: 'group',
      label: getGroupLabel(group),
      count: groupTypes.reduce((sum, { count }) => sum + count, 0),
      ...parent,
    };
    circles.push(groupCircle);
    circles.push(...packChildrenInParent(parent, toTypeChildren(group, groupTypes)));
  });

  return circles;
};

/** Level 3: KI circles packed inside the circle of the focused type. */
export const packKiLayout = (type: DiscoveryCircle, kis: KiListItem[]): DiscoveryCircle[] => {
  if (kis.length === 0) {
    return [];
  }

  const root: PackDatum = {
    value: 0,
    children: kis.map((ki) => ({
      circle: { id: getKiCircleId(ki), kind: 'ki', label: ki.title ?? ki.id, parentId: type.id },
      value: 1,
    })),
  };

  return packChildrenInParent(type, root);
};
