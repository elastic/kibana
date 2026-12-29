/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEdgeLabelFlowPosition } from './get_edge_label_position';

const PATH_LENGTH = 100;
const mockGetPointAtLength = jest.fn((length: number) => ({ x: length, y: 0 }));

// jsdom does not implement SVG path geometry.
beforeAll(() => {
  Object.defineProperty(SVGElement.prototype, 'getTotalLength', {
    configurable: true,
    value: () => PATH_LENGTH,
  });
  Object.defineProperty(SVGElement.prototype, 'getPointAtLength', {
    configurable: true,
    value: mockGetPointAtLength,
  });
});

describe('getEdgeLabelFlowPosition', () => {
  const source = { cx: 0, cy: 0 };
  const target = { cx: 300, cy: 50 };

  it('returns the point at the given distance along the edge', () => {
    expect(getEdgeLabelFlowPosition(source, target, 20)).toEqual({ x: 20, y: 0 });
  });

  it('caps the distance at the middle of the edge', () => {
    expect(getEdgeLabelFlowPosition(source, target, 80)).toEqual({ x: PATH_LENGTH / 2, y: 0 });
  });
});
