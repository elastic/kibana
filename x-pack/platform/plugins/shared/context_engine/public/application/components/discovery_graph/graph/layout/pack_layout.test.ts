/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../../common/dreaming';
import type { KiListItem } from '../../../../../../common/http_api/knowledge_indicators';
import {
  KI_AREA_RATIO,
  KI_DOT_RADIUS_RATIO,
  MAX_TYPES_PER_GROUP,
  WORLD_SIZE,
} from '../../constants';
import { getNodeId } from '../../helpers';
import type { DiscoveryNode } from '../../types';
import { packKiLayout, packTypeLayout } from './pack_layout';

const factType = (name: string, count: number) => ({
  type: `${FACT_TYPE_PREFIX}${name}`,
  count,
});

const entityType = (name: string, count: number) => ({
  type: `${ENTITY_TYPE_PREFIX}${name}`,
  count,
});

const FLOAT_EPSILON = 1e-6;

const distance = (a: DiscoveryNode, b: DiscoveryNode): number => {
  const dx = a.cx - b.cx;
  const dy = a.cy - b.cy;
  return Math.sqrt(dx * dx + dy * dy);
};

const siblingsOverlap = (nodes: readonly DiscoveryNode[]): boolean => {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      if (a === undefined || b === undefined) {
        continue;
      }
      if (distance(a, b) < a.r + b.r - FLOAT_EPSILON) {
        return true;
      }
    }
  }
  return false;
};

const minDotSeparationGap = (nodes: readonly DiscoveryNode[]): number => {
  let minGap = Number.POSITIVE_INFINITY;
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      if (a === undefined || b === undefined || a.dotR === undefined || b.dotR === undefined) {
        continue;
      }
      const gap = distance(a, b) - a.dotR - b.dotR;
      minGap = Math.min(minGap, gap);
    }
  }
  return minGap;
};

const kiList = (count: number): KiListItem[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `ki-${index}`,
    index: 'idx-a',
    status: 'active',
  }));

const isInsideWorld = (node: DiscoveryNode): boolean =>
  node.cx - node.r >= -FLOAT_EPSILON &&
  node.cx + node.r <= WORLD_SIZE + FLOAT_EPSILON &&
  node.cy - node.r >= -FLOAT_EPSILON &&
  node.cy + node.r <= WORLD_SIZE + FLOAT_EPSILON;

const siblingSets = (nodes: readonly DiscoveryNode[]): DiscoveryNode[][] => {
  const byParent = new Map<string | undefined, DiscoveryNode[]>();
  for (const node of nodes) {
    const key = node.parentId;
    const list = byParent.get(key);
    if (list === undefined) {
      byParent.set(key, [node]);
    } else {
      list.push(node);
    }
  }
  return [...byParent.values()].filter((set) => set.length > 1);
};

