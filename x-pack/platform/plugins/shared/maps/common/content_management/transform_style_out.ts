/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LAYER_STYLE_TYPE, LAYER_TYPE, STYLE_TYPE, VECTOR_STYLES } from '../constants';
import type { MaybeLegacyCamelCased } from './types';
import type {
  CategoryColorStop,
  ColorDynamicOptions,
  ColorStaticOptions,
  ColorStylePropertyDescriptor,
  EMSVectorTileStyleDescriptor,
  FieldMetaOptions,
  HeatmapStyleDescriptor,
  IconDynamicOptions,
  IconStaticOptions,
  IconStop,
  IconStylePropertyDescriptor,
  LabelBorderSizeOptions,
  LabelDynamicOptions,
  LabelPositionStylePropertyDescriptor,
  LabelStaticOptions,
  LabelStylePropertyDescriptor,
  LabelZoomRangeStylePropertyDescriptor,
  OrdinalColorStop,
  OrientationDynamicOptions,
  OrientationStaticOptions,
  OrientationStylePropertyDescriptor,
  SizeDynamicOptions,
  SizeStaticOptions,
  SizeStylePropertyDescriptor,
  StylePropertyField,
  SymbolizeAsOptions,
  VectorStyleDescriptor,
  VectorStylePropertiesDescriptor,
} from '../../server';

const LAYER_TYPES_WITH_STYLE: string[] = [
  LAYER_TYPE.BLENDED_VECTOR,
  LAYER_TYPE.EMS_VECTOR_TILE,
  LAYER_TYPE.GEOJSON_VECTOR,
  LAYER_TYPE.HEATMAP,
  LAYER_TYPE.MVT_VECTOR,
];

/**
 * Each key is read from its snake_case spelling first and its camelCase spelling second.
 * Output only contains the keys that are active for the stored style, in snake_case.
 * Any other keys in the style are dropped.
 */
export function transformStyleOut(
  layerType: string,
  style?: { type?: string; [key: string]: unknown }
): EMSVectorTileStyleDescriptor | HeatmapStyleDescriptor | VectorStyleDescriptor | undefined {
  if (!style || !LAYER_TYPES_WITH_STYLE.includes(layerType)) return undefined;

  switch (style.type) {
    case LAYER_STYLE_TYPE.EMS_VECTOR_TILE:
      return transformEMSVectorTileStyleOut(
        style as MaybeLegacyCamelCased<EMSVectorTileStyleDescriptor>
      );
    case LAYER_STYLE_TYPE.HEATMAP:
      return transformHeatmapStyleOut(style as MaybeLegacyCamelCased<HeatmapStyleDescriptor>);
    case LAYER_STYLE_TYPE.VECTOR:
      return transformVectorStyleOut(style as MaybeLegacyCamelCased<VectorStyleDescriptor>);
    default:
      return undefined;
  }
}

function transformEMSVectorTileStyleOut(
  style: MaybeLegacyCamelCased<EMSVectorTileStyleDescriptor>
): EMSVectorTileStyleDescriptor {
  return {
    type: LAYER_STYLE_TYPE.EMS_VECTOR_TILE,
    color: style.color!,
  };
}

function transformHeatmapStyleOut(
  style: MaybeLegacyCamelCased<HeatmapStyleDescriptor>
): HeatmapStyleDescriptor {
  const colorRampName = style.color_ramp_name ?? style.colorRampName;
  return {
    type: LAYER_STYLE_TYPE.HEATMAP,
    ...(colorRampName !== undefined && {
      color_ramp_name: colorRampName,
    }),
  };
}

function transformVectorStyleOut(
  style: MaybeLegacyCamelCased<VectorStyleDescriptor>
): VectorStyleDescriptor {
  const isTimeAware = style.is_time_aware ?? style.isTimeAware;
  return {
    type: LAYER_STYLE_TYPE.VECTOR,
    properties: transformVectorStylePropertiesOut(style.properties),
    ...(isTimeAware !== undefined && { is_time_aware: isTimeAware }),
  };
}

