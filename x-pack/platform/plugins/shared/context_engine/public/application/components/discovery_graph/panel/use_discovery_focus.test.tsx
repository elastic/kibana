/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import { CAMERA_DURATION_MS } from '../constants';
import { getNodeId } from '../helpers';
import { packTypeLayout } from '../graph/layout/pack_layout';
import { DEFAULT_DISCOVERY_GRAPH_SETTINGS } from '../settings/defaults';
import { useDiscoveryFocus } from './use_discovery_focus';

const mockFlyToFocus = jest.fn();

jest.mock('../graph/canvas/use_camera', () => ({
  useDiscoveryCamera: () => ({
    flyToFocus: mockFlyToFocus,
  }),
}));

const defaultPackSettings = {
  layout: DEFAULT_DISCOVERY_GRAPH_SETTINGS.layout,
  geometry: DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry,
};

const layout = packTypeLayout(
  [
    { type: `${FACT_TYPE_PREFIX}query`, count: 6 },
    { type: `${FACT_TYPE_PREFIX}policy`, count: 2 },
    { type: `${ENTITY_TYPE_PREFIX}user`, count: 4 },
  ],
  defaultPackSettings
);

const factGroupId = getNodeId('group', 'fact');
const factQueryTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}query`);
const factPolicyTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}policy`);

const renderFocusHook = (currentLayout = layout) =>
  renderHook(({ layout: hookLayout }) => useDiscoveryFocus(hookLayout), {
    initialProps: { layout: currentLayout },
  });

describe('useDiscoveryFocus', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockFlyToFocus.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('sets focus immediately when zooming in and calls flyToFocus', () => {
    const { result } = renderFocusHook();

    act(() => {
      result.current.goToFocus(factGroupId);
    });

    expect(mockFlyToFocus).toHaveBeenCalledWith(factGroupId);
    expect(result.current.focus).toBe(factGroupId);
  });

  it('defers focus until the camera duration when zooming out', () => {
    const { result } = renderFocusHook();

    act(() => {
      result.current.goToFocus(factGroupId);
    });
    act(() => {
      result.current.goToFocus(factQueryTypeId);
    });

    mockFlyToFocus.mockClear();

    act(() => {
      result.current.goToFocus(undefined);
    });

    expect(mockFlyToFocus).toHaveBeenCalledWith(undefined);
    expect(result.current.focus).toBe(factQueryTypeId);

    act(() => {
      jest.advanceTimersByTime(CAMERA_DURATION_MS);
    });

    expect(result.current.focus).toBeUndefined();
  });

  it('cancels a pending zoom-out timeout when goToFocus is called again', () => {
    const { result } = renderFocusHook();

    act(() => {
      result.current.goToFocus(factGroupId);
    });
    act(() => {
      result.current.goToFocus(factQueryTypeId);
    });

    act(() => {
      result.current.goToFocus(undefined);
    });

    act(() => {
      result.current.goToFocus(factPolicyTypeId);
    });

    expect(result.current.focus).toBe(factPolicyTypeId);

    act(() => {
      jest.advanceTimersByTime(CAMERA_DURATION_MS);
    });

    expect(result.current.focus).toBe(factPolicyTypeId);
  });

  it('keeps going up on repeated focusUp during zoom-out and stops at the root', () => {
    const { result } = renderFocusHook();

    act(() => {
      result.current.goToFocus(factQueryTypeId);
    });

    mockFlyToFocus.mockClear();

    act(() => {
      result.current.focusUp();
    });
    act(() => {
      result.current.focusUp();
    });
    act(() => {
      result.current.focusUp();
    });

    expect(mockFlyToFocus).toHaveBeenCalledTimes(2);
    expect(mockFlyToFocus).toHaveBeenLastCalledWith(undefined);
    expect(result.current.focus).toBe(factQueryTypeId);

    act(() => {
      jest.advanceTimersByTime(CAMERA_DURATION_MS);
    });

    expect(result.current.focus).toBeUndefined();
  });

  it('moves focus up to the parent and is a no-op at the root', () => {
    const { result } = renderFocusHook();

    act(() => {
      result.current.focusUp();
    });
    expect(result.current.focus).toBeUndefined();

    act(() => {
      result.current.goToFocus(factQueryTypeId);
    });

    mockFlyToFocus.mockClear();

    act(() => {
      result.current.focusUp();
    });

    expect(mockFlyToFocus).toHaveBeenCalledWith(factGroupId);
    expect(result.current.focus).toBe(factQueryTypeId);

    act(() => {
      jest.advanceTimersByTime(CAMERA_DURATION_MS);
    });

    expect(result.current.focus).toBe(factGroupId);
  });

  it('clears focus when the focused node disappears from the layout', () => {
    const { result, rerender } = renderFocusHook();

    act(() => {
      result.current.goToFocus(factQueryTypeId);
    });

    expect(result.current.focus).toBe(factQueryTypeId);

    const reducedLayout = packTypeLayout(
      [{ type: `${FACT_TYPE_PREFIX}policy`, count: 2 }],
      defaultPackSettings
    );

    mockFlyToFocus.mockClear();

    rerender({ layout: reducedLayout });

    expect(result.current.focus).toBeUndefined();
    expect(mockFlyToFocus).toHaveBeenCalledWith(undefined);
  });

  it('clears the pending timeout on unmount', () => {
    const { result, unmount } = renderFocusHook();

    act(() => {
      result.current.goToFocus(factGroupId);
    });
    act(() => {
      result.current.goToFocus(factQueryTypeId);
    });
    act(() => {
      result.current.goToFocus(undefined);
    });

    expect(jest.getTimerCount()).toBe(1);

    unmount();

    expect(jest.getTimerCount()).toBe(0);
  });
});
