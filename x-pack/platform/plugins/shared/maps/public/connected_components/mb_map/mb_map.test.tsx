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
}));
jest.mock('../../kibana_services', () => ({
  getPreserveDrawingBuffer: () => false,
  getUsageCollection: () => undefined,
  isScreenshotMode: () => false,
}));

function renderMbMap(setMapInitError: jest.Mock) {
  const props = {
    settings: getDefaultMapSettings(),
    layerList: [],
    onMapDestroyed: jest.fn(),
    setMapInitError,
  } as unknown as Props;
  return render(<MbMap {...props} />);
}

describe('MbMap initialization errors', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    mockMapConstructor.mockReset();
  });

  test('shows a readable message when WebGL2 is unavailable', async () => {
    HTMLCanvasElement.prototype.getContext = jest.fn().mockReturnValue(null);
    const setMapInitError = jest.fn();
    renderMbMap(setMapInitError);

    await waitFor(() => expect(setMapInitError).toHaveBeenCalledWith(getWebGlUnavailableMessage()));
    expect(mockMapConstructor).not.toHaveBeenCalled();
  });

  test('passes other errors through unchanged', async () => {
    HTMLCanvasElement.prototype.getContext = jest.fn().mockReturnValue({ getExtension: () => null });
    mockMapConstructor.mockImplementation(() => {
      throw new Error('Invalid map options');
    });
    const setMapInitError = jest.fn();
    renderMbMap(setMapInitError);

    await waitFor(() => expect(setMapInitError).toHaveBeenCalledWith('Invalid map options'));
  });
});
