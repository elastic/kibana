/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LAYER_STYLE_TYPE, LAYER_TYPE, STYLE_TYPE, VECTOR_STYLES } from '../constants';
import type {
  ColorDynamicOptions,
  EMSVectorTileStyleDescriptor,
  FieldMetaOptions,
  HeatmapStyleDescriptor,
  IconDynamicOptions,
  IconStaticOptions,
  IconStop,
  LabelBorderSizeOptions,
  LabelPositionStylePropertyDescriptor,
  LabelZoomRangeStylePropertyDescriptor,
  OrientationDynamicOptions,
  SizeDynamicOptions,
  StylePropertyField,
  SymbolizeAsOptions,
  VectorStyleDescriptor,
  VectorStylePropertiesDescriptor,
} from '../../server';

/*
 * Stored style keys are snake_case or legacy camelCase. Output keys are snake_case.
 * Each key is read from its snake_case spelling first and its camelCase spelling second.
 * Stored style may also contain legacy keys that are not in the current schema.
 * Output only contains the keys that are active for the stored style.
 */

type MaybeLegacyCamelCased = Record<string, any>;

const LAYER_TYPES_WITH_STYLE: string[] = [
  LAYER_TYPE.BLENDED_VECTOR,
  LAYER_TYPE.EMS_VECTOR_TILE,
  LAYER_TYPE.GEOJSON_VECTOR,
  LAYER_TYPE.HEATMAP,
  LAYER_TYPE.MVT_VECTOR,
];

export function transformStyleOut(
  layerType: string,
  style?: MaybeLegacyCamelCased
): EMSVectorTileStyleDescriptor | HeatmapStyleDescriptor | VectorStyleDescriptor | undefined {
  if (!style || !LAYER_TYPES_WITH_STYLE.includes(layerType)) return undefined;

  switch (style.type) {
    case LAYER_STYLE_TYPE.EMS_VECTOR_TILE:
      return transformEMSVectorTileStyleOut(style);
    case LAYER_STYLE_TYPE.HEATMAP:
      return transformHeatmapStyleOut(style);
    case LAYER_STYLE_TYPE.VECTOR:
      return transformVectorStyleOut(style);
    default:
      return undefined;
  }
}

function transformEMSVectorTileStyleOut(
  style: MaybeLegacyCamelCased
): EMSVectorTileStyleDescriptor {
  return {
    type: LAYER_STYLE_TYPE.EMS_VECTOR_TILE,
    color: style.color as string,
  };
}

function transformHeatmapStyleOut(style: MaybeLegacyCamelCased): HeatmapStyleDescriptor {
  const colorRampName = style.color_ramp_name ?? style.colorRampName;
  return {
    type: LAYER_STYLE_TYPE.HEATMAP,
    ...(colorRampName !== undefined && {
      color_ramp_name: colorRampName as HeatmapStyleDescriptor['color_ramp_name'],
    }),
  };
}

function transformVectorStyleOut(style: MaybeLegacyCamelCased): VectorStyleDescriptor {
  const isTimeAware = style.is_time_aware ?? style.isTimeAware;
  return {
    type: LAYER_STYLE_TYPE.VECTOR,
    properties: transformVectorStylePropertiesOut(style.properties),
    ...(isTimeAware !== undefined && { is_time_aware: isTimeAware as boolean }),
  };
}

function transformVectorStylePropertiesOut(
  properties: MaybeLegacyCamelCased = {}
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
function transformFieldOut(field?: MaybeLegacyCamelCased): StylePropertyField | undefined {
  if (!field) return undefined;
  return {
    name: field.name as string,
    origin: field.origin as StylePropertyField['origin'],
  };
}

function transformFieldMetaOptionsOut(stored: MaybeLegacyCamelCased = {}): FieldMetaOptions {
  return {
    // legacy styles may be saved without field meta options
    is_enabled: (stored.is_enabled ?? stored.isEnabled ?? true) as boolean,
    ...(stored.sigma !== undefined && { sigma: stored.sigma as number }),
    ...(stored.percentiles !== undefined && { percentiles: stored.percentiles as number[] }),
  };
}

// ---------------------------------------------------------------- symbolize as
function transformSymbolizeAsOut(property: MaybeLegacyCamelCased): { options: SymbolizeAsOptions } {
  const options = property.options;
  return {
    options: {
      ...(options.value !== undefined && { value: options.value as SymbolizeAsOptions['value'] }),
    },
  };
}

// ---------------------------------------------------------------- color
function transformColorOut(property: MaybeLegacyCamelCased) {
  const options = property.options;

  if (property.type === STYLE_TYPE.STATIC) {
    return {
      type: STYLE_TYPE.STATIC as const,
      options: { color: options.color as string },
    };
  }

  return {
    type: STYLE_TYPE.DYNAMIC as const,
    options: transformColorDynamicOptionsOut(options),
  };
}

// TODO only return keys associated with options.type when the schema is changed to a discriminated union
function transformColorDynamicOptionsOut(options: MaybeLegacyCamelCased): ColorDynamicOptions {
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
    ...(options.color !== undefined && { color: options.color as string }),
    ...(customColorRamp && {
      custom_color_ramp: customColorRamp.map((stop: MaybeLegacyCamelCased) => ({
        stop: stop.stop as number,
        color: stop.color as string,
      })),
    }),
    ...(useCustomColorRamp !== undefined && {
      use_custom_color_ramp: useCustomColorRamp as boolean,
    }),
    ...(dataMappingFunction !== undefined && {
      data_mapping_function: dataMappingFunction as ColorDynamicOptions['data_mapping_function'],
    }),
    ...(options.invert !== undefined && { invert: options.invert as boolean }),

    // category color properties
    ...(colorCategory !== undefined && { color_category: colorCategory as string }),
    ...(customColorPalette && {
      custom_color_palette: customColorPalette.map((stop: MaybeLegacyCamelCased) => ({
        stop: stop.stop as string | null,
        color: stop.color as string,
      })),
    }),
    ...(useCustomColorPalette !== undefined && {
      use_custom_color_palette: useCustomColorPalette as boolean,
    }),
    ...(otherCategoryColor !== undefined && {
      other_category_color: otherCategoryColor as string,
    }),

    ...(field && { field }),
    field_meta_options: transformFieldMetaOptionsOut(fieldMetaOptions),
    ...(options.type !== undefined && { type: options.type as ColorDynamicOptions['type'] }),
  };
}

