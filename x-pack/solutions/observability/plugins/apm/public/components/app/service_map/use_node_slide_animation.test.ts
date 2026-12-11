/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useState } from 'react';
import { act, renderHook } from '@testing-library/react';
import type { Node } from '@xyflow/react';
import type { NodeMove } from '../../shared/service_map/animate_node_positions';
import { NODE_SLIDE_DURATION_MS } from './constants';
import { useNodeSlideAnimation } from './use_node_slide_animation';
import { useReducedMotion } from './use_reduced_motion';

jest.mock('./use_reduced_motion', () => ({
  useReducedMotion: jest.fn(),
}));

const createNode = (id: string, x: number, y: number): Node => ({
  id,
  position: { x, y },
  data: {},
});

const INITIAL_NODES = [createNode('a', 0, 0), createNode('b', 0, 100), createNode('c', 300, 300)];

const MOVES = new Map<string, NodeMove>([
  ['a', { from: { x: 0, y: 0 }, to: { x: 80, y: 0 } }],
  ['b', { from: { x: 0, y: 100 }, to: { x: 0, y: 180 } }],
]);

const renderSlide = () =>
  renderHook(() => {
    const [nodes, setNodes] = useState<Node[]>(INITIAL_NODES);
    return { nodes, setNodes, ...useNodeSlideAnimation(setNodes) };
  });

const getPosition = (nodes: Node[], id: string) => nodes.find((node) => node.id === id)?.position;

const advance = (ms: number) =>
  act(() => {
    jest.advanceTimersByTime(ms);
  });

describe('useNodeSlideAnimation', () => {
  let prefersReducedMotion: boolean;

  beforeEach(() => {
    jest.useFakeTimers();
    prefersReducedMotion = false;
    jest.mocked(useReducedMotion).mockImplementation(() => ({
      prefersReducedMotion,
      getAnimationDuration: (duration: number) => (prefersReducedMotion ? 0 : duration),
    }));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('slides the nodes to the end of their moves over the duration', () => {
    const { result } = renderSlide();

    act(() => result.current.slideNodes(MOVES));
    advance(NODE_SLIDE_DURATION_MS / 2);

    const halfway = getPosition(result.current.nodes, 'a');
    expect(halfway?.x).toBeGreaterThan(0);
    expect(halfway?.x).toBeLessThan(80);

    advance(NODE_SLIDE_DURATION_MS);

    expect(getPosition(result.current.nodes, 'a')).toEqual({ x: 80, y: 0 });
    expect(getPosition(result.current.nodes, 'b')).toEqual({ x: 0, y: 180 });
    expect(result.current.nodes[2]).toBe(INITIAL_NODES[2]);
  });

  it('stops setting nodes once the slide is over', () => {
    const { result } = renderSlide();

    act(() => result.current.slideNodes(MOVES));
    advance(NODE_SLIDE_DURATION_MS * 2);
    const { nodes } = result.current;
    advance(NODE_SLIDE_DURATION_MS);

    expect(result.current.nodes).toBe(nodes);
  });

  it('moves the nodes at once when the user prefers reduced motion', () => {
    prefersReducedMotion = true;
    const { result } = renderSlide();

    act(() => result.current.slideNodes(MOVES));

    expect(getPosition(result.current.nodes, 'a')).toEqual({ x: 80, y: 0 });
    expect(getPosition(result.current.nodes, 'b')).toEqual({ x: 0, y: 180 });
  });

  it('lets go of a node that something else moves while it slides', () => {
    const { result } = renderSlide();

    act(() => result.current.slideNodes(MOVES));
    advance(NODE_SLIDE_DURATION_MS / 4);
    act(() =>
      result.current.setNodes((nodes) =>
        nodes.map((node) => (node.id === 'b' ? { ...node, position: { x: 500, y: 500 } } : node))
      )
    );
    advance(NODE_SLIDE_DURATION_MS);

    expect(getPosition(result.current.nodes, 'a')).toEqual({ x: 80, y: 0 });
    expect(getPosition(result.current.nodes, 'b')).toEqual({ x: 500, y: 500 });
  });

  it('keeps sliding a node whose other properties change', () => {
    const { result } = renderSlide();

    act(() => result.current.slideNodes(MOVES));
    advance(NODE_SLIDE_DURATION_MS / 4);
    act(() =>
      result.current.setNodes((nodes) => nodes.map((node) => ({ ...node, selected: false })))
    );
    advance(NODE_SLIDE_DURATION_MS);

    expect(getPosition(result.current.nodes, 'a')).toEqual({ x: 80, y: 0 });
  });

  it('puts the sliding nodes at the end of their moves when finished early, except those given', () => {
    const { result } = renderSlide();

    act(() => result.current.slideNodes(MOVES));
    advance(NODE_SLIDE_DURATION_MS / 4);
    const bWhenFinished = getPosition(result.current.nodes, 'b');
    act(() => result.current.finishSlide(new Set(['b'])));

    expect(getPosition(result.current.nodes, 'a')).toEqual({ x: 80, y: 0 });
    expect(getPosition(result.current.nodes, 'b')).toEqual(bWhenFinished);

    const { nodes } = result.current;
    advance(NODE_SLIDE_DURATION_MS);
    expect(result.current.nodes).toBe(nodes);
  });

  it('finishes the nodes of a slide that a new slide does not move', () => {
    const { result } = renderSlide();

    act(() => result.current.slideNodes(MOVES));
    advance(NODE_SLIDE_DURATION_MS / 4);
    const b = getPosition(result.current.nodes, 'b');
    if (!b) {
      throw new Error('b is missing');
    }
    act(() => result.current.slideNodes(new Map([['b', { from: b, to: { x: 40, y: 400 } }]])));

    expect(getPosition(result.current.nodes, 'a')).toEqual({ x: 80, y: 0 });

    advance(NODE_SLIDE_DURATION_MS * 2);
    expect(getPosition(result.current.nodes, 'b')).toEqual({ x: 40, y: 400 });
  });

  it('stops when the component unmounts', () => {
    const cancelAnimationFrameSpy = jest.spyOn(window, 'cancelAnimationFrame');
    const { result, unmount } = renderSlide();

    act(() => result.current.slideNodes(MOVES));
    unmount();

    expect(cancelAnimationFrameSpy).toHaveBeenCalled();
    cancelAnimationFrameSpy.mockRestore();
  });
});
