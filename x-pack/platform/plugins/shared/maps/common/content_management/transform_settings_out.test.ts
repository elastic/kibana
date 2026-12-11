/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { INITIAL_LOCATION } from '../constants';
import { transformSettingsOut } from './transform_settings_out';
import type { MaybeLegacyCamelCased } from './types';
import type { MapSettings } from '../../server';

describe('transformSettingsOut', () => {
  test('should convert legacy camelCase keys to snake_case', () => {
    const settings = {
      autoFitToDataBounds: true,
      backgroundColor: '#fff',
      customIcons: [
        {
          symbolId: '__kbn__custom_icon_sdf__foo',
          svg: '<svg/>',
          label: 'foo',
          cutoff: 0.25,
          radius: 0.25,
        },
      ],
      disableInteractive: true,
      disableTooltipControl: true,
      hideToolbarOverlay: true,
      hideLayerControl: true,
      hideViewControl: true,
      initialLocation: INITIAL_LOCATION.FIXED_LOCATION,
      fixedLocation: { lat: 1, lon: 2, zoom: 3 },
      browserLocation: { zoom: 4 },
      keydownScrollZoom: true,
      maxZoom: 20,
      minZoom: 2,
      projection: 'mercator',
      showScaleControl: true,
      showSpatialFilters: false,
      showTimesliderToggleButton: false,
      spatialFiltersAlpa: 0.5,
      spatialFiltersFillColor: '#000',
      spatialFiltersLineColor: '#111',
    } as unknown as MaybeLegacyCamelCased<MapSettings>;
    expect(transformSettingsOut(settings)).toEqual({
      auto_fit_to_data_bounds: true,
      background_color: '#fff',
      custom_icons: [
        {
          symbol_id: '__kbn__custom_icon_sdf__foo',
          svg: '<svg/>',
          label: 'foo',
          cutoff: 0.25,
          radius: 0.25,
        },
      ],
      disable_interactive: true,
      disable_tooltip_control: true,
      hide_toolbar_overlay: true,
      hide_layer_control: true,
      hide_view_control: true,
      initial_location: INITIAL_LOCATION.FIXED_LOCATION,
      fixed_location: { lat: 1, lon: 2, zoom: 3 },
      browser_location: { zoom: 4 },
      keydown_scroll_zoom: true,
      max_zoom: 20,
      min_zoom: 2,
      projection: 'mercator',
      show_scale_control: true,
      show_spatial_filters: false,
      show_timeslider_toggle_button: false,
      spatial_filters_alpha: 0.5,
      spatial_filters_fill_color: '#000',
      spatial_filters_line_color: '#111',
    });
  });

  test('should prefer snake_case keys', () => {
    expect(
      transformSettingsOut({
        hide_layer_control: true,
        hideLayerControl: false,
      } as MaybeLegacyCamelCased<MapSettings>)
    ).toEqual({ hide_layer_control: true });
  });

  test('should read spatial filters alpha from legacy keys', () => {
    // "spatialFiltersAlpa" is a typo that was persisted in saved objects
    expect(
      transformSettingsOut({
        spatialFiltersAlpa: 0.4,
      } as unknown as MaybeLegacyCamelCased<MapSettings>)
    ).toEqual({ spatial_filters_alpha: 0.4 });
    expect(
      transformSettingsOut({
        spatialFiltersAlpha: 0.6,
      } as unknown as MaybeLegacyCamelCased<MapSettings>)
    ).toEqual({ spatial_filters_alpha: 0.6 });
  });

  test('should drop unknown keys and not add default values', () => {
    expect(
      transformSettingsOut({
        unknownKey: 'foo',
        max_zoom: 10,
        fixedLocation: { lat: 1, lon: 2, zoom: 3, extra: true },
      } as unknown as MaybeLegacyCamelCased<MapSettings>)
    ).toEqual({ max_zoom: 10, fixed_location: { lat: 1, lon: 2, zoom: 3 } });
  });

  test('should return empty object when there are no settings', () => {
    expect(transformSettingsOut({})).toEqual({});
  });
});
