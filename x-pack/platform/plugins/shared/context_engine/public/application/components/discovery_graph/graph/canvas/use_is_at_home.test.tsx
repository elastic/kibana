/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { INITIAL_VIEWPORT } from '../../constants';
import { useIsAtHome } from './use_is_at_home';

type Transform = [number, number, number];

let mockTransform: Transform = [INITIAL_VIEWPORT.x, INITIAL_VIEWPORT.y, INITIAL_VIEWPORT.zoom];

jest.mock('@xyflow/react', () => ({
  useViewportStore: (selector: (state: { transform: Transform }) => boolean) =>
    selector({ transform: mockTransform }),
}));

describe('useIsAtHome', () => {
  it('is true at the initial viewport', () => {
    mockTransform = [INITIAL_VIEWPORT.x, INITIAL_VIEWPORT.y, INITIAL_VIEWPORT.zoom];
    const { result } = renderHook(() => useIsAtHome());
    expect(result.current).toBe(true);
  });

  it('is true within position and zoom tolerance', () => {
    mockTransform = [0.5, 0.5, INITIAL_VIEWPORT.zoom + 0.0005];
    const { result } = renderHook(() => useIsAtHome());
    expect(result.current).toBe(true);
  });

  it('is false after panning away from home', () => {
    mockTransform = [INITIAL_VIEWPORT.x + 5, INITIAL_VIEWPORT.y, INITIAL_VIEWPORT.zoom];
    const { result } = renderHook(() => useIsAtHome());
    expect(result.current).toBe(false);
  });

  it('is false after zooming away from home', () => {
    mockTransform = [INITIAL_VIEWPORT.x, INITIAL_VIEWPORT.y, INITIAL_VIEWPORT.zoom + 0.01];
    const { result } = renderHook(() => useIsAtHome());
    expect(result.current).toBe(false);
  });
});
