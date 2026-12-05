/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../../common/dreaming';
import type { KiListItem } from '../../../../../../common/http_api/knowledge_indicators';
import { KI_MAX_RADIUS_RATIO, MAX_TYPES_PER_GROUP, WORLD_SIZE } from '../../constants';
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
  });

  it('indexes every node in byId', () => {
    const layout = packTypeLayout([factType('query', 5), entityType('user', 2)]);
    expect(layout.nodes.length).toBeGreaterThan(0);
    for (const node of layout.nodes) {
      expect(layout.byId.get(node.id)).toBe(node);
    }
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

  const mockKis: KiListItem[] = Array.from({ length: 5 }, (_, index) => ({
    id: `ki-${index}`,
    index: 'idx-a',
    status: 'active',
  }));

  it('returns an empty list when there are no KIs', () => {
    expect(packKiLayout(typeNode, [])).toEqual([]);
  });

  it('packs KIs inside the type circle with shared radius and parent links', () => {
    const kis = packKiLayout(typeNode, mockKis);
    expect(kis).toHaveLength(5);

    const radii = new Set(kis.map(({ r }) => r));
    expect(radii.size).toBe(1);

    const kiRadius = kis[0]?.r ?? 0;
    expect(kiRadius).toBeLessThanOrEqual(typeNode.r * KI_MAX_RADIUS_RATIO + FLOAT_EPSILON);

    for (const ki of kis) {
      expect(ki.parentId).toBe(typeNode.id);
      expect(ki.level).toBe('ki');
      const dist = Math.hypot(ki.cx - typeNode.cx, ki.cy - typeNode.cy);
      expect(dist + ki.r).toBeLessThanOrEqual(typeNode.r + FLOAT_EPSILON);
    }

    expect(new Set(kis.map(({ cx, cy }) => `${cx},${cy}`)).size).toBe(5);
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