function transformVectorStylePropertiesOut(
  properties: MaybeLegacyCamelCased<VectorStylePropertiesDescriptor> = {}
): VectorStylePropertiesDescriptor {
  const symbolizeAs = properties.symbolize_as ?? properties.symbolizeAs;
  const fillColor = properties.fill_color ?? properties.fillColor;
  const lineColor = properties.line_color ?? properties.lineColor;
  const lineWidth = properties.line_width ?? properties.lineWidth;
  const iconSize = properties.icon_size ?? properties.iconSize;
  const iconOrientation = properties.icon_orientation ?? properties.iconOrientation;
  const labelText = properties.label_text ?? properties.labelText;
  const labelZoomRange = properties.label_zoom_range ?? properties.labelZoomRange;
  const labelColor = properties.label_color ?? properties.labelColor;
  const labelSize = properties.label_size ?? properties.labelSize;
  const labelBorderColor = properties.label_border_color ?? properties.labelBorderColor;
  const labelBorderSize = properties.label_border_size ?? properties.labelBorderSize;
  const labelPosition = properties.label_position ?? properties.labelPosition;

  return {
    ...(symbolizeAs !== undefined && {
      [VECTOR_STYLES.SYMBOLIZE_AS]: transformSymbolizeAsOut(symbolizeAs),
    }),
    ...(fillColor !== undefined && {
      [VECTOR_STYLES.FILL_COLOR]: transformColorOut(fillColor),
    }),
    ...(lineColor !== undefined && {
      [VECTOR_STYLES.LINE_COLOR]: transformColorOut(lineColor),
    }),
    ...(lineWidth !== undefined && {
      [VECTOR_STYLES.LINE_WIDTH]: transformSizeOut(lineWidth),
    }),
    ...(properties.icon !== undefined && {
      [VECTOR_STYLES.ICON]: transformIconOut(properties.icon),
    }),
    ...(iconSize !== undefined && {
      [VECTOR_STYLES.ICON_SIZE]: transformSizeOut(iconSize),
    }),
    ...(iconOrientation !== undefined && {
      [VECTOR_STYLES.ICON_ORIENTATION]: transformOrientationOut(iconOrientation),
    }),
    ...(labelText !== undefined && {
      [VECTOR_STYLES.LABEL_TEXT]: transformLabelTextOut(labelText),
    }),
    ...(labelZoomRange !== undefined && {
      [VECTOR_STYLES.LABEL_ZOOM_RANGE]: transformLabelZoomRangeOut(labelZoomRange),
    }),
    ...(labelColor !== undefined && {
      [VECTOR_STYLES.LABEL_COLOR]: transformColorOut(labelColor),
    }),
    ...(labelSize !== undefined && {
      [VECTOR_STYLES.LABEL_SIZE]: transformSizeOut(labelSize),
    }),
    ...(labelBorderColor !== undefined && {
      [VECTOR_STYLES.LABEL_BORDER_COLOR]: transformColorOut(labelBorderColor),
    }),
    ...(labelBorderSize !== undefined && {
      [VECTOR_STYLES.LABEL_BORDER_SIZE]: transformLabelBorderSizeOut(labelBorderSize),
    }),
    ...(labelPosition !== undefined && {
      [VECTOR_STYLES.LABEL_POSITION]: transformLabelPositionOut(labelPosition),
    }),
  };
}

// ---------------------------------------------------------------- shared options
function transformFieldOut(field?: StylePropertyField): StylePropertyField | undefined {
  if (!field) return undefined;
  return { name: field.name, origin: field.origin };
}

function transformFieldMetaOptionsOut(
  stored: MaybeLegacyCamelCased<FieldMetaOptions> = {}
): FieldMetaOptions {
  return {
    // legacy styles may be saved without field meta options
    is_enabled: stored.is_enabled ?? stored.isEnabled ?? true,
    ...(stored.sigma !== undefined && { sigma: stored.sigma }),
    ...(stored.percentiles !== undefined && { percentiles: stored.percentiles }),
  };
}

// ---------------------------------------------------------------- symbolize as
function transformSymbolizeAsOut(property: { options: SymbolizeAsOptions }): {
  options: SymbolizeAsOptions;
} {
  const options = property.options;
  return {
    options: {
      ...(options.value !== undefined && { value: options.value }),
    },
  };
}

