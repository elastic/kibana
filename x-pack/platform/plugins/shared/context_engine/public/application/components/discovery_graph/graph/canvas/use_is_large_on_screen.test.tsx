/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useIsLargeOnScreen } from './use_is_large_on_screen';

type Transform = [number, number, number];

const MIN_RADIUS_PX = 40;

let mockTransform: Transform = [0, 0, 0.5];

jest.mock('@xyflow/react', () => ({
  useViewportStore: (selector: (state: { transform: Transform }) => boolean) =>
    selector({ transform: mockTransform }),
}));

describe('useIsLargeOnScreen', () => {
  it('is false when the radius is below the minimum on screen', () => {
    mockTransform = [0, 0, 0.5];

    const { result } = renderHook(() => useIsLargeOnScreen(79, MIN_RADIUS_PX));

    expect(result.current).toBe(false);
  });

  it('is true when the radius reaches the minimum on screen', () => {
    mockTransform = [0, 0, 0.5];

    const { result } = renderHook(() => useIsLargeOnScreen(80, MIN_RADIUS_PX));

    expect(result.current).toBe(true);
  });

  it('becomes true when zooming in', () => {
    mockTransform = [0, 0, 2];

    const { result } = renderHook(() => useIsLargeOnScreen(20, MIN_RADIUS_PX));

    expect(result.current).toBe(true);
  });
});
