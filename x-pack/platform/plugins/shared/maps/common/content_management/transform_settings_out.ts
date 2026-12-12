/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MaybeLegacyCamelCased } from './types';
import type { CustomIcon, MapSettings } from '../../server';

/*
 * Settings transform.
 * Where a key has multiple words, it is read from its snake_case spelling first and its camelCase spelling second.
 * Output only contains the keys defined in the settings schema, in snake_case.
 * Any other keys in the settings are dropped.
 */

export function transformSettingsOut(
  settings: MaybeLegacyCamelCased<MapSettings> = {}
): Partial<MapSettings> {
  const autoFitToDataBounds = settings.auto_fit_to_data_bounds ?? settings.autoFitToDataBounds;
  const backgroundColor = settings.background_color ?? settings.backgroundColor;
  const customIcons = settings.custom_icons ?? settings.customIcons;
  const disableInteractive = settings.disable_interactive ?? settings.disableInteractive;
  const disableTooltipControl = settings.disable_tooltip_control ?? settings.disableTooltipControl;
  const hideToolbarOverlay = settings.hide_toolbar_overlay ?? settings.hideToolbarOverlay;
  const hideLayerControl = settings.hide_layer_control ?? settings.hideLayerControl;
  const hideViewControl = settings.hide_view_control ?? settings.hideViewControl;
  const initialLocation = settings.initial_location ?? settings.initialLocation;
  const fixedLocation = settings.fixed_location ?? settings.fixedLocation;
  const browserLocation = settings.browser_location ?? settings.browserLocation;
  const keydownScrollZoom = settings.keydown_scroll_zoom ?? settings.keydownScrollZoom;
  const maxZoom = settings.max_zoom ?? settings.maxZoom;
  const minZoom = settings.min_zoom ?? settings.minZoom;
  const showScaleControl = settings.show_scale_control ?? settings.showScaleControl;
  const showSpatialFilters = settings.show_spatial_filters ?? settings.showSpatialFilters;
  const showTimesliderToggleButton =
    settings.show_timeslider_toggle_button ?? settings.showTimesliderToggleButton;
  // Saved objects created before the key typo was fixed store the alpha as "spatialFiltersAlpa"
  const spatialFiltersAlpha =
    settings.spatial_filters_alpha ??
    settings.spatialFiltersAlpha ??
    (settings as { spatialFiltersAlpa?: number }).spatialFiltersAlpa;
  const spatialFiltersFillColor =
    settings.spatial_filters_fill_color ?? settings.spatialFiltersFillColor;
  const spatialFiltersLineColor =
    settings.spatial_filters_line_color ?? settings.spatialFiltersLineColor;

  return {
    ...(autoFitToDataBounds !== undefined && { auto_fit_to_data_bounds: autoFitToDataBounds }),
    ...(backgroundColor !== undefined && { background_color: backgroundColor }),
    ...(customIcons !== undefined && {
      custom_icons: customIcons.map(transformCustomIconOut),
    }),
    ...(disableInteractive !== undefined && { disable_interactive: disableInteractive }),
    ...(disableTooltipControl !== undefined && { disable_tooltip_control: disableTooltipControl }),
    ...(hideToolbarOverlay !== undefined && { hide_toolbar_overlay: hideToolbarOverlay }),
    ...(hideLayerControl !== undefined && { hide_layer_control: hideLayerControl }),
    ...(hideViewControl !== undefined && { hide_view_control: hideViewControl }),
    ...(initialLocation !== undefined && { initial_location: initialLocation }),
    ...(fixedLocation !== undefined && {
      fixed_location: {
        lat: fixedLocation.lat,
        lon: fixedLocation.lon,
        zoom: fixedLocation.zoom,
      },
    }),
    ...(browserLocation !== undefined && { browser_location: { zoom: browserLocation.zoom } }),
    ...(keydownScrollZoom !== undefined && { keydown_scroll_zoom: keydownScrollZoom }),
    ...(maxZoom !== undefined && { max_zoom: maxZoom }),
    ...(minZoom !== undefined && { min_zoom: minZoom }),
    ...(settings.projection !== undefined && { projection: settings.projection }),
    ...(showScaleControl !== undefined && { show_scale_control: showScaleControl }),
    ...(showSpatialFilters !== undefined && { show_spatial_filters: showSpatialFilters }),
    ...(showTimesliderToggleButton !== undefined && {
      show_timeslider_toggle_button: showTimesliderToggleButton,
    }),
    ...(spatialFiltersAlpha !== undefined && { spatial_filters_alpha: spatialFiltersAlpha }),
    ...(spatialFiltersFillColor !== undefined && {
      spatial_filters_fill_color: spatialFiltersFillColor,
    }),
    ...(spatialFiltersLineColor !== undefined && {
      spatial_filters_line_color: spatialFiltersLineColor,
    }),
  };
}

function transformCustomIconOut(icon: MaybeLegacyCamelCased<CustomIcon>): CustomIcon {
  return {
    symbol_id: (icon.symbol_id ?? icon.symbolId)!,
    svg: icon.svg!,
    label: icon.label!,
    cutoff: icon.cutoff!,
    radius: icon.radius!,
  };
}