// ---------------------------------------------------------------- color
function transformColorOut(property: MaybeLegacyCamelCased<ColorStylePropertyDescriptor>) {
  if (property.type === STYLE_TYPE.STATIC) {
    const staticOptions = property.options as ColorStaticOptions;
    return {
      type: STYLE_TYPE.STATIC as const,
      options: { color: staticOptions.color },
    };
  }

  return {
    type: STYLE_TYPE.DYNAMIC as const,
    options: transformColorDynamicOptionsOut(
      property.options as MaybeLegacyCamelCased<ColorDynamicOptions>
    ),
  };
}

// TODO only return keys associated with options.type when the schema is changed to a discriminated union
function transformColorDynamicOptionsOut(
  options: MaybeLegacyCamelCased<ColorDynamicOptions>
): ColorDynamicOptions {
  const field = transformFieldOut(options.field);
  const customColorRamp = options.custom_color_ramp ?? options.customColorRamp;
  const useCustomColorRamp = options.use_custom_color_ramp ?? options.useCustomColorRamp;
  const dataMappingFunction = options.data_mapping_function ?? options.dataMappingFunction;
  const colorCategory = options.color_category ?? options.colorCategory;
  const customColorPalette = options.custom_color_palette ?? options.customColorPalette;
  const useCustomColorPalette = options.use_custom_color_palette ?? options.useCustomColorPalette;
  const otherCategoryColor = options.other_category_color ?? options.otherCategoryColor;
  const fieldMetaOptions = options.field_meta_options ?? options.fieldMetaOptions;

  return {
    // ordinal color properties
    ...(options.color !== undefined && { color: options.color }),
    ...(customColorRamp && {
      custom_color_ramp: customColorRamp.map((stop: OrdinalColorStop) => ({
        stop: stop.stop,
        color: stop.color,
      })),
    }),
    ...(useCustomColorRamp !== undefined && {
      use_custom_color_ramp: useCustomColorRamp,
    }),
    ...(dataMappingFunction !== undefined && {
      data_mapping_function: dataMappingFunction,
    }),
    ...(options.invert !== undefined && { invert: options.invert }),

    // category color properties
    ...(colorCategory !== undefined && { color_category: colorCategory }),
    ...(customColorPalette && {
      custom_color_palette: customColorPalette.map((stop: CategoryColorStop) => ({
        stop: stop.stop,
        color: stop.color,
      })),
    }),
    ...(useCustomColorPalette !== undefined && {
      use_custom_color_palette: useCustomColorPalette,
    }),
    ...(otherCategoryColor !== undefined && {
      other_category_color: otherCategoryColor,
    }),

    ...(field && { field }),
    field_meta_options: transformFieldMetaOptionsOut(fieldMetaOptions),
    ...(options.type !== undefined && { type: options.type }),
  };
}

// ---------------------------------------------------------------- size
function transformSizeOut(property: MaybeLegacyCamelCased<SizeStylePropertyDescriptor>) {
  if (property.type === STYLE_TYPE.STATIC) {
    const staticOptions = property.options as SizeStaticOptions;
    return {
      type: STYLE_TYPE.STATIC as const,
      options: { size: staticOptions.size },
    };
  }

  const options = property.options as MaybeLegacyCamelCased<SizeDynamicOptions>;
  const field = transformFieldOut(options.field);
  const dynamicOptions: SizeDynamicOptions = {
    min_size: (options.min_size ?? options.minSize)!,
    max_size: (options.max_size ?? options.maxSize)!,
    ...(field && { field }),
    field_meta_options: transformFieldMetaOptionsOut(
      options.field_meta_options ?? options.fieldMetaOptions
    ),
    ...(options.invert !== undefined && { invert: options.invert }),
  };
  return {
    type: STYLE_TYPE.DYNAMIC as const,
    options: dynamicOptions,
  };
}

