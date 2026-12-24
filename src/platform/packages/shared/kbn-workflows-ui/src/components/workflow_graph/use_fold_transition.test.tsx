/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { act, renderHook } from '@testing-library/react';
import type { Node } from '@xyflow/react';
import { useFoldTransition } from './use_fold_transition';
import { SECTION_TOGGLE_WINDOW_MS } from './use_section_toggle_animation';

const mockPrefersReducedMotion = jest.fn(() => false);
jest.mock('./use_insert_layout_animation', () => ({
  prefersReducedMotion: () => mockPrefersReducedMotion(),
}));

const step = (id: string, y: number): Node => ({
  id,
  position: { x: 0, y },
  data: { step: { name: id } },
  style: { width: 100, height: 40 },
});
const card = (id: string, memberStepNames: string[], y = 0): Node => ({
  id,
  position: { x: 0, y },
  data: { step: { name: id }, section: { memberStepNames } },
});

const unfolded = [step('a', 0), step('b', 100), step('c', 200)];
const folded = [step('a', 0), card('fold', ['b', 'c'], 100)];

const setup = () =>
  renderHook((props) => useFoldTransition(props), {
    initialProps: { nodes: unfolded, edges: [], lodKey: '0:' as string | undefined },
  });

describe('useFoldTransition', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockPrefersReducedMotion.mockReturnValue(false);
  });
  afterEach(() => jest.useRealTimers());

  it('passes the layout through while the key does not change', () => {
    const { result } = setup();
    expect(result.current.nodes).toBe(unfolded);
    expect(result.current.isAnimating).toBe(false);
  });

  it('gathers the folded steps on the old layout first, then shows the new one', () => {
    const { result, rerender } = setup();
    rerender({ nodes: folded, edges: [], lodKey: '1:x' });

    // Step one: the old layout, with b and c transparent and in the same place.
    const first = new Map(result.current.nodes.map((node) => [node.id, node]));
    expect(first.has('fold')).toBe(false);
    expect(first.get('b')?.style?.opacity).toBe(0);
    expect(first.get('b')?.position).toEqual(first.get('c')?.position);
    expect(result.current.lodKey).toBe('0:');
    expect(result.current.isAnimating).toBe(true);

    // Step two: the new layout, under the new key.
    act(() => {
      jest.advanceTimersByTime(SECTION_TOGGLE_WINDOW_MS);
    });
    expect(result.current.nodes).toBe(folded);
    expect(result.current.lodKey).toBe('1:x');
    expect(result.current.isAnimating).toBe(true);

    act(() => {
      jest.advanceTimersByTime(SECTION_TOGGLE_WINDOW_MS);
    });
    expect(result.current.isAnimating).toBe(false);
  });

  it('goes straight to the new layout when it unfolds, and still animates the glide', () => {
    const { result, rerender } = setup();
    rerender({ nodes: folded, edges: [], lodKey: '1:x' });
    act(() => {
      jest.advanceTimersByTime(SECTION_TOGGLE_WINDOW_MS * 2);
    });

    rerender({ nodes: unfolded, edges: [], lodKey: '0:' });
    expect(result.current.nodes).toBe(unfolded);
    expect(result.current.lodKey).toBe('0:');
    expect(result.current.isAnimating).toBe(true);
    act(() => {
      jest.advanceTimersByTime(SECTION_TOGGLE_WINDOW_MS);
    });
    expect(result.current.isAnimating).toBe(false);
  });

  it('does nothing for someone who asks for reduced motion', () => {
    mockPrefersReducedMotion.mockReturnValue(true);
    const { result, rerender } = setup();
    rerender({ nodes: folded, edges: [], lodKey: '1:x' });
    expect(result.current.nodes).toBe(folded);
    expect(result.current.lodKey).toBe('1:x');
    expect(result.current.isAnimating).toBe(false);
  });

  it('starts over from the layout it last showed when the key changes again mid-transition', () => {
    const { result, rerender } = setup();
    rerender({ nodes: folded, edges: [], lodKey: '1:x' });
    act(() => {
      jest.advanceTimersByTime(SECTION_TOGGLE_WINDOW_MS);
    });
    // Now showing `folded`; a further fold gathers steps of `folded`, not of `unfolded`.
    const more = [card('fold2', ['a', 'fold'], 0)];
    rerender({ nodes: more, edges: [], lodKey: '2:y' });
    const gathered = new Map(result.current.nodes.map((node) => [node.id, node]));
    expect(gathered.has('fold')).toBe(true);
    expect(gathered.get('fold')?.style?.opacity).toBe(0);
    expect(result.current.lodKey).toBe('1:x');
  });
});
