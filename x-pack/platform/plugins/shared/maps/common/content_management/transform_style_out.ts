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
 * Stored style keys are camelCase. Output keys are snake_case.
 * Stored style may also contain legacy keys that are not in the current schema.
 * Output only contains the keys that are active for the stored style.
 */

type LegacyCamelCased = Record<string, any>;

const LAYER_TYPES_WITH_STYLE: string[] = [
  LAYER_TYPE.BLENDED_VECTOR,
  LAYER_TYPE.EMS_VECTOR_TILE,
  LAYER_TYPE.GEOJSON_VECTOR,
  LAYER_TYPE.HEATMAP,
  LAYER_TYPE.MVT_VECTOR,
];

export function transformStyleOut(
  layerType: string,
  style?: LegacyCamelCased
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

function transformEMSVectorTileStyleOut(style: LegacyCamelCased): EMSVectorTileStyleDescriptor {
  return {
    type: LAYER_STYLE_TYPE.EMS_VECTOR_TILE,
    color: style.color as string,
  };
}

function transformHeatmapStyleOut(style: LegacyCamelCased): HeatmapStyleDescriptor {
  return {
    type: LAYER_STYLE_TYPE.HEATMAP,
    ...(style.colorRampName !== undefined && {
      color_ramp_name: style.colorRampName as HeatmapStyleDescriptor['color_ramp_name'],
    }),
  };
}

function transformVectorStyleOut(style: LegacyCamelCased): VectorStyleDescriptor {
  return {
    type: LAYER_STYLE_TYPE.VECTOR,
    properties: transformVectorStylePropertiesOut(style.properties),
    ...(style.isTimeAware !== undefined && { is_time_aware: style.isTimeAware as boolean }),
  };
}

function transformVectorStylePropertiesOut(
  properties: LegacyCamelCased = {}
): VectorStylePropertiesDescriptor {
  return {
    ...(properties.symbolizeAs !== undefined && {
      [VECTOR_STYLES.SYMBOLIZE_AS]: transformSymbolizeAsOut(properties.symbolizeAs),
    }),
    ...(properties.fillColor !== undefined && {
      [VECTOR_STYLES.FILL_COLOR]: transformColorOut(properties.fillColor),
    }),
    ...(properties.lineColor !== undefined && {
      [VECTOR_STYLES.LINE_COLOR]: transformColorOut(properties.lineColor),
    }),
    ...(properties.lineWidth !== undefined && {
      [VECTOR_STYLES.LINE_WIDTH]: transformSizeOut(properties.lineWidth),
    }),
    ...(properties.icon !== undefined && {
      [VECTOR_STYLES.ICON]: transformIconOut(properties.icon),
    }),
    ...(properties.iconSize !== undefined && {
      [VECTOR_STYLES.ICON_SIZE]: transformSizeOut(properties.iconSize),
    }),
    ...(properties.iconOrientation !== undefined && {
      [VECTOR_STYLES.ICON_ORIENTATION]: transformOrientationOut(properties.iconOrientation),
    }),
    ...(properties.labelText !== undefined && {
      [VECTOR_STYLES.LABEL_TEXT]: transformLabelTextOut(properties.labelText),
    }),
    ...(properties.labelZoomRange !== undefined && {
      [VECTOR_STYLES.LABEL_ZOOM_RANGE]: transformLabelZoomRangeOut(properties.labelZoomRange),
    }),
    ...(properties.labelColor !== undefined && {
      [VECTOR_STYLES.LABEL_COLOR]: transformColorOut(properties.labelColor),
    }),
    ...(properties.labelSize !== undefined && {
      [VECTOR_STYLES.LABEL_SIZE]: transformSizeOut(properties.labelSize),
    }),
    ...(properties.labelBorderColor !== undefined && {
      [VECTOR_STYLES.LABEL_BORDER_COLOR]: transformColorOut(properties.labelBorderColor),
    }),
    ...(properties.labelBorderSize !== undefined && {
      [VECTOR_STYLES.LABEL_BORDER_SIZE]: transformLabelBorderSizeOut(properties.labelBorderSize),
    }),
    ...(properties.labelPosition !== undefined && {
      [VECTOR_STYLES.LABEL_POSITION]: transformLabelPositionOut(properties.labelPosition),
    }),
  };
}

// ---------------------------------------------------------------- shared options
function transformFieldOut(field?: LegacyCamelCased): StylePropertyField | undefined {
  if (!field) return undefined;
  return {
    name: field.name as string,
    origin: field.origin as StylePropertyField['origin'],
  };
}

function transformFieldMetaOptionsOut(stored: LegacyCamelCased = {}): FieldMetaOptions {
  return {
    is_enabled: stored.isEnabled as boolean,
    ...(stored.sigma !== undefined && { sigma: stored.sigma as number }),
    ...(stored.percentiles !== undefined && { percentiles: stored.percentiles as number[] }),
  };
}

// ---------------------------------------------------------------- symbolize as
function transformSymbolizeAsOut(property: LegacyCamelCased): { options: SymbolizeAsOptions } {
  const options = property.options;
  return {
    options: {
      ...(options.value !== undefined && { value: options.value as SymbolizeAsOptions['value'] }),
    },
  };
}

// ---------------------------------------------------------------- color
function transformColorOut(property: LegacyCamelCased) {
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
function transformColorDynamicOptionsOut(options: LegacyCamelCased): ColorDynamicOptions {
  const field = transformFieldOut(options.field);

  return {
    // ordinal color properties
    ...(options.color !== undefined && { color: options.color as string }),
    ...(options.customColorRamp && {
      custom_color_ramp: options.customColorRamp.map((stop: LegacyCamelCased) => ({
        stop: stop.stop as number,
        color: stop.color as string,
      })),
    }),
    ...(options.useCustomColorRamp !== undefined && {
      use_custom_color_ramp: options.useCustomColorRamp as boolean,
    }),
    ...(options.dataMappingFunction !== undefined && {
      data_mapping_function:
        options.dataMappingFunction as ColorDynamicOptions['data_mapping_function'],
    }),
    ...(options.invert !== undefined && { invert: options.invert as boolean }),

    // category color properties
    ...(options.colorCategory !== undefined && {
      color_category: options.colorCategory as string,
    }),
    ...(options.customColorPalette && {
      custom_color_palette: options.customColorPalette.map((stop: LegacyCamelCased) => ({
        stop: stop.stop as string | null,
        color: stop.color as string,
      })),
    }),
    ...(options.useCustomColorPalette !== undefined && {
      use_custom_color_palette: options.useCustomColorPalette as boolean,
    }),
    ...(options.otherCategoryColor !== undefined && {
      other_category_color: options.otherCategoryColor as string,
    }),

    ...(field && { field }),
    field_meta_options: transformFieldMetaOptionsOut(options.fieldMetaOptions),
    ...(options.type !== undefined && { type: options.type as ColorDynamicOptions['type'] }),
  };
}

// ---------------------------------------------------------------- size
function transformSizeOut(property: LegacyCamelCased) {
  const options = property.options;

  if (property.type === STYLE_TYPE.STATIC) {
    return {
      type: STYLE_TYPE.STATIC as const,
      options: { size: options.size as number },
    };
  }

  const field = transformFieldOut(options.field);
  const dynamicOptions: SizeDynamicOptions = {
    min_size: options.minSize as number,
    max_size: options.maxSize as number,
    ...(field && { field }),
    field_meta_options: transformFieldMetaOptionsOut(options.fieldMetaOptions),
    ...(options.invert !== undefined && { invert: options.invert as boolean }),
  };
  return {
    type: STYLE_TYPE.DYNAMIC as const,
    options: dynamicOptions,
  };
}

// ---------------------------------------------------------------- icon
function transformIconOut(property: LegacyCamelCased) {
  const options = property.options;

  if (property.type === STYLE_TYPE.STATIC) {
    const iconSource = options.iconSource;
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
  const dynamicOptions: IconDynamicOptions = {
    icon_palette_id: options.iconPaletteId as string | null,
    ...(options.customIconStops && {
      custom_icon_stops: options.customIconStops.map((stop: LegacyCamelCased): IconStop => {
        const iconSource = stop.iconSource;
        return {
          stop: stop.stop as string | null,
          icon: stop.icon as string,
          ...(iconSource !== undefined && { icon_source: iconSource as IconStop['icon_source'] }),
        };
      }),
    }),
    ...(options.useCustomIconMap !== undefined && {
      use_custom_icon_map: options.useCustomIconMap as boolean,
    }),
    ...(field && { field }),
    field_meta_options: transformFieldMetaOptionsOut(options.fieldMetaOptions),
  };
  return { type: STYLE_TYPE.DYNAMIC as const, options: dynamicOptions };
}

// ---------------------------------------------------------------- orientation
function transformOrientationOut(property: LegacyCamelCased) {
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
    field_meta_options: transformFieldMetaOptionsOut(options.fieldMetaOptions),
  };
  return { type: STYLE_TYPE.DYNAMIC as const, options: dynamicOptions };
}

// ---------------------------------------------------------------- label
function transformLabelTextOut(property: LegacyCamelCased) {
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
  property: LegacyCamelCased
): Pick<LabelZoomRangeStylePropertyDescriptor, 'options'> {
  const options = property.options;
  return {
    options: {
      use_layer_zoom_range: options.useLayerZoomRange as boolean,
      min_zoom: options.minZoom as number,
      max_zoom: options.maxZoom as number,
    },
  };
}

function transformLabelBorderSizeOut(property: LegacyCamelCased): {
  options: LabelBorderSizeOptions;
} {
  const options = property.options;
  return { options: { size: options.size as LabelBorderSizeOptions['size'] } };
}

function transformLabelPositionOut(
  property: LegacyCamelCased
): Pick<LabelPositionStylePropertyDescriptor, 'options'> {
  const options = property.options;
  return {
    options: {
      position: options.position as LabelPositionStylePropertyDescriptor['options']['position'],
    },
  };
}
