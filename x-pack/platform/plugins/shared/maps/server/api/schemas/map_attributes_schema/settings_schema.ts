/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod';
import { INITIAL_LOCATION } from '../../../../common';
import { zoomSchema } from '../zoom_schema';

export const customIconSchema = lazySchema(() =>
  z
    .object({
      symbol_id: z.string().meta({
        description:
          'Unique id of the custom icon. Vector layer styles reference the icon by this id.',
      }),
      svg: z.string().meta({ description: 'SVG markup of the icon.' }),
      label: z.string().meta({ description: 'Display name of the icon.' }),
      cutoff: z.number().min(0).max(1).meta({
        description:
          'Fraction of the icon, between 0 and 1, treated as the signed distance field cutoff when the SVG is rendered as a map symbol.',
      }),
      radius: z.number().min(0).max(1).meta({
        description:
          'Fraction of the icon, between 0 and 1, used as the signed distance field radius when the SVG is rendered as a map symbol.',
      }),
    })
    .strict()
);

export const settingsSchema = lazySchema(() =>
  z
    .object({
      auto_fit_to_data_bounds: z.boolean().optional().meta({
        description:
          'Set to true to continuously fit the map view to the bounds of the layer data.',
      }),
      background_color: z.string().optional().meta({
        description: 'Background color of the map, displayed where no layer data is rendered.',
      }),
      custom_icons: z.array(customIconSchema).optional().meta({
        description: 'Custom icons that vector layer styles can use as symbols.',
      }),
      disable_interactive: z.boolean().optional().meta({
        description:
          'Set to true to disable map interactions such as panning, zooming and rotating.',
      }),
      disable_tooltip_control: z.boolean().optional().meta({
        description: 'Set to true to hide the tooltip control and disable feature tooltips.',
      }),
      hide_toolbar_overlay: z.boolean().optional().meta({
        description:
          'Set to true to hide the toolbar overlay, displayed in the top left corner of the map below the zoom controls.',
      }),
      hide_layer_control: z.boolean().optional().meta({
        description: 'Set to true to hide the layer control, which contains the layer legend.',
      }),
      hide_view_control: z.boolean().optional().meta({
        description:
          'Set to true to hide the view control, which displays the map center and zoom.',
      }),
      initial_location: z
        .union([
          z.literal(INITIAL_LOCATION.LAST_SAVED_LOCATION),
          z.literal(INITIAL_LOCATION.FIXED_LOCATION),
          z.literal(INITIAL_LOCATION.BROWSER_LOCATION),
          z.literal(INITIAL_LOCATION.AUTO_FIT_TO_BOUNDS),
        ])
        .optional()
        .meta({
          description:
            'Determines the map view when the map is first displayed. Use the saved map center and zoom, a fixed location, the location of the browser, or fit the view to the bounds of the layer data.',
        }),
      fixed_location: z
        .object({
          lat: z.number().meta({ description: 'Latitude of the map center.' }),
          lon: z.number().meta({ description: 'Longitude of the map center.' }),
          zoom: zoomSchema.meta({ description: 'Zoom level of the map.' }),
        })
        .strict()
        .optional()
        .meta({
          description: 'Map view used when initial_location is set to the fixed location.',
        }),
      browser_location: z
        .object({
          zoom: zoomSchema.meta({ description: 'Zoom level of the map.' }),
        })
        .strict()
        .optional()
        .meta({
          description:
            'Map view used when initial_location is set to the browser location. The map is centered on the location of the browser.',
        }),
      keydown_scroll_zoom: z.boolean().optional().meta({
        description:
          'Set to true to require holding the Ctrl or Cmd key while scrolling to zoom the map.',
      }),
      max_zoom: zoomSchema.optional().meta({ description: 'Maximum zoom level of the map.' }),
      min_zoom: zoomSchema.optional().meta({ description: 'Minimum zoom level of the map.' }),
      projection: z
        .union([z.literal('globeInterpolate'), z.literal('mercator')])
        .optional()
        .meta({
          description:
            'Map projection. globeInterpolate renders a globe at low zoom levels and transitions to mercator at higher zoom levels. mercator always renders a flat map.',
        }),
      show_scale_control: z.boolean().optional().meta({
        description: 'Set to true to display a scale bar on the map.',
      }),
      show_spatial_filters: z.boolean().optional().meta({
        description: 'Set to true to display the shapes of spatial filters on the map.',
      }),
      show_timeslider_toggle_button: z.boolean().optional().meta({
        description: 'Set to true to display the button that toggles the time slider.',
      }),
      spatial_filters_alpha: z.number().min(0).max(1).optional().meta({
        description: 'Opacity of spatial filter shapes, between 0 and 1.',
      }),
      spatial_filters_fill_color: z.string().optional().meta({
        description: 'Fill color of spatial filter shapes.',
      }),
      spatial_filters_line_color: z.string().optional().meta({
        description: 'Outline color of spatial filter shapes.',
      }),
    })
    .strict()
);
