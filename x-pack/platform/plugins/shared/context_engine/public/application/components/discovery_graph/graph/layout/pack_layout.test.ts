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
import { DEFAULT_DISCOVERY_GRAPH_SETTINGS } from '../../settings/defaults';
import type { LayoutSettings } from '../../settings/types';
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

const defaultLayoutSettings = DEFAULT_DISCOVERY_GRAPH_SETTINGS.layout;
const defaultKiSettings = {
  layout: DEFAULT_DISCOVERY_GRAPH_SETTINGS.layout,
  geometry: DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry,
};

const layoutWith = (overrides: Partial<LayoutSettings>): LayoutSettings => ({
  ...defaultLayoutSettings,
  ...overrides,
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

const minCenterDistance = (nodes: readonly DiscoveryNode[]): number => {
  let min = Number.POSITIVE_INFINITY;
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      if (a === undefined || b === undefined) {
        continue;
      }
      min = Math.min(min, distance(a, b));
    }
  }
  return min;
};

describe('packTypeLayout', () => {
  it('builds groups with summed counts and typed children', () => {
    const layout = packTypeLayout(
      [factType('query', 12), factType('policy', 4), entityType('user', 3)],
      defaultLayoutSettings
    );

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

  it('omits groups that have no types', () => {
    const layout = packTypeLayout([factType('only', 1)], defaultLayoutSettings);
    const groupIds = layout.nodes.filter(({ level }) => level === 'group').map(({ id }) => id);
    expect(groupIds).toEqual([getNodeId('group', 'fact')]);
    expect(groupIds).not.toContain(getNodeId('group', 'entity'));
  });

  it('keeps only the biggest types of a group', () => {
    const extra = 5;
    const total = MAX_TYPES_PER_GROUP + extra;
    // Counts total, total - 1, ..., 1, so the smallest `extra` types must be dropped.
    const layout = packTypeLayout(
      [
        ...Array.from({ length: total }, (_, index) => factType(`t${index}`, total - index)),
        entityType('user', 2),
      ],
      defaultLayoutSettings
    );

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
    const layout = packTypeLayout(
      [
        factType('a', 40),
        factType('b', 20),
        factType('c', 10),
        entityType('x', 30),
        entityType('y', 15),
      ],
      defaultLayoutSettings
    );

    for (const node of layout.nodes) {
      expect(isInsideWorld(node)).toBe(true);
    }

    for (const siblings of siblingSets(layout.nodes)) {
      expect(siblingsOverlap(siblings)).toBe(false);
    }
  });

  it('gives sibling types equal radii when typeSizeScale is equal', () => {
    const layout = packTypeLayout(
      [factType('big', 500), factType('small', 1)],
      layoutWith({ typeSizeScale: 'equal' })
    );
    const big = layout.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}big`));
    const small = layout.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}small`));
    expect(big?.r).toBeCloseTo(small?.r ?? 0, 5);
  });

  it('sizes types by count when typeSizeScale is linear', () => {
    const layout = packTypeLayout(
      [factType('big', 400), factType('small', 4)],
      layoutWith({ typeSizeScale: 'linear' })
    );
    const big = layout.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}big`));
    const small = layout.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}small`));
    expect((big?.r ?? 0) > (small?.r ?? 0)).toBe(true);
  });

  it('uses log1p for type pack weight when typeSizeScale is log', () => {
    const linear = packTypeLayout(
      [factType('a', 1_000), factType('b', 10)],
      layoutWith({ typeSizeScale: 'linear' })
    );
    const logged = packTypeLayout(
      [factType('a', 1_000), factType('b', 10)],
      layoutWith({ typeSizeScale: 'log' })
    );
    const linearBig = linear.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}a`))?.r ?? 0;
    const linearSmall = linear.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}b`))?.r ?? 0;
    const logBig = logged.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}a`))?.r ?? 0;
    const logSmall = logged.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}b`))?.r ?? 0;
    expect(linearBig - linearSmall).toBeGreaterThan(logBig - logSmall);
  });

  it('matches the legacy layout with default layout settings', () => {
    const types = [factType('query', 12), entityType('user', 3)];
    const reference = packTypeLayout(types, defaultLayoutSettings);
    const again = packTypeLayout(types, {
      ...defaultLayoutSettings,
      typeSizeScale: 'sqrt',
    });
    expect(again).toEqual(reference);
  });

  it('separates siblings more when packPadding increases', () => {
    const types = [factType('a', 20), factType('b', 20)];
    const tight = packTypeLayout(types, layoutWith({ packPadding: 20 }));
    const loose = packTypeLayout(types, layoutWith({ packPadding: 400 }));
    const tightA = tight.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}a`));
    const tightB = tight.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}b`));
    const looseA = loose.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}a`));
    const looseB = loose.byId.get(getNodeId('type', `${FACT_TYPE_PREFIX}b`));
    if (
      tightA === undefined ||
      tightB === undefined ||
      looseA === undefined ||
      looseB === undefined
    ) {
      throw new Error('expected fact type nodes');
    }
    const gap = (a: DiscoveryNode, b: DiscoveryNode) => distance(a, b) - a.r - b.r;
    expect(gap(looseA, looseB)).toBeGreaterThan(gap(tightA, tightB));
  });
});

describe('packKiLayout', () => {
  const typeLayout = packTypeLayout([factType('query', 8)], defaultLayoutSettings);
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
    expect(packKiLayout(typeNode, [], defaultKiSettings)).toEqual([]);
  });

  it('packs KIs inside the type circle with shared radius and parent links', () => {
    const kis = packKiLayout(typeNode, mockKis, defaultKiSettings);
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

    const titled = packKiLayout(typeNode, [withTitle], defaultKiSettings)[0];
    const untitled = packKiLayout(typeNode, [withoutTitle], defaultKiSettings)[0];
    expect(titled?.label).toBe('Title');
    expect(untitled?.label).toBe('xyz');
    expect(titled?.id).toBe(getNodeId('ki', 'memories:abc'));
  });

  it('is deterministic across calls', () => {
    const first = packKiLayout(typeNode, mockKis, defaultKiSettings);
    const second = packKiLayout(typeNode, mockKis, defaultKiSettings);
    expect(second).toEqual(first);
  });

  it('centers KI dots in pack cells when kiPositionJitter is 0', () => {
    const scattered = packKiLayout(typeNode, mockKis, defaultKiSettings);
    const centered = packKiLayout(typeNode, mockKis, {
      ...defaultKiSettings,
      layout: layoutWith({ kiPositionJitter: 0 }),
    });
    expect(centered).not.toEqual(scattered);
    expect(
      centered.some((ki, index) => {
        const scatteredKi = scattered[index];
        if (scatteredKi === undefined) {
          return false;
        }
        return ki.cx !== scatteredKi.cx || ki.cy !== scatteredKi.cy;
      })
    ).toBe(true);
  });

  it('packs KIs on equal slots when kiSizeVariation is 0', () => {
    const jitterOff = layoutWith({ kiSizeVariation: 0, kiPositionJitter: 0 });
    const varied = layoutWith({ kiSizeVariation: 1, kiPositionJitter: 0 });
    const rigid = packKiLayout(typeNode, mockKis, {
      layout: jitterOff,
      geometry: DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry,
    });
    const organic = packKiLayout(typeNode, mockKis, {
      layout: varied,
      geometry: DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry,
    });
    const rigidRadii = new Set(rigid.map(({ r }) => r));
    expect(rigidRadii.size).toBe(1);
    expect(rigid.map(({ cx, cy }) => `${cx},${cy}`)).not.toEqual(
      organic.map(({ cx, cy }) => `${cx},${cy}`)
    );
  });

  it('separates KI pack cells more when kiPackPadding increases', () => {
    const geometry = DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry;
    const tight = packKiLayout(typeNode, mockKis, {
      layout: layoutWith({ kiPackPadding: 0, kiPositionJitter: 0 }),
      geometry,
    });
    const loose = packKiLayout(typeNode, mockKis, {
      layout: layoutWith({ kiPackPadding: 80, kiPositionJitter: 0 }),
      geometry,
    });
    expect(minCenterDistance(loose)).toBeGreaterThan(minCenterDistance(tight));
  });

  it('respects kiMaxRadiusRatio from geometry settings', () => {
    const smallCap = packKiLayout(typeNode, mockKis, {
      layout: defaultLayoutSettings,
      geometry: {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry,
        kiMaxRadiusRatio: 0.05,
      },
    });
    const kiRadius = smallCap[0]?.r ?? 0;
    expect(kiRadius).toBeLessThanOrEqual(typeNode.r * 0.05 + FLOAT_EPSILON);
  });
});
