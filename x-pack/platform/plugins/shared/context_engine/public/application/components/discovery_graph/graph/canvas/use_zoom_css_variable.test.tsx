/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import React from 'react';
import { INITIAL_VIEWPORT, ZOOM_CSS_VARIABLE } from '../../constants';
import { useZoomCssVariable } from './use_zoom_css_variable';

type StoreListener = (state: { transform: readonly [number, number, number] }) => void;

const mockGetState = jest.fn<{ transform: readonly [number, number, number] }, []>();
const mockSubscribe = jest.fn<() => void, [StoreListener]>();
const mockUnsubscribe = jest.fn();

jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual('@xyflow/react');
  return {
    ...actual,
    useStoreApi: () => ({
      getState: mockGetState,
      subscribe: mockSubscribe,
    }),
  };
});

const ZoomHost = (): React.ReactElement => {
  const ref = useZoomCssVariable();
  return <div ref={ref} data-test-subj="zoomHost" />;
};

describe('useZoomCssVariable', () => {
  beforeEach(() => {
    mockGetState.mockReset();
    mockSubscribe.mockReset();
    mockUnsubscribe.mockReset();
    mockSubscribe.mockReturnValue(mockUnsubscribe);
    mockGetState.mockReturnValue({
      transform: [0, 0, INITIAL_VIEWPORT.zoom],
    });
  });

  it('sets the zoom CSS variable from the store and updates it on zoom changes', () => {
    let listener: StoreListener | undefined;
    mockSubscribe.mockImplementation((onStoreChange) => {
      listener = onStoreChange;
      return mockUnsubscribe;
    });

    const { getByTestId } = render(
      <ReactFlowProvider>
        <ZoomHost />
      </ReactFlowProvider>
    );

    const host = getByTestId('zoomHost');
    expect(host.style.getPropertyValue(ZOOM_CSS_VARIABLE)).toBe(String(INITIAL_VIEWPORT.zoom));

    listener?.({ transform: [0, 0, 0.5] });
    expect(host.style.getPropertyValue(ZOOM_CSS_VARIABLE)).toBe('0.5');

    listener?.({ transform: [0, 0, 0.5] });
    expect(host.style.getPropertyValue(ZOOM_CSS_VARIABLE)).toBe('0.5');
  });
});
