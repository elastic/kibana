/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../common/dreaming';
import type { KiListItem } from '../../../../common/http_api/knowledge_indicators';
import { getNodeVisibility, getRenderedNodes } from './get_node_visibility';
import { packKiLayout, packTypeLayout } from './pack_discovery_layout';

const layout = packTypeLayout([
  { type: `${FACT_TYPE_PREFIX}query`, count: 6 },
  { type: `${ENTITY_TYPE_PREFIX}user`, count: 4 },
]);

const factGroup = layout.groups.find((group) => group.kind === 'group' && group.group === 'fact');
const entityGroup = layout.groups.find((group) => group.kind === 'group' && group.group === 'entity');
const factType =
  factGroup?.children.find((node) => node.kind === 'type' && node.type === 'fact.query') ?? undefined;
const entityType =
  entityGroup?.children.find((node) => node.kind === 'type' && node.type === 'entity.user') ?? undefined;

describe('getNodeVisibility', () => {
  if (
    factGroup === undefined ||
    entityGroup === undefined ||
    factType === undefined ||
    entityType === undefined ||
    factType.kind !== 'type' ||
    entityType.kind !== 'type'
  ) {
    throw new Error('fixture layout incomplete');
  }

  const kis = packKiLayout(
    factType,
    [
      { id: 'a', index: 'idx', status: 'active' },
      { id: 'b', index: 'idx', status: 'active' },
    ] satisfies KiListItem[]
  );

  it('at root: groups visible, everything else hidden', () => {
    expect(getNodeVisibility(factGroup, { level: 'root' })).toBe('visible');
    expect(getNodeVisibility(factType, { level: 'root' })).toBe('hidden');
    expect(getNodeVisibility(kis[0] ?? factType, { level: 'root' })).toBe('hidden');
  });

  it('at group: container/dimmed groups, visible in-group types, KIs hidden', () => {
    const groupFocus = { level: 'group', group: 'fact' } as const;
    expect(getNodeVisibility(factGroup, groupFocus)).toBe('container');
    expect(getNodeVisibility(entityGroup, groupFocus)).toBe('dimmed');
    expect(getNodeVisibility(factType, groupFocus)).toBe('visible');
    expect(getNodeVisibility(entityType, groupFocus)).toBe('hidden');
    expect(getNodeVisibility(kis[0] ?? factType, groupFocus)).toBe('hidden');
  });

  it('at type: containers, dimmed siblings, visible KIs of focus', () => {
    const typeFocus = { level: 'type', group: 'fact', type: 'fact.query' } as const;
    expect(getNodeVisibility(factGroup, typeFocus)).toBe('container');
    expect(getNodeVisibility(factType, typeFocus)).toBe('container');
    expect(getNodeVisibility(entityGroup, typeFocus)).toBe('dimmed');
    expect(getNodeVisibility(entityType, typeFocus)).toBe('hidden');
    expect(getNodeVisibility(kis[0] ?? factType, typeFocus)).toBe('visible');
  });
});

describe('getRenderedNodes', () => {
  if (factGroup === undefined || factType === undefined || factType.kind !== 'type') {
    throw new Error('fixture layout incomplete');
  }

  const kis = packKiLayout(factType, [{ id: 'a', index: 'idx', status: 'active' } satisfies KiListItem]);

  it('orders paint layers and omits hidden nodes at group focus', () => {
    const rendered = getRenderedNodes({
      layout,
      focus: { level: 'group', group: 'fact' },
      kiNodes: [],
    });
    const kinds = rendered.map(({ node }) => node.kind);
    const firstGroupIndex = kinds.indexOf('group');
    const firstTypeIndex = kinds.indexOf('type');
    expect(firstGroupIndex).toBeLessThan(firstTypeIndex);
    expect(kinds).not.toContain('ki');
    expect(rendered.every(({ visibility }) => visibility !== 'hidden')).toBe(true);
  });

  it('includes KIs only at type focus', () => {
    const atGroup = getRenderedNodes({
      layout,
      focus: { level: 'group', group: 'fact' },
      kiNodes: kis,
    });
    const atType = getRenderedNodes({
      layout,
      focus: { level: 'type', group: 'fact', type: 'fact.query' },
      kiNodes: kis,
    });
    expect(atGroup.some(({ node }) => node.kind === 'ki')).toBe(false);
    expect(atType.some(({ node }) => node.kind === 'ki')).toBe(true);
  });
});