// ---------------------------------------------------------------- icon
function transformIconOut(property: MaybeLegacyCamelCased<IconStylePropertyDescriptor>) {
  if (property.type === STYLE_TYPE.STATIC) {
    const options = property.options as MaybeLegacyCamelCased<IconStaticOptions>;
    const iconSource = options.icon_source ?? options.iconSource;
    const staticOptions: IconStaticOptions = {
      value: options.value!,
      ...(options.label !== undefined && { label: options.label }),
      ...(options.svg !== undefined && { svg: options.svg }),
      ...(iconSource !== undefined && { icon_source: iconSource }),
    };
    return { type: STYLE_TYPE.STATIC as const, options: staticOptions };
  }

  const options = property.options as MaybeLegacyCamelCased<IconDynamicOptions>;
  const field = transformFieldOut(options.field);
  const customIconStops = options.custom_icon_stops ?? options.customIconStops;
  const useCustomIconMap = options.use_custom_icon_map ?? options.useCustomIconMap;
  const dynamicOptions: IconDynamicOptions = {
    icon_palette_id: (options.icon_palette_id ?? options.iconPaletteId)!,
    ...(customIconStops && {
      custom_icon_stops: customIconStops.map((stop: MaybeLegacyCamelCased<IconStop>): IconStop => {
        const iconSource = stop.icon_source ?? stop.iconSource;
        return {
          stop: stop.stop!,
          icon: stop.icon!,
          ...(iconSource !== undefined && { icon_source: iconSource }),
        };
      }),
    }),
    ...(useCustomIconMap !== undefined && { use_custom_icon_map: useCustomIconMap }),
    ...(field && { field }),
    field_meta_options: transformFieldMetaOptionsOut(
      options.field_meta_options ?? options.fieldMetaOptions
    ),
  };
  return { type: STYLE_TYPE.DYNAMIC as const, options: dynamicOptions };
}

// ---------------------------------------------------------------- orientation
function transformOrientationOut(
  property: MaybeLegacyCamelCased<OrientationStylePropertyDescriptor>
) {
  if (property.type === STYLE_TYPE.STATIC) {
    const staticOptions = property.options as OrientationStaticOptions;
    return {
      type: STYLE_TYPE.STATIC as const,
      options: { orientation: staticOptions.orientation },
    };
  }

  const options = property.options as MaybeLegacyCamelCased<OrientationDynamicOptions>;
  const field = transformFieldOut(options.field);
  const dynamicOptions: OrientationDynamicOptions = {
    ...(field && { field }),
    field_meta_options: transformFieldMetaOptionsOut(
      options.field_meta_options ?? options.fieldMetaOptions
    ),
  };
  return { type: STYLE_TYPE.DYNAMIC as const, options: dynamicOptions };
}

// ---------------------------------------------------------------- label
function transformLabelTextOut(property: MaybeLegacyCamelCased<LabelStylePropertyDescriptor>) {
  if (property.type === STYLE_TYPE.STATIC) {
    const staticOptions = property.options as LabelStaticOptions;
    return {
      type: STYLE_TYPE.STATIC as const,
      options: { value: staticOptions.value },
    };
  }

  const options = property.options as MaybeLegacyCamelCased<LabelDynamicOptions>;
  const field = transformFieldOut(options.field);
  return {
    type: STYLE_TYPE.DYNAMIC as const,
    options: { ...(field && { field }) },
  };
}

function transformLabelZoomRangeOut(
  property: MaybeLegacyCamelCased<LabelZoomRangeStylePropertyDescriptor>
): Pick<LabelZoomRangeStylePropertyDescriptor, 'options'> {
  const options = property.options as MaybeLegacyCamelCased<
    LabelZoomRangeStylePropertyDescriptor['options']
  >;
  return {
    options: {
      use_layer_zoom_range: (options.use_layer_zoom_range ?? options.useLayerZoomRange)!,
      min_zoom: (options.min_zoom ?? options.minZoom)!,
      max_zoom: (options.max_zoom ?? options.maxZoom)!,
    },
  };
}

function transformLabelBorderSizeOut(property: { options: LabelBorderSizeOptions }): {
  options: LabelBorderSizeOptions;
} {
  return { options: { size: property.options.size } };
}

function transformLabelPositionOut(
  property: Pick<LabelPositionStylePropertyDescriptor, 'options'>
): Pick<LabelPositionStylePropertyDescriptor, 'options'> {
  return {
    options: {
      position: property.options.position,
    },
  };
}
