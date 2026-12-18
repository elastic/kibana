/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import type { Viewport } from '@xyflow/react';
import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import { CAMERA_DURATION_MS, ZOOM_ENTER_RATIO } from '../constants';
import { getNodeId } from '../helpers';
import { packTypeLayout } from '../graph/layout/pack_layout';
import type { DiscoveryLayout, DiscoveryNode } from '../types';
import { useDiscoveryFocus } from './use_discovery_focus';

const VIEWPORT_WIDTH = 1000;
const VIEWPORT_HEIGHT = 1000;

const mockFlyToFocus = jest.fn();
const mockGetState = jest.fn(() => ({ width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT }));
let mockViewportInitialized = true;

jest.mock('../graph/canvas/use_camera', () => ({
  useDiscoveryCamera: () => ({
    flyToFocus: mockFlyToFocus,
  }),
}));

jest.mock('@xyflow/react', () => ({
  useStoreApi: () => ({
    getState: mockGetState,
  }),
  useReactFlow: () => ({ viewportInitialized: mockViewportInitialized }),
}));

const layout = packTypeLayout([
  { type: `${FACT_TYPE_PREFIX}query`, count: 6 },
  { type: `${FACT_TYPE_PREFIX}policy`, count: 2 },
  { type: `${ENTITY_TYPE_PREFIX}user`, count: 4 },
]);

const factGroupId = getNodeId('group', 'fact');
const factQueryTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}query`);
const factPolicyTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}policy`);

interface FocusHookProps {
  layout: DiscoveryLayout;
  initialFocus?: string;
}

const renderFocusHook = (currentLayout = layout, initialFocus?: string) => {
  const initialProps: FocusHookProps = { layout: currentLayout, initialFocus };
  return renderHook(
    ({ layout: hookLayout, initialFocus: hookInitialFocus }: FocusHookProps) =>
      useDiscoveryFocus(hookLayout, hookInitialFocus),
    { initialProps }
  );
};

const viewportCentredOn = (x: number, y: number, zoom: number): Viewport => ({
  x: VIEWPORT_WIDTH / 2 - x * zoom,
  y: VIEWPORT_HEIGHT / 2 - y * zoom,
  zoom,
});

const zoomPastEnterRatio = ({ r }: Pick<DiscoveryNode, 'r'>): number =>
  (ZOOM_ENTER_RATIO * Math.min(VIEWPORT_WIDTH, VIEWPORT_HEIGHT)) / (2 * r) + 0.05;

const viewportRevealingNode = (node: DiscoveryNode): Viewport =>
  viewportCentredOn(node.cx, node.cy, zoomPastEnterRatio(node));

