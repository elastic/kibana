/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import { getNodeId } from '../helpers';
import type { DiscoveryNode, GroupNode } from '../types';
import { toLayout } from '../graph/layout/pack_layout';
import { getGroupSummaries, getTypeSummaries } from './get_details_summaries';

const factGroupId = getNodeId('group', 'fact');
const entityGroupId = getNodeId('group', 'entity');

const makeGroupNode = (overrides: Partial<GroupNode> = {}): GroupNode => ({
  id: factGroupId,
  level: 'group',
  groupId: 'fact',
  key: 'fact',
  label: 'Facts',
  cx: 0,
  cy: 0,
  r: 40,
  ...overrides,
});

describe('getGroupSummaries', () => {
  it('returns groups in GROUPS display order with layout counts', () => {
    const factGroup = makeGroupNode({ id: factGroupId, count: 30 });
    const entityGroup = makeGroupNode({
      id: entityGroupId,
      groupId: 'entity',
      key: 'entity',
      label: 'Entities',
      count: 50,
    });
    const layout = toLayout([
      entityGroup,
      factGroup,
      {
        id: getNodeId('type', `${FACT_TYPE_PREFIX}a`),
        level: 'type',
        groupId: 'fact',
        key: `${FACT_TYPE_PREFIX}a`,
        label: 'A',
        count: 20,
        parentId: factGroupId,
        cx: 0,
        cy: 0,
        r: 10,
      },
      {
        id: getNodeId('type', `${FACT_TYPE_PREFIX}b`),
        level: 'type',
        groupId: 'fact',
        key: `${FACT_TYPE_PREFIX}b`,
        label: 'B',
        count: 10,
        parentId: factGroupId,
        cx: 0,
        cy: 0,
        r: 10,
      },
      {
        id: getNodeId('type', `${ENTITY_TYPE_PREFIX}host`),
        level: 'type',
        groupId: 'entity',
        key: `${ENTITY_TYPE_PREFIX}host`,
        label: 'Host',
        count: 50,
        parentId: entityGroupId,
        cx: 0,
        cy: 0,
        r: 10,
      },
    ] satisfies DiscoveryNode[]);

    expect(getGroupSummaries(layout)).toEqual([
      { node: factGroup, typeCount: 2, documentCount: 30 },
      { node: entityGroup, typeCount: 1, documentCount: 50 },
    ]);
  });

  it('sums child type counts when the group node has no count', () => {
    const group = makeGroupNode({ count: undefined });
    const layout = toLayout([
      group,
      {
        id: getNodeId('type', `${FACT_TYPE_PREFIX}x`),
        level: 'type',
        groupId: 'fact',
        key: `${FACT_TYPE_PREFIX}x`,
        label: 'X',
        count: 7,
        parentId: factGroupId,
        cx: 0,
        cy: 0,
        r: 10,
      },
      {
        id: getNodeId('type', `${FACT_TYPE_PREFIX}y`),
        level: 'type',
        groupId: 'fact',
        key: `${FACT_TYPE_PREFIX}y`,
        label: 'Y',
        count: 3,
        parentId: factGroupId,
        cx: 0,
        cy: 0,
        r: 10,
      },
    ] satisfies DiscoveryNode[]);

    expect(getGroupSummaries(layout)).toEqual([{ node: group, typeCount: 2, documentCount: 10 }]);
  });
});

describe('getTypeSummaries', () => {
  it('sorts types by document count descending then label ascending', () => {
    const group = makeGroupNode({ count: 31 });
    const layout = toLayout([
      group,
      {
        id: getNodeId('type', `${FACT_TYPE_PREFIX}low`),
        level: 'type',
        groupId: 'fact',
        key: `${FACT_TYPE_PREFIX}low`,
        label: 'low',
        count: 1,
        parentId: factGroupId,
        cx: 0,
        cy: 0,
        r: 10,
      },
      {
        id: getNodeId('type', `${FACT_TYPE_PREFIX}high`),
        level: 'type',
        groupId: 'fact',
        key: `${FACT_TYPE_PREFIX}high`,
        label: 'high',
        count: 20,
        parentId: factGroupId,
        cx: 0,
        cy: 0,
        r: 10,
      },
      {
        id: getNodeId('type', `${FACT_TYPE_PREFIX}beta`),
        level: 'type',
        groupId: 'fact',
        key: `${FACT_TYPE_PREFIX}beta`,
        label: 'beta',
        count: 10,
        parentId: factGroupId,
        cx: 0,
        cy: 0,
        r: 10,
      },
      {
        id: getNodeId('type', `${FACT_TYPE_PREFIX}alpha`),
        level: 'type',
        groupId: 'fact',
        key: `${FACT_TYPE_PREFIX}alpha`,
        label: 'alpha',
        count: 10,
        parentId: factGroupId,
        cx: 0,
        cy: 0,
        r: 10,
      },
    ] satisfies DiscoveryNode[]);

    expect(getTypeSummaries(layout, group).map(({ node }) => node.label)).toEqual([
      'high',
      'alpha',
      'beta',
      'low',
    ]);
  });
});
