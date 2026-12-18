/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { FACT_TYPE_PREFIX } from '../../../../../../common/dreaming';
import { CAMERA_DURATION_MS, FIT_PADDING, INITIAL_VIEWPORT } from '../../constants';
import { getNodeId } from '../../helpers';
import { packTypeLayout } from '../layout/pack_layout';
import { useDiscoveryCamera } from './use_camera';

const mockFitBounds = jest.fn();
const mockSetViewport = jest.fn();

jest.mock('@xyflow/react', () => ({
  useReactFlow: () => ({
    fitBounds: (...args: Parameters<typeof mockFitBounds>) => mockFitBounds(...args),
    setViewport: (...args: Parameters<typeof mockSetViewport>) => mockSetViewport(...args),
  }),
}));

const layout = packTypeLayout([{ type: `${FACT_TYPE_PREFIX}query`, count: 6 }]);
const factTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}query`);
const factTypeNode = layout.byId.get(factTypeId);

if (factTypeNode === undefined) {
  throw new Error('expected fact type in layout fixture');
}

describe('useDiscoveryCamera', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('flyToFocus(undefined) resets the viewport with animation options', () => {
    const { result } = renderHook(() => useDiscoveryCamera(layout));

    act(() => {
      result.current.flyToFocus(undefined);
    });

    expect(mockSetViewport).toHaveBeenCalledWith(INITIAL_VIEWPORT, {
      duration: CAMERA_DURATION_MS,
      interpolate: 'smooth',
    });
    expect(mockFitBounds).not.toHaveBeenCalled();
  });

  it('flyToFocus(nodeId) fits bounds from layout when the node exists', () => {
    const { result } = renderHook(() => useDiscoveryCamera(layout));

    act(() => {
      result.current.flyToFocus(factTypeId);
    });

    expect(mockFitBounds).toHaveBeenCalledWith(
      {
        x: factTypeNode.cx - factTypeNode.r,
        y: factTypeNode.cy - factTypeNode.r,
        width: 2 * factTypeNode.r,
        height: 2 * factTypeNode.r,
      },
      {
        padding: FIT_PADDING,
        duration: CAMERA_DURATION_MS,
        interpolate: 'smooth',
      }
    );
    expect(mockSetViewport).not.toHaveBeenCalled();
  });

  it('flyToFocus(nodeId) is a no-op when the node is missing from layout', () => {
    const { result } = renderHook(() => useDiscoveryCamera(layout));

    act(() => {
      result.current.flyToFocus('type:missing');
    });

    expect(mockFitBounds).not.toHaveBeenCalled();
    expect(mockSetViewport).not.toHaveBeenCalled();
  });
});