describe('useDiscoveryFocus', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockFlyToFocus.mockClear();
    mockGetState.mockClear();
    mockGetState.mockReturnValue({ width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT });
    mockViewportInitialized = true;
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

    const reducedLayout = packTypeLayout([{ type: `${FACT_TYPE_PREFIX}policy`, count: 2 }]);

    mockFlyToFocus.mockClear();

    rerender({ layout: reducedLayout });

    expect(result.current.focus).toBeUndefined();
    expect(mockFlyToFocus).toHaveBeenCalledWith(undefined);
  });

  it('sets focus when zoom reveals a circle centred on screen and does not call flyToFocus', () => {
    const queryType = layout.byId.get(factQueryTypeId);
    if (queryType === undefined) {
      throw new Error('expected query type in layout fixture');
    }
    const { result } = renderFocusHook();

    act(() => {
      result.current.revealFromViewport(viewportRevealingNode(queryType));
    });

    expect(result.current.focus).toBe(factQueryTypeId);
    expect(mockFlyToFocus).not.toHaveBeenCalled();
  });

  it('does not change focus when the viewport still implies the same reveal', () => {
    const queryType = layout.byId.get(factQueryTypeId);
    if (queryType === undefined) {
      throw new Error('expected query type in layout fixture');
    }
    const viewport = viewportRevealingNode(queryType);
    const { result } = renderFocusHook();

    act(() => {
      result.current.revealFromViewport(viewport);
    });
    expect(result.current.focus).toBe(factQueryTypeId);

    act(() => {
      result.current.revealFromViewport(viewport);
    });

    expect(result.current.focus).toBe(factQueryTypeId);
    expect(mockGetState).toHaveBeenCalledTimes(2);
  });

  it('cancels a pending zoom-out timeout when reveal goes deeper before the timeout fires', () => {
    const policyType = layout.byId.get(factPolicyTypeId);
    if (policyType === undefined) {
      throw new Error('expected policy type in layout fixture');
    }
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
      result.current.revealFromViewport(viewportRevealingNode(policyType));
    });

    act(() => {
      jest.advanceTimersByTime(CAMERA_DURATION_MS);
    });

    expect(result.current.focus).toBe(factPolicyTypeId);
  });

  it('moves focus up to the parent after a zoom reveal', () => {
    const queryType = layout.byId.get(factQueryTypeId);
    if (queryType === undefined) {
      throw new Error('expected query type in layout fixture');
    }
    const { result } = renderFocusHook();

    act(() => {
      result.current.revealFromViewport(viewportRevealingNode(queryType));
    });

    mockFlyToFocus.mockClear();

    act(() => {
      result.current.focusUp();
    });

    expect(mockFlyToFocus).toHaveBeenCalledWith(factGroupId);

    act(() => {
      jest.advanceTimersByTime(CAMERA_DURATION_MS);
    });

    expect(result.current.focus).toBe(factGroupId);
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

  describe('initialFocus', () => {
    it('starts with no focus and no flight by default', () => {
      const { result } = renderFocusHook();

      expect(result.current.focus).toBeUndefined();
      expect(mockFlyToFocus).not.toHaveBeenCalled();
    });

    it('starts focused on the node and flies there once the viewport exists', () => {
      mockViewportInitialized = false;
      const { result, rerender } = renderFocusHook(layout, factQueryTypeId);

      expect(result.current.focus).toBe(factQueryTypeId);
      expect(mockFlyToFocus).not.toHaveBeenCalled();

      mockViewportInitialized = true;
      rerender({ layout, initialFocus: factQueryTypeId });

      expect(mockFlyToFocus).toHaveBeenCalledTimes(1);
      expect(mockFlyToFocus).toHaveBeenCalledWith(factQueryTypeId);

      rerender({ layout, initialFocus: factQueryTypeId });

      expect(mockFlyToFocus).toHaveBeenCalledTimes(1);
    });

    it('flies on mount when the viewport already exists', () => {
      const { result } = renderFocusHook(layout, factQueryTypeId);

      expect(result.current.focus).toBe(factQueryTypeId);
      expect(mockFlyToFocus).toHaveBeenCalledTimes(1);
      expect(mockFlyToFocus).toHaveBeenCalledWith(factQueryTypeId);
    });

    it('ignores a node that is not in the layout', () => {
      const { result } = renderFocusHook(layout, getNodeId('type', `${FACT_TYPE_PREFIX}missing`));

      expect(result.current.focus).toBeUndefined();
      expect(mockFlyToFocus).not.toHaveBeenCalled();
    });

    it('treats focusUp from the initial focus as a zoom out to its parent', () => {
      const { result } = renderFocusHook(layout, factQueryTypeId);
      mockFlyToFocus.mockClear();

      act(() => {
        result.current.focusUp();
      });

      expect(mockFlyToFocus).toHaveBeenCalledWith(factGroupId);

      act(() => {
        jest.advanceTimersByTime(CAMERA_DURATION_MS);
      });

      expect(result.current.focus).toBe(factGroupId);
    });

    it('refocuses once when initialFocus changes after mount', () => {
      const { result, rerender } = renderFocusHook(layout, factQueryTypeId);
      mockFlyToFocus.mockClear();

      rerender({ layout, initialFocus: factPolicyTypeId });

      expect(result.current.focus).toBe(factPolicyTypeId);
      expect(mockFlyToFocus).toHaveBeenCalledTimes(1);
      expect(mockFlyToFocus).toHaveBeenCalledWith(factPolicyTypeId);

      rerender({ layout, initialFocus: factPolicyTypeId });

      expect(mockFlyToFocus).toHaveBeenCalledTimes(1);
    });

    it('leaves the focus alone when initialFocus changes to a node outside the layout', () => {
      const { result, rerender } = renderFocusHook(layout, factQueryTypeId);
      mockFlyToFocus.mockClear();

      rerender({ layout, initialFocus: getNodeId('type', `${FACT_TYPE_PREFIX}missing`) });

      expect(result.current.focus).toBe(factQueryTypeId);
      expect(mockFlyToFocus).not.toHaveBeenCalled();
    });

    it('keeps a later user focus when initialFocus is cleared', () => {
      const { result, rerender } = renderFocusHook(layout, factQueryTypeId);

      act(() => {
        result.current.goToFocus(factPolicyTypeId);
      });
      mockFlyToFocus.mockClear();

      rerender({ layout, initialFocus: undefined });

      expect(result.current.focus).toBe(factPolicyTypeId);
      expect(mockFlyToFocus).not.toHaveBeenCalled();
    });
  });
});