describe('packTypeLayout', () => {
  it('builds groups with summed counts and typed children', () => {
    const layout = packTypeLayout([
      factType('query', 12),
      factType('policy', 4),
      entityType('user', 3),
    ]);

    const factGroupId = getNodeId('group', 'fact');
    const factGroup = layout.byId.get(factGroupId);
    expect(factGroup?.level).toBe('group');
    expect(factGroup?.count).toBe(16);

    const queryType = layout.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}query`));
    const policyType = layout.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}policy`));
    expect(queryType?.parentId).toBe(factGroupId);
    expect(queryType?.label).toBe('query');
    expect(policyType?.parentId).toBe(factGroupId);
    expect(policyType?.label).toBe('policy');
    expect(factGroup?.groupId).toBe('fact');
    expect(queryType?.groupId).toBe('fact');
    expect(policyType?.groupId).toBe('fact');
    expect(factGroup?.ki).toBeUndefined();
    expect(queryType?.ki).toBeUndefined();
    expect(policyType?.ki).toBeUndefined();

    const entityGroup = layout.byId.get(getNodeId('group', 'entity'));
    const userType = layout.byId.get(getNodeId('type', `${ENTITY_TYPE_PREFIX}user`));
    expect(entityGroup?.groupId).toBe('entity');
    expect(userType?.groupId).toBe('entity');
  });

  it('formats type labels like the list view', () => {
    const layout = packTypeLayout([factType('learning_goal', 1), entityType('person.name', 1)]);

    expect(layout.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}learning_goal`))?.label).toBe(
      'learning goal'
    );
    expect(layout.byId.get(getNodeId('type', `${ENTITY_TYPE_PREFIX}person.name`))?.label).toBe(
      'person name'
    );
  });

  it('omits groups that have no types', () => {
    const layout = packTypeLayout([factType('only', 1)]);
    const groupIds = layout.nodes.filter(({ level }) => level === 'group').map(({ id }) => id);
    expect(groupIds).toEqual([getNodeId('group', 'fact')]);
    expect(groupIds).not.toContain(getNodeId('group', 'entity'));
  });

  it('keeps only the biggest types of a group', () => {
    const extra = 5;
    const total = MAX_TYPES_PER_GROUP + extra;
    // Counts total, total - 1, ..., 1, so the smallest `extra` types must be dropped.
    const layout = packTypeLayout([
      ...Array.from({ length: total }, (_, index) => factType(`t${index}`, total - index)),
      entityType('user', 2),
    ]);

    const typeNodes = layout.nodes.filter(({ level }) => level === 'type');
    const factTypeNodes = typeNodes.filter(
      ({ parentId }) => parentId === getNodeId('group', 'fact')
    );
    expect(factTypeNodes).toHaveLength(MAX_TYPES_PER_GROUP);
    expect(layout.byId.has(getNodeId('type', `${FACT_TYPE_PREFIX}t0`))).toBe(true);
    expect(layout.byId.has(getNodeId('type', `${FACT_TYPE_PREFIX}t${total - 1}`))).toBe(false);
    expect(typeNodes).toHaveLength(MAX_TYPES_PER_GROUP + 1);
    expect(layout.byId.get(getNodeId('group', 'fact'))?.count).toBe((total * (total + 1)) / 2);
  });

  it('keeps sibling circles disjoint and inside world bounds', () => {
    const layout = packTypeLayout([
      factType('a', 40),
      factType('b', 20),
      factType('c', 10),
      entityType('x', 30),
      entityType('y', 15),
    ]);

    for (const node of layout.nodes) {
      expect(isInsideWorld(node)).toBe(true);
    }

    for (const siblings of siblingSets(layout.nodes)) {
      expect(siblingsOverlap(siblings)).toBe(false);
    }
  });
});

describe('packKiLayout', () => {
  const typeLayout = packTypeLayout([factType('query', 8)]);
  const typeNode = typeLayout.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}query`));
  if (typeNode === undefined) {
    throw new Error('expected fact query type node');
  }

  const mockKis = kiList(5);
  const expectedDotR = typeNode.r * KI_DOT_RADIUS_RATIO;
  const kiPackRadius = typeNode.r * KI_AREA_RATIO;

  it('returns an empty list when there are no KIs', () => {
    expect(packKiLayout(typeNode, [])).toEqual([]);
  });

  it('packs KIs inside the type diamond with fixed dot radius and parent links', () => {
    const kis = packKiLayout(typeNode, mockKis);
    expect(kis).toHaveLength(5);

    for (const ki of kis) {
      expect(ki.parentId).toBe(typeNode.id);
      expect(ki.level).toBe('ki');
      expect(ki.groupId).toBe('fact');
      expect(ki.dotR).toBe(expectedDotR);
      const sourceKi = mockKis.find((item) => item.id === ki.ki?.id);
      expect(sourceKi).toBeDefined();
      if (sourceKi !== undefined) {
        expect(ki.ki).toEqual({ id: sourceKi.id, index: sourceKi.index });
      }
      const dist = Math.hypot(ki.cx - typeNode.cx, ki.cy - typeNode.cy);
      expect(dist + (ki.dotR ?? 0)).toBeLessThanOrEqual(kiPackRadius + FLOAT_EPSILON);
    }

    expect(new Set(kis.map(({ cx, cy }) => `${cx},${cy}`)).size).toBe(5);
  });

  it('uses the same dot radius regardless of KI count', () => {
    const two = packKiLayout(typeNode, kiList(2));
    const hundred = packKiLayout(typeNode, kiList(100));

    for (const ki of [...two, ...hundred]) {
      expect(ki.dotR).toBe(expectedDotR);
    }
  });

  it('keeps dot centres disjoint for one hundred KIs', () => {
    const kis = packKiLayout(typeNode, kiList(100));
    const minGap = minDotSeparationGap(kis);
    expect(minGap).toBeGreaterThanOrEqual(-FLOAT_EPSILON);
  });

  it('uses title when present and falls back to id', () => {
    const withTitle: KiListItem = {
      id: 'abc',
      index: 'memories',
      status: 'active',
      title: 'Title',
    };
    const withoutTitle: KiListItem = { id: 'xyz', index: 'memories', status: 'active' };

    const titled = packKiLayout(typeNode, [withTitle])[0];
    const untitled = packKiLayout(typeNode, [withoutTitle])[0];
    expect(titled?.label).toBe('Title');
    expect(untitled?.label).toBe('xyz');
    expect(titled?.id).toBe(getNodeId('ki', 'memories:abc'));
  });

  it('is deterministic across calls', () => {
    const first = packKiLayout(typeNode, mockKis);
    const second = packKiLayout(typeNode, mockKis);
    expect(second).toEqual(first);
  });
});
