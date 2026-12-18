/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getNodeId } from '../../helpers';
import type { GroupNode, KiNode, TypeNode } from '../../types';
import { getEdgeLine } from './get_edge_line';

const group = (overrides: Partial<GroupNode> & Pick<GroupNode, 'cx' | 'cy' | 'r'>): GroupNode => ({
  id: getNodeId('group', 'fact'),
  level: 'group',
  groupId: 'fact',
  key: 'fact',
  label: 'Facts',
  parentId: undefined,
  ...overrides,
});

const type = (overrides: Partial<TypeNode> & Pick<TypeNode, 'cx' | 'cy' | 'r'>): TypeNode => ({
  id: getNodeId('type', 'fact.query'),
  level: 'type',
  groupId: 'fact',
  key: 'fact.query',
  label: 'Query',
  parentId: getNodeId('group', 'fact'),
  ...overrides,
});

const ki = (overrides: Partial<KiNode> & Pick<KiNode, 'cx' | 'cy'>): KiNode => ({
  id: getNodeId('ki', 'idx:a'),
  level: 'ki',
  groupId: 'fact',
  key: 'idx:a',
  label: 'KI A',
  parentId: getNodeId('type', 'fact.query'),
  r: 20,
  dotR: 4,
  ki: { id: 'a', index: 'idx' },
  ...overrides,
});

describe('getEdgeLine', () => {
  it('returns undefined when centres coincide', () => {
    const node = ki({ cx: 10, cy: 10 });
    expect(
      getEdgeLine(node, { ...node, id: getNodeId('ki', 'idx:b'), key: 'idx:b' })
    ).toBeUndefined();
  });

  it('returns undefined when shape boundaries overlap', () => {
    const source = ki({ cx: 0, cy: 0, dotR: 10 });
    const target = ki({ cx: 15, cy: 0, dotR: 10, id: getNodeId('ki', 'idx:b'), key: 'idx:b' });
    expect(getEdgeLine(source, target)).toBeUndefined();
  });

  it('insets a horizontal segment by dot radius', () => {
    const source = ki({ cx: 0, cy: 0, dotR: 5 });
    const target = ki({ cx: 100, cy: 0, dotR: 3, id: getNodeId('ki', 'idx:b'), key: 'idx:b' });
    expect(getEdgeLine(source, target)).toEqual({ x1: 5, y1: 0, x2: 97, y2: 0 });
  });

  it('uses zero inset when a KI dot radius is missing', () => {
    const source = ki({ cx: 0, cy: 0, dotR: undefined });
    const target = group({ cx: 50, cy: 0, r: 20 });
    expect(getEdgeLine(source, target)).toEqual({ x1: 0, y1: 0, x2: 30, y2: 0 });
  });

  it('insets a circle by its radius along the segment', () => {
    const source = group({ cx: 0, cy: 0, r: 30 });
    const target = group({
      cx: 0,
      cy: 120,
      r: 20,
      id: getNodeId('group', 'entity'),
      key: 'entity',
      groupId: 'entity',
    });
    expect(getEdgeLine(source, target)).toEqual({ x1: 0, y1: 30, x2: 0, y2: 100 });
  });

  it('insets a diamond using the axis-sum formula on a diagonal', () => {
    const source = type({ cx: 0, cy: 0, r: 10 });
    const target = type({ cx: 40, cy: 40, r: 10 });
    const dx = target.cx - source.cx;
    const dy = target.cy - source.cy;
    const distance = Math.hypot(dx, dy);
    const ux = dx / distance;
    const uy = dy / distance;
    const inset = source.r / (Math.abs(ux) + Math.abs(uy));

    expect(getEdgeLine(source, target)).toEqual({
      x1: source.cx + ux * inset,
      y1: source.cy + uy * inset,
      x2: target.cx - ux * inset,
      y2: target.cy - uy * inset,
    });
  });
});
