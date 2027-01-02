/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Rect } from '@xyflow/react';
import type { ServiceMapNode } from '../../../../common/service_map';
import { NODE_HEIGHT, NODE_WIDTH } from '../../../../common/service_map/constants';
import { getServiceMapViewTarget } from './get_service_map_view_target';

const makeNode = (x: number, y: number, overrides: Partial<ServiceMapNode> = {}): ServiceMapNode =>
  ({
    id: `${x}-${y}`,
    position: { x, y },
    data: {},
    ...overrides,
  }) as ServiceMapNode;

const VIEWPORT = { viewportWidth: 1200, viewportHeight: 600 };
const EMPTY_BOUNDS: Rect = { x: 0, y: 0, width: 0, height: 0 };

describe('getServiceMapViewTarget', () => {
  it('fits when there are no visible nodes', () => {
    expect(
      getServiceMapViewTarget({ ...VIEWPORT, visibleNodes: [], bounds: EMPTY_BOUNDS })
    ).toEqual({ kind: 'fit' });
  });

  it('fits when the pane has not been measured yet', () => {
    expect(
      getServiceMapViewTarget({
        viewportWidth: 0,
        viewportHeight: 0,
        visibleNodes: [makeNode(0, 0)],
        bounds: { x: 0, y: 0, width: 200, height: 80 },
      })
    ).toEqual({ kind: 'fit' });
  });

  it('fits a small graph that comfortably fits the viewport', () => {
    const visibleNodes = [makeNode(0, 0), makeNode(300, 0), makeNode(0, 200), makeNode(300, 200)];
    const bounds: Rect = { x: 0, y: 0, width: 500, height: 280 };
    expect(getServiceMapViewTarget({ ...VIEWPORT, visibleNodes, bounds })).toEqual({ kind: 'fit' });
  });

  it('centers on the median node for a large sprawling graph', () => {
    const visibleNodes = [
      makeNode(0, 0),
      makeNode(100, 0),
      makeNode(200, 0),
      makeNode(100, 100),
      makeNode(50_000, 30_000),
    ];
    const bounds: Rect = { x: 0, y: 0, width: 50_200, height: 30_080 };

    const target = getServiceMapViewTarget({ ...VIEWPORT, visibleNodes, bounds });

    expect(target.kind).toBe('center');
    if (target.kind === 'center') {
      // Nodes without a size have the size of a layout slot
      expect(target.x).toBe(100 + NODE_WIDTH / 2);
      expect(target.y).toBe(0 + NODE_HEIGHT / 2);
    }
  });

  it('leaves out the members of an open group, whose positions are relative to their box', () => {
    const visibleNodes = [
      makeNode(0, 0),
      makeNode(100, 0),
      makeNode(200, 0),
      makeNode(50_000, 30_000),
      // Members sit near (0, 0) inside the box, which would drag the median there.
      makeNode(24, 72, { id: 'm1', parentId: 'box' }),
      makeNode(24, 200, { id: 'm2', parentId: 'box' }),
      makeNode(24, 330, { id: 'm3', parentId: 'box' }),
    ];
    const bounds: Rect = { x: 0, y: 0, width: 50_200, height: 30_080 };

    const target = getServiceMapViewTarget({ ...VIEWPORT, visibleNodes, bounds });

    // Median of the four top-level nodes only: left edges 0, 100, 200, 50_000 → 150.
    expect(target).toEqual({ kind: 'center', x: 150 + NODE_WIDTH / 2, y: NODE_HEIGHT / 2 });
  });
});