// ---------------------------------------------------------------- size
function transformSizeOut(property: MaybeLegacyCamelCased) {
  const options = property.options;

  if (property.type === STYLE_TYPE.STATIC) {
    return {
      type: STYLE_TYPE.STATIC as const,
      options: { size: options.size as number },
    };
  }

  const field = transformFieldOut(options.field);
  const dynamicOptions: SizeDynamicOptions = {
    min_size: (options.min_size ?? options.minSize) as number,
    max_size: (options.max_size ?? options.maxSize) as number,
    ...(field && { field }),
    field_meta_options: transformFieldMetaOptionsOut(
      options.field_meta_options ?? options.fieldMetaOptions
    ),
    ...(options.invert !== undefined && { invert: options.invert as boolean }),
  };
  return {
    type: STYLE_TYPE.DYNAMIC as const,
    options: dynamicOptions,
  };
}

// ---------------------------------------------------------------- icon
function transformIconOut(property: MaybeLegacyCamelCased) {
  const options = property.options;

  if (property.type === STYLE_TYPE.STATIC) {
    const iconSource = options.icon_source ?? options.iconSource;
    const staticOptions: IconStaticOptions = {
      value: options.value as string,
      ...(options.label !== undefined && { label: options.label as string }),
      ...(options.svg !== undefined && { svg: options.svg as string }),
      ...(iconSource !== undefined && {
        icon_source: iconSource as IconStaticOptions['icon_source'],
      }),
    };
    return { type: STYLE_TYPE.STATIC as const, options: staticOptions };
  }

  const field = transformFieldOut(options.field);
  const customIconStops = options.custom_icon_stops ?? options.customIconStops;
  const useCustomIconMap = options.use_custom_icon_map ?? options.useCustomIconMap;
  const dynamicOptions: IconDynamicOptions = {
    icon_palette_id: (options.icon_palette_id ?? options.iconPaletteId) as string | null,
    ...(customIconStops && {
      custom_icon_stops: customIconStops.map((stop: MaybeLegacyCamelCased): IconStop => {
        const iconSource = stop.icon_source ?? stop.iconSource;
        return {
          stop: stop.stop as string | null,
          icon: stop.icon as string,
          ...(iconSource !== undefined && { icon_source: iconSource as IconStop['icon_source'] }),
        };
      }),
    }),
    ...(useCustomIconMap !== undefined && { use_custom_icon_map: useCustomIconMap as boolean }),
    ...(field && { field }),
    field_meta_options: transformFieldMetaOptionsOut(
      options.field_meta_options ?? options.fieldMetaOptions
    ),
  };
  return { type: STYLE_TYPE.DYNAMIC as const, options: dynamicOptions };
}

// ---------------------------------------------------------------- orientation
function transformOrientationOut(property: MaybeLegacyCamelCased) {
  const options = property.options;

  if (property.type === STYLE_TYPE.STATIC) {
    return {
      type: STYLE_TYPE.STATIC as const,
      options: { orientation: options.orientation as number },
    };
  }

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
function transformLabelTextOut(property: MaybeLegacyCamelCased) {
  const options = property.options;

  if (property.type === STYLE_TYPE.STATIC) {
    return {
      type: STYLE_TYPE.STATIC as const,
      options: { value: options.value as string },
    };
  }

  const field = transformFieldOut(options.field);
  return {
    type: STYLE_TYPE.DYNAMIC as const,
    options: { ...(field && { field }) },
  };
}

function transformLabelZoomRangeOut(
  property: MaybeLegacyCamelCased
): Pick<LabelZoomRangeStylePropertyDescriptor, 'options'> {
  const options = property.options;
  return {
    options: {
      use_layer_zoom_range: (options.use_layer_zoom_range ?? options.useLayerZoomRange) as boolean,
      min_zoom: (options.min_zoom ?? options.minZoom) as number,
      max_zoom: (options.max_zoom ?? options.maxZoom) as number,
    },
  };
}

function transformLabelBorderSizeOut(property: MaybeLegacyCamelCased): {
  options: LabelBorderSizeOptions;
} {
  const options = property.options;
  return { options: { size: options.size as LabelBorderSizeOptions['size'] } };
}

function transformLabelPositionOut(
  property: MaybeLegacyCamelCased
): Pick<LabelPositionStylePropertyDescriptor, 'options'> {
  const options = property.options;
  return {
    options: {
      position: options.position as LabelPositionStylePropertyDescriptor['options']['position'],
    },
  };
}
