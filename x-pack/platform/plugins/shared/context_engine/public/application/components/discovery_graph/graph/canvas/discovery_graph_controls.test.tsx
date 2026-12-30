/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import React from 'react';
import { ZOOM_STEP_DURATION_MS } from '../../constants';
import { DiscoveryGraphControls } from './discovery_graph_controls';

const mockZoomIn = jest.fn();
const mockZoomOut = jest.fn();
const mockGetViewport = jest.fn();
const mockUseIsAtHome = jest.fn<boolean, []>();

jest.mock('@xyflow/react', () => ({
  useReactFlow: () => ({
    zoomIn: mockZoomIn,
    zoomOut: mockZoomOut,
    getViewport: mockGetViewport,
  }),
}));

const VIEWPORT = { x: 10, y: 20, zoom: 2 };

jest.mock('./use_is_at_home', () => ({
  useIsAtHome: () => mockUseIsAtHome(),
}));

const defaultProps = () => ({
  canFocusUp: true,
  onFocusUp: jest.fn(),
  onHome: jest.fn(),
  onUserMove: jest.fn(),
});

const renderControls = (overrides: Partial<ReturnType<typeof defaultProps>> = {}) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <DiscoveryGraphControls {...defaultProps()} {...overrides} />
      </I18nProvider>
    </EuiProvider>
  );

describe('DiscoveryGraphControls', () => {
  beforeEach(() => {
    mockZoomIn.mockReset().mockResolvedValue(true);
    mockZoomOut.mockReset().mockResolvedValue(true);
    mockGetViewport.mockReset().mockReturnValue(VIEWPORT);
    mockUseIsAtHome.mockReset();
    mockUseIsAtHome.mockReturnValue(false);
  });

  it('zooms in with the step duration when Zoom in is clicked', async () => {
    const user = userEvent.setup();
    renderControls();

    await user.click(screen.getByTestId('contextDiscoveryGraphZoomIn'));

    expect(mockZoomIn).toHaveBeenCalledWith({ duration: ZOOM_STEP_DURATION_MS });
  });

  it('zooms out with the step duration when Zoom out is clicked', async () => {
    const user = userEvent.setup();
    renderControls();

    await user.click(screen.getByTestId('contextDiscoveryGraphZoomOut'));

    expect(mockZoomOut).toHaveBeenCalledWith({ duration: ZOOM_STEP_DURATION_MS });
  });

  it('reports the viewport once the Zoom in animation ends', async () => {
    const user = userEvent.setup();
    const onUserMove = jest.fn();
    renderControls({ onUserMove });

    await user.click(screen.getByTestId('contextDiscoveryGraphZoomIn'));

    await waitFor(() => expect(onUserMove).toHaveBeenCalledWith(VIEWPORT));
  });

  it('reports the viewport once the Zoom out animation ends', async () => {
    const user = userEvent.setup();
    const onUserMove = jest.fn();
    renderControls({ onUserMove });

    await user.click(screen.getByTestId('contextDiscoveryGraphZoomOut'));

    await waitFor(() => expect(onUserMove).toHaveBeenCalledWith(VIEWPORT));
  });

  it('calls onFocusUp when Back one level is clicked', async () => {
    const user = userEvent.setup();
    const onFocusUp = jest.fn();
    renderControls({ onFocusUp, canFocusUp: true });

    await user.click(screen.getByTestId('contextDiscoveryGraphGoUp'));

    expect(onFocusUp).toHaveBeenCalledTimes(1);
  });

  it('disables Reset zoom when the camera is at home', () => {
    mockUseIsAtHome.mockReturnValue(true);
    renderControls();

    expect(screen.getByTestId('contextDiscoveryGraphHome')).toBeDisabled();
  });

  it('enables Reset zoom when the camera moved away from home', () => {
    renderControls();

    expect(screen.getByTestId('contextDiscoveryGraphHome')).toBeEnabled();
  });

  it('calls onHome when Reset zoom is clicked', async () => {
    const user = userEvent.setup();
    const onHome = jest.fn();
    renderControls({ onHome });

    await user.click(screen.getByTestId('contextDiscoveryGraphHome'));

    expect(onHome).toHaveBeenCalledTimes(1);
  });
});
