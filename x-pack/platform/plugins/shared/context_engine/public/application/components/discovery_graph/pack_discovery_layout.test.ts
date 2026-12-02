/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FACT_TYPE_PREFIX } from '../../../../common/dreaming';
import type { KiListItem } from '../../../../common/http_api/knowledge_indicators';
import {
  getKiCircleId,
  packKiLayout,
  packTypeLayout,
  WORLD_SIZE,
} from './pack_discovery_layout';

const factType = (name: string, count: number) => ({
  type: `${FACT_TYPE_PREFIX}${name}`,
  count,
});

describe('packTypeLayout', () => {
  it('builds groups with type children and parent pointers', () => {
    const layout = packTypeLayout([
      factType('query', 12),
      factType('policy', 4),
    ]);

    expect(layout.groups).toHaveLength(1);
    const factGroup = layout.groups[0];
    expect(factGroup.kind).toBe('group');
    expect(factGroup.id).toBe('group:fact');
    expect(factGroup.children).toHaveLength(2);
    expect(factGroup.children.every((child) => child.parent === factGroup)).toBe(true);
    expect(layout.byId.get('group:fact')).toBe(factGroup);
    expect(layout.byId.get('type:fact.query')).toBe(factGroup.children[0]);
    expect(layout.worldBounds).toEqual({
      x: 0,
      y: 0,
      width: WORLD_SIZE,
      height: WORLD_SIZE,
    });
  });
});

describe('packKiLayout', () => {
  const layout = packTypeLayout([factType('query', 8)]);
  const typeNode = layout.groups[0].children[0];
  if (typeNode.kind !== 'type') {
    throw new Error('expected a type node');
  }

  it('packs KI circles inside the type node with parent links', () => {
    const mockKis: KiListItem[] = Array.from({ length: 5 }, (_, index) => ({
      id: `ki-${index}`,
      index: 'idx-a',
      status: 'active',
    }));
    const kis = packKiLayout(typeNode, mockKis);
    expect(kis).toHaveLength(5);
    expect(kis.every((node) => node.kind === 'ki' && node.parent === typeNode)).toBe(true);
    expect(new Set(kis.map(({ cx, cy }) => `${cx},${cy}`)).size).toBe(5);
  });

  it('builds stable KI ids and labels', () => {
    const ki: KiListItem = { id: 'abc', index: 'memories', status: 'active', title: 'Title' };
    const nodes = packKiLayout(typeNode, [ki]);
    expect(nodes[0]?.id).toBe(getKiCircleId(ki));
    expect(nodes[0]?.label).toBe('Title');
  });
});