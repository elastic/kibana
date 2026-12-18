/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Node } from '@xyflow/react';
import { getConvergedNodes } from './get_converged_nodes';

const step = (id: string, x: number, y: number, extra: Partial<Node> = {}): Node => ({
  id,
  position: { x, y },
  data: { step: { name: id } },
  style: { width: 100, height: 40 },
  ...extra,
});
const card = (id: string, memberStepNames: string[]): Node => ({
  id,
  position: { x: 0, y: 0 },
  data: { step: { name: id }, section: { memberStepNames } },
});

describe('getConvergedNodes', () => {
  it('gathers the steps a new card stands for at their middle, transparent, and leaves the rest', () => {
    const previous = [step('a', 0, 0), step('b', 0, 100), step('c', 0, 200), step('d', 0, 300)];
    const next = [step('a', 0, 0), card('fold', ['b', 'c']), step('d', 0, 150)];
    const result = getConvergedNodes(previous, next);

    expect(result).toBeDefined();
    const byId = new Map(result?.map((node) => [node.id, node]));
    // The 40px-tall b and c are centred at y=120 and y=220, so they gather around y=170.
    expect(byId.get('b')?.position).toEqual({ x: 0, y: 150 });
    expect(byId.get('c')?.position).toEqual({ x: 0, y: 150 });
    expect(byId.get('b')?.style?.opacity).toBe(0);
    expect(byId.get('a')).toBe(previous[0]);
    expect(byId.get('d')).toBe(previous[3]);
  });

  it('returns undefined when no new card hides steps that were shown', () => {
    const previous = [step('a', 0, 0), card('fold', ['b', 'c'])];
    // The card was already there: this is not a fold.
    expect(
      getConvergedNodes(previous, [step('a', 0, 0), card('fold', ['b', 'c'])])
    ).toBeUndefined();
    // An unfold: the next layout has the steps and no card.
    expect(getConvergedNodes(previous, [step('a', 0, 0), step('b', 0, 50)])).toBeUndefined();
  });

  it('only fades steps nested inside a hidden step: they move with it', () => {
    const previous = [
      step('loop', 0, 0),
      step('inner', 10, 10, { parentId: 'loop' }),
      step('other', 0, 300),
    ];
    const next = [card('fold', ['loop', 'inner']), step('other', 0, 100)];
    const byId = new Map(getConvergedNodes(previous, next)?.map((node) => [node.id, node]));
    expect(byId.get('inner')?.position).toEqual({ x: 10, y: 10 });
    expect(byId.get('inner')?.style?.opacity).toBe(0);
    expect(byId.get('loop')?.style?.opacity).toBe(0);
  });

  it('does not change the nodes it was given', () => {
    const previous = [step('b', 0, 100), step('c', 0, 200)];
    const snapshot = JSON.stringify(previous);
    getConvergedNodes(previous, [card('fold', ['b', 'c'])]);
    expect(JSON.stringify(previous)).toBe(snapshot);
  });
});
