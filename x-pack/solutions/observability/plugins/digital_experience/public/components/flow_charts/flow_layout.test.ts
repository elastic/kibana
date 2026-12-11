/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { layoutFlow } from './flow_layout';
import type { FlowChartLink, FlowChartNode } from './types';

const options = { nodeWidth: 10, columnGap: 285, height: 200, nodePadding: 10, minNodeHeight: 4 };

const nodes: FlowChartNode[] = [
  { id: 'start', label: 'Start', column: 0, value: 10 },
  { id: 'a', label: 'A', column: 1, value: 6 },
  { id: 'b', label: 'B', column: 1, value: 2 },
  { id: 'exit1', label: 'Exit', column: 1, value: 2, kind: 'exit' },
  { id: 'exit2', label: 'Exit', column: 2, value: 6, kind: 'exit' },
];
const links: FlowChartLink[] = [
  { source: 'start', target: 'a', value: 6 },
  { source: 'start', target: 'b', value: 2 },
  { source: 'start', target: 'exit1', value: 2 },
  { source: 'a', target: 'exit2', value: 6 },
];

describe('layoutFlow', () => {
  const layout = layoutFlow(nodes, links, options);
  const box = (id: string) => layout.boxes.find(({ node }) => node.id === id);

  it('places one column per index across the width', () => {
    expect(layout.columns).toBe(3);
    expect(layout.width).toBe(3 * 10 + 2 * 285);
    expect(box('start')?.x).toBe(0);
    expect(box('a')?.x).toBe(295);
    expect(box('exit2')?.x).toBe(590);
  });

  it('makes nodes as tall as their values at one scale, never below the minimum', () => {
    const scale = (box('start')?.height ?? 0) / 10;
    expect((box('a')?.height ?? 0) / 6).toBeCloseTo(scale);
    expect((box('exit2')?.height ?? 0) / 6).toBeCloseTo(scale);
    const thin = layoutFlow([{ id: 'x', label: 'X', column: 0, value: 0.001 }, { id: 'y', label: 'Y', column: 0, value: 1000 }], [], options);
    expect(thin.boxes.find(({ node }) => node.id === 'x')?.height).toBe(4);
  });

  it('fits the tallest column in the height', () => {
    expect(layout.height).toBeLessThanOrEqual(options.height + 1e-9);
  });

  it('stacks default nodes by value, then the exit', () => {
    expect(box('a')?.y).toBe(0);
    expect(box('b')?.y).toBeGreaterThan(box('a')?.y ?? 0);
    expect(box('exit1')?.y).toBeGreaterThan(box('b')?.y ?? 0);
  });

  it('draws a ribbon per link as thick as its value, from the right of its source to the left of its target', () => {
    expect(layout.ribbons).toHaveLength(4);
    const ribbon = layout.ribbons.find(({ link }) => link.target === 'a');
    const scale = (box('start')?.height ?? 0) / 10;
    expect(ribbon?.thickness).toBeCloseTo(6 * scale);
    expect(ribbon?.path.startsWith('M10,')).toBe(true);
    expect(ribbon?.path).toContain(' 295,');
  });

  it('stacks the ribbons that leave a node within it', () => {
    const leaving = layout.ribbons.filter(({ link }) => link.source === 'start');
    expect(leaving.reduce((sum, { thickness }) => sum + thickness, 0)).toBeCloseTo(box('start')?.height ?? 0);
  });

  it('supports many-to-many links, including across columns', () => {
    const many = layoutFlow(
      [
        { id: 'a', label: 'A', column: 0, value: 4 },
        { id: 'b', label: 'B', column: 0, value: 4 },
        { id: 'c', label: 'C', column: 1, value: 4 },
        { id: 'd', label: 'D', column: 1, value: 4 },
        { id: 'e', label: 'E', column: 2, value: 4 },
      ],
      [
        { source: 'a', target: 'c', value: 2 },
        { source: 'a', target: 'd', value: 2 },
        { source: 'b', target: 'c', value: 2 },
        { source: 'b', target: 'd', value: 2 },
        { source: 'a', target: 'e', value: 1 },
      ],
      options
    );
    expect(many.ribbons).toHaveLength(5);
    many.ribbons.forEach(({ path }) => expect(path).toMatch(/^M[\d.]+,[\d.]+ C/));
  });

  it('ignores links to unknown nodes or without a value', () => {
    const ignored = layoutFlow(nodes, [{ source: 'start', target: 'nowhere', value: 1 }, { source: 'start', target: 'a', value: 0 }], options);
    expect(ignored.ribbons).toEqual([]);
  });

  it('is empty without nodes', () => {
    expect(layoutFlow([], [], options)).toEqual({ columns: 0, width: 0, height: 0, boxes: [], ribbons: [] });
  });
});
