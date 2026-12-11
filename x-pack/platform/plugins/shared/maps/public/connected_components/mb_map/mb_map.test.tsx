/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { MbMap } from './mb_map';
import type { Props } from './mb_map';
import { getWebGlUnavailableMessage } from './map_init_error';
import { getDefaultMapSettings } from '../../reducers/map/default_map_settings';

const mockMapConstructor = jest.fn();
const mockReportUiCounter = jest.fn();
let mockUsageCollector: { reportUiCounter: jest.Mock } | undefined;
const mockSupported = jest.fn();
jest.mock('@mapbox/mapbox-gl-supported', () => ({
  supported: (options?: unknown) => mockSupported(options),
}));
jest.mock('@kbn/mapbox-gl', () => ({
  maplibregl: {
    NavigationControl: class {},
    Map: function MockMap(this: unknown, options: unknown) {
      return mockMapConstructor(options);
    },
  },
}));

jest.mock('./get_initial_view', () => ({ getInitialView: () => Promise.resolve(null) }));
jest.mock('./glyphs', () => ({
  getGlyphs: () => ({ glyphUrlTemplate: 'glyphs', isEmsFont: false }),
  getCanAccessEmsFonts: () => Promise.resolve(true),
  getKibanaFontsGlyphUrl: () => 'kibana-glyphs',
}));
jest.mock('../../kibana_services', () => ({
  getPreserveDrawingBuffer: () => false,
  getUsageCollection: () => mockUsageCollector,
  isScreenshotMode: () => false,
}));
jest.mock('./draw_control/draw_filter_control', () => ({ DrawFilterControl: () => null }));
jest.mock('./draw_control/draw_feature_control', () => ({ DrawFeatureControl: () => null }));
jest.mock('./scale_control', () => ({ ScaleControl: () => null }));
jest.mock('./tooltip_control', () => ({ TooltipControl: () => null }));
jest.mock('./tile_status_tracker', () => ({ TileStatusTracker: () => null }));
jest.mock('./keydown_scroll_zoom/keydown_scroll_zoom', () => ({ KeydownScrollZoom: () => null }));
jest.mock('../../classes/styles/vector/symbol_utils', () => ({
  CUSTOM_ICON_PIXEL_RATIO: 1,
  createSdfIcon: jest.fn(),
}));
jest.mock('../../classes/styles/vector/maki_icons', () => ({ MAKI_ICONS: {} }));

function renderMbMap(setMapInitError: jest.Mock) {
  const props = {
    setMapApi: jest.fn(),
    initialMapCenter: null,
    initialMapZoom: null,
    settings: getDefaultMapSettings(),
    customIcons: [],
    layerList: [],
    inspectorAdapters: {},
    isFullScreen: false,
    extentChanged: jest.fn(),
    onMapReady: jest.fn(),
    onMapDestroyed: jest.fn(),
    setMouseCoordinates: jest.fn(),
    clearMouseCoordinates: jest.fn(),
    setMapInitError,
    addFilters: null,
    featureModeActive: false,
    filterModeActive: false,
    isMapLoading: false,
  } as unknown as Props;
  return render(<MbMap {...props} />);
}

describe('MbMap initialization errors', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;

  beforeEach(() => {
    mockMapConstructor.mockReset();
    mockReportUiCounter.mockReset();
    mockSupported.mockReset();
    mockSupported.mockReturnValue(false);
    mockUsageCollector = { reportUiCounter: mockReportUiCounter };
  });

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = originalGetContext;
  });

  test('shows a readable message when WebGL is unavailable', async () => {
    HTMLCanvasElement.prototype.getContext = jest.fn().mockReturnValue(null);
    const setMapInitError = jest.fn();
    renderMbMap(setMapInitError);

    await waitFor(() => expect(setMapInitError).toHaveBeenCalledTimes(1));
    expect(setMapInitError).toHaveBeenCalledWith(getWebGlUnavailableMessage());
    expect(mockMapConstructor).not.toHaveBeenCalled();
  });

  test('reports usage once when WebGL is unavailable', async () => {
    HTMLCanvasElement.prototype.getContext = jest.fn().mockReturnValue(null);
    const setMapInitError = jest.fn();
    renderMbMap(setMapInitError);

    await waitFor(() => expect(setMapInitError).toHaveBeenCalledTimes(1));
    expect(mockReportUiCounter).toHaveBeenCalledTimes(1);
    expect(mockReportUiCounter).toHaveBeenCalledWith('maps', 'loaded', 'gl_webglNotSupported');
  });

  test('reports usage once when the map is created', async () => {
    mockSupported.mockReturnValue(true);
    HTMLCanvasElement.prototype.getContext = jest
      .fn()
      .mockReturnValue({ getExtension: () => null });
    mockMapConstructor.mockImplementation(() => {
      throw new Error('stop after construction');
    });
    const setMapInitError = jest.fn();
    renderMbMap(setMapInitError);

    await waitFor(() => expect(setMapInitError).toHaveBeenCalledTimes(1));
    expect(mockReportUiCounter).toHaveBeenCalledWith('maps', 'loaded', 'gl_webglSupported');
    expect(
      mockReportUiCounter.mock.calls.filter(([, , name]) => name === 'gl_webglSupported')
    ).toHaveLength(1);
  });

  test('shows a readable message when maplibre throws the raw WebGL error', async () => {
    HTMLCanvasElement.prototype.getContext = jest.fn().mockReturnValue({ getExtension: () => null });
    mockMapConstructor.mockImplementation(() => {
      throw new Error('Failed to initialize WebGL.{"requestedAttributes":{"alpha":true}}');
    });
    const setMapInitError = jest.fn();
    renderMbMap(setMapInitError);

    await waitFor(() => expect(setMapInitError).toHaveBeenCalledTimes(1));
    expect(setMapInitError).toHaveBeenCalledWith(getWebGlUnavailableMessage());
  });

  test('passes other errors through unchanged', async () => {
    HTMLCanvasElement.prototype.getContext = jest.fn().mockReturnValue({ getExtension: () => null });
    mockMapConstructor.mockImplementation(() => {
      throw new Error('Invalid map options');
    });
    const setMapInitError = jest.fn();
    renderMbMap(setMapInitError);

    await waitFor(() => expect(setMapInitError).toHaveBeenCalledTimes(1));
    expect(setMapInitError).toHaveBeenCalledWith('Invalid map options');
  });
});
