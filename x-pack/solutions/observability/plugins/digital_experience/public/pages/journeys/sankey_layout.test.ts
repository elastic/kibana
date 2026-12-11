/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { layoutSankey } from './sankey_layout';
import type { JourneyNode } from '../../../common/journey';

const node = (
  id: string,
  step: number,
  sessions: number,
  kind: JourneyNode['kind'] = 'page'
): JourneyNode => ({ id, step, sessions, kind, page: kind === 'page' ? id.split(':')[1] : '' });

const options = { width: 600, height: 200, nodeWidth: 10, nodePadding: 10 };

const nodes = [
  node('0:/', 0, 10),
  node('1:/a', 1, 6),
  node('1:/b', 1, 2),
  node('1:exit', 1, 2, 'exit'),
  node('2:exit', 2, 6, 'exit'),
];
const links = [
  { source: '0:/', target: '1:/a', sessions: 6 },
  { source: '0:/', target: '1:/b', sessions: 2 },
  { source: '0:/', target: '1:exit', sessions: 2 },
  { source: '1:/a', target: '2:exit', sessions: 6 },
];

describe('layoutSankey', () => {
  const layout = layoutSankey({ nodes, links }, options);
  const box = (id: string) => layout.boxes.find(({ node: { id: boxId } }) => boxId === id);

  it('places one column per step across the width', () => {
    expect(layout.columns).toBe(3);
    expect(box('0:/')?.x).toBe(0);
    expect(box('1:/a')?.x).toBe(295);
    expect(box('2:exit')?.x).toBe(590);
  });

  it('makes each node as tall as its sessions, at one scale for all columns', () => {
    const scale = (box('0:/')?.height ?? 0) / 10;
    expect((box('1:/a')?.height ?? 0) / 6).toBeCloseTo(scale);
    expect((box('2:exit')?.height ?? 0) / 6).toBeCloseTo(scale);
  });

  it('fits the busiest column, with its padding, in the height', () => {
    const column = layout.boxes.filter(({ node: { step } }) => step === 1);
    const used = Math.max(...column.map(({ y, height }) => y + height));
    expect(used).toBeLessThanOrEqual(options.height + 1e-9);
  });

  it('stacks the busiest pages first and the exit last in a column', () => {
    const first = box('1:/a');
    const second = box('1:/b');
    const exit = box('1:exit');
    expect(first?.y).toBe(0);
    expect(second?.y).toBeGreaterThan(first?.y ?? 0);
    expect(exit?.y).toBeGreaterThan(second?.y ?? 0);
  });

  it('draws a ribbon per link, as thick as its sessions, from the right of its source to the left of its target', () => {
    expect(layout.ribbons).toHaveLength(4);
    const ribbon = layout.ribbons.find(({ link }) => link.target === '1:/a');
    const scale = (box('0:/')?.height ?? 0) / 10;
    expect(ribbon?.thickness).toBeCloseTo(6 * scale);
    expect(ribbon?.path.startsWith('M10,')).toBe(true);
    expect(ribbon?.path.endsWith(`${box('1:/a')?.x},${ribbon?.path.split(',').pop()}`)).toBe(true);
  });

  it('stacks the ribbons leaving a node without overlap, within the node', () => {
    const source = box('0:/');
    const leaving = layout.ribbons.filter(({ link }) => link.source === '0:/');
    const total = leaving.reduce((sum, { thickness }) => sum + thickness, 0);
    expect(total).toBeCloseTo(source?.height ?? 0);
  });

  it('is empty without nodes', () => {
    const empty = layoutSankey({ nodes: [], links: [] }, options);
    expect(empty).toEqual({ columns: 0, nodeWidth: 10, boxes: [], ribbons: [] });
  });
});
