/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import {
  CAMERA_DURATION_MS,
  FIT_PADDING,
  INITIAL_VIEWPORT,
  MAX_ZOOM,
  MIN_ZOOM,
} from '../../constants';
import { useDiscoveryCamera } from './use_camera';

const mockFitView = jest.fn();
const mockSetViewport = jest.fn();

jest.mock('@xyflow/react', () => ({
  useReactFlow: () => ({
    fitView: (...args: Parameters<typeof mockFitView>) => mockFitView(...args),
    setViewport: (...args: Parameters<typeof mockSetViewport>) => mockSetViewport(...args),
  }),
}));

describe('useDiscoveryCamera', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('flyToFocus(undefined) resets the viewport with animation options', () => {
    const { result } = renderHook(() => useDiscoveryCamera());

    act(() => {
      result.current.flyToFocus(undefined);
    });

    expect(mockSetViewport).toHaveBeenCalledWith(INITIAL_VIEWPORT, {
      duration: CAMERA_DURATION_MS,
      interpolate: 'smooth',
    });
    expect(mockFitView).not.toHaveBeenCalled();
  });

  it('flyToFocus(nodeId) fits the view to that node', () => {
    const focusId = 'type:fact.query';
    const { result } = renderHook(() => useDiscoveryCamera());

    act(() => {
      result.current.flyToFocus(focusId);
    });

    expect(mockFitView).toHaveBeenCalledWith(
      expect.objectContaining({
        padding: FIT_PADDING,
        duration: CAMERA_DURATION_MS,
        interpolate: 'smooth',
        minZoom: MIN_ZOOM,
        maxZoom: MAX_ZOOM,
        nodes: [{ id: focusId }],
      })
    );
    expect(mockSetViewport).not.toHaveBeenCalled();
  });
});
