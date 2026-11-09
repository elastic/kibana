/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  z,
  lazySchema,
  tfVariant,
  tfUnion,
  tfUnwrap,
  tfFlatten,
  tfOmit,
  tfRename,
  tfGroup,
  tfValues,
  tfDefault,
} from '@kbn/zod';
import {
  axisTitleSchema,
  collapseBySchema,
  dslOnlyPanelInfoSchema,
  ignoringGlobalFiltersSchema,
  layerSettingsSchema,
  legendTruncateAfterLinesSchema,
  sharedPanelInfoSchema,
} from '../shared';
import { dataSourceEsqlTableSchema, dataSourceSchema } from '../data_source';
import {
  legendSizeSchema,
  legendVisibilitySchemaWithAuto,
  getBucketsWithChartDimensionSchema,
  getMetricsWithChartDimensionSchemaWithRefBasedOps,
  getMetricsWithChartDimensionSchemaWithStaticOps,
  xScaleSchema,
} from './shared';
import { esqlColumnWithFormatSchema, staticOperationDefinitionSchema } from '../metric_ops';
import { colorMappingSchema, staticColorSchema, autoColorSchema, AUTO_COLOR } from '../color';
import { filterSchema } from '../filter';
import { cornerPositionSchema } from '../alignments';
import {
  DEFAULT_AREAS_FILL_OPACITY,
  DEFAULT_AREAS_FILL,
  DEFAULT_BARS_MINIMUM_HEIGHT,
  DEFAULT_CURRENT_TIME_MARKER_VISIBLE,
  DEFAULT_DATA_LABELS_VISIBLE,
  DEFAULT_PARTIAL_BUCKETS_VISIBLE,
  DEFAULT_POINTS_VISIBILITY,
} from '../../transforms/charts/xy/defaults';
import { orientationSchema } from '../enums';

/**
 * Statistical functions that can be displayed in chart legend for data series
 */
export const statisticsSchema = lazySchema(() =>
  z
    .union([
      z.literal('min'),
      z.literal('max'),
      z.literal('avg'),
      z.literal('median'),
      z.literal('range'),
      z.literal('last_value'),
      z.literal('last_non_null_value'),
      z.literal('first_value'),
      z.literal('first_non_null_value'),
      z.literal('difference'),
      z.literal('difference_percentage'),
      z.literal('count'),
      z.literal('total'),
      z.literal('standard_deviation'),
      z.literal('variance'),
      z.literal('distinct_count'),
      z.literal('current_and_last_value'),
    ])
    .meta({
      description: 'Statistical functions that can be displayed in chart legend for data series',
    })
);

// Should be kept in sync with the number of statistics options
export const statisticsOptionsSize = 17;

const domainRoundingSchema = lazySchema(() =>
  z.boolean().default(true).meta({
    id: 'visApiDomainRounding',
    description:
      'Whether to round axis domain bounds outward to readable “nice” values (for example 1, 5, 10, 100) instead of exact data min/max.',
  })
);

const domainFullConfigSchema = lazySchema(() =>
  z
    .object({
      type: z.literal('full'),
      rounding: domainRoundingSchema.optional(),
    })
    .strict()
    .meta({
      id: 'visApiDomainFull',
      description:
        'Uses the full chart domain, including baseline expansion when applicable (for example, includes zero for bar-like series).',
    })
);

const domainFitConfigSchema = lazySchema(() =>
  z
    .object({
      type: z.literal('fit'),
      rounding: domainRoundingSchema.optional(),
    })
    .strict()
    .meta({
      id: 'visApiDomainFit',
      description:
        'Uses tight domain bounds from the observed data minimum to maximum, without baseline expansion.',
    })
);

const domainCustomConfigSchema = lazySchema(() =>
  z
    .object({
      type: z.literal('custom'),
      min: z.number().meta({ description: 'Min domain value' }),
      max: z.number().meta({ description: 'Max domain value' }),
      rounding: domainRoundingSchema.optional(),
    })
    .strict()
    .meta({
      id: 'visApiDomainCustom',
      description: 'Uses explicitly provided domain bounds (min and max).',
    })
);

/**
 * Y-axis domain configuration defining how the axis bounds are calculated
 */
const yDomainSchema = lazySchema(() =>
  z
    .discriminatedUnion('type', [
      domainFullConfigSchema,
      domainFitConfigSchema,
      domainCustomConfigSchema,
    ])
    .default({
      type: 'full',
      rounding: true,
    })
    .meta({
      description: 'Y-axis domain configuration',
    })
);
export type YDomainSchemaType = z.output<typeof yDomainSchema>;

/**
 * Y-axis scale type for data transformation
 */
const yScaleSchema = lazySchema(() =>
  z
    .union([z.literal('linear'), z.literal('log'), z.literal('sqrt')])
    .meta({ description: 'Y-axis scale type for data transformation' })
);
export type YScaleSchemaType = z.output<typeof yScaleSchema>;

/**
 * Common axis configuration properties shared across X and Y axes
 */
export const sharedAxisSchema = lazySchema(() =>
  z
    .object({
      title: axisTitleSchema.optional().meta({ description: 'Axis title configuration' }),
      ticks: z
        .object({
          visible: z.boolean().meta({ description: 'Show tick marks on the axis' }),
        })
        .strict()
        .optional()
        .meta({ description: 'Axis tick marks configuration', ...tfUnwrap() }),
      grid: z
        .object({
          visible: z.boolean().meta({ description: 'Show grid lines for this axis' }),
        })
        .strict()
        .optional()
        .meta({ description: 'Axis grid lines configuration', ...tfUnwrap() }),
      labels: z
        .object({
          /**
           * Orientation of the axis labels. Possible values:
           * - 'horizontal': Labels aligned horizontally
           * - 'vertical': Labels aligned vertically
           * - 'angled': Labels at an angle
           */
          orientation: orientationSchema.optional().meta({
            description: 'Orientation of the axis labels',
          }),
        })
        .strict()
        .optional()
        .meta({ description: 'Label configuration' }),
    })
    .strict()
);

const yAxisSchema = lazySchema(() =>
  sharedAxisSchema
    .extend({
      scale: yScaleSchema.optional(),
      domain: yDomainSchema.optional(),
    })
    .meta({
      description:
        'Y-axis configuration with scale and bounds. The axis position is determined by the key: y renders on the start side (left in vertical charts), y2 on the end side (right in vertical charts).',
    })
);
export type YAxisSchemaType = z.output<typeof yAxisSchema>;

const xAxisSchema = lazySchema(() =>
  sharedAxisSchema
    .extend({
      scale: xScaleSchema.optional(),
      domain: z.union([domainFitConfigSchema, domainCustomConfigSchema]).optional().meta({
        description: 'X-axis domain configuration',
      }),
    })
    .meta({ description: 'X-axis configuration' })
);
export type XAxisSchemaType = z.output<typeof xAxisSchema>;

/**
 * Chart types available for data layers in XY visualizations
 */
export const xyDataLayerSharedShape = {
  type: z
    .union([
      z.literal('area'),
      z.literal('area_percentage'),
      z.literal('area_stacked'),
      z.literal('bar'),
      z.literal('bar_horizontal'),
      z.literal('bar_horizontal_stacked'),
      z.literal('bar_horizontal_percentage'),
      z.literal('bar_percentage'),
      z.literal('bar_stacked'),
      z.literal('line'),
    ])
    .meta({ description: 'Chart type for the data layer' }),
};

const legendSeriesHeaderSchema = lazySchema(() =>
  z
    .object({
      visible: z
        .boolean()
        .optional()
        .meta({ description: 'When true, shows the legend table series header.' }),
      text: z.string().optional().meta({ description: 'Legend table series header text.' }),
    })
    .strict()
    .meta({
      id: 'visXyLegendSeriesHeader',
      description: 'Legend table series header configuration.',
    })
);

/**
 * Common legend configuration properties for positioning and statistics
 */
const sharedLegendSchema = lazySchema(() =>
  z
    .object({
      visibility: legendVisibilitySchemaWithAuto,
      statistics: z
        .array(statisticsSchema)
        .max(statisticsOptionsSize)
        .optional()
        .meta({ description: 'Statistics to display in legend' }),
      // The provider has no series header.
      series_header: legendSeriesHeaderSchema.optional().meta(tfOmit()),
    })
    .strict()
);

/**
 * Layout Schemas
 */
const legendTruncateEnabledSchema = lazySchema(() =>
  z.boolean().optional().meta({
    description: 'Enable truncation of legend items',
  })
);
// The provider holds the layout as one flat legend attribute, `truncate_after_lines`.
const gridLayout = lazySchema(() =>
  z
    .object({
      type: z.literal('grid').meta(tfOmit()),
      truncate: z
        .object({
          max_lines: legendTruncateAfterLinesSchema.meta(tfRename('truncate_after_lines')),
          enabled: legendTruncateEnabledSchema.meta(tfOmit()),
        })
        .strict()
        .optional()
        .meta(tfFlatten()),
    })
    .strict()
);
const listLayout = lazySchema(() =>
  z
    .object({
      type: z.literal('list').meta(tfOmit()),
    })
    .strict()
);

const XY_API_LINE_INTERPOLATION = {
  LINEAR: 'linear',
  SMOOTH: 'smooth',
  STEPPED: 'stepped',
} as const;

export type XYApiLineInterpolation = typeof XY_API_LINE_INTERPOLATION;

const visXyStylingOverlaysSchema = lazySchema(() =>
  z
    .object({
      partial_buckets: z
        .object({
          visible: z
            .boolean()
            .default(DEFAULT_PARTIAL_BUCKETS_VISIBLE)
            .meta({
              description: 'Show partial bucket indicators at time range edges',
              ...tfRename('show_end_zones'),
            }),
        })
        .strict()
        .optional()
        .meta({
          description: 'Partial (incomplete) bucket indicator configuration',
          ...tfFlatten(),
        }),
      current_time_marker: z
        .object({
          visible: z
            .boolean()
            .default(DEFAULT_CURRENT_TIME_MARKER_VISIBLE)
            .meta({
              description: 'Show current time marker line',
              ...tfRename('show_current_time_marker'),
            }),
        })
        .strict()
        .optional()
        .meta({ description: 'Current time marker configuration', ...tfFlatten() }),
    })
    .strict()
    .optional()
    .meta({
      id: 'visXyStylingOverlays',
      description: 'Visual overlays drawn on top of the chart canvas',
    })
);

const visXyFittingSchema = lazySchema(() =>
  z
    .object({
      type: z
        .union([
          z.literal('none'),
          z.literal('zero'),
          z.literal('linear'),
          z.literal('carry'),
          z.literal('lookahead'),
          z.literal('average'),
          z.literal('nearest'),
        ])
        .meta({ description: 'Fitting function type for missing data' }),
      emphasize: z
        .boolean()
        .optional()
        .meta({
          description:
            'Visually distinguish fitted segments with a dashed line style and reduced area opacity',
          ...tfRename('dotted'),
        }),
      extend: z
        .union([z.literal('none'), z.literal('zero'), z.literal('nearest')])
        .optional()
        .meta({
          description:
            'How to render line and area edges when data does not cover the full X domain',
          ...tfRename('end_value'),
        }),
    })
    .strict()
    .optional()
    .meta({
      id: 'visXyFitting',
      description: 'Missing data interpolation configuration for line and area series',
    })
);

const visXyStylingPointsSchema = lazySchema(() =>
  z
    .object({
      visibility: z
        .union([z.literal('auto'), z.literal('visible'), z.literal('hidden')])
        .default(DEFAULT_POINTS_VISIBILITY)
        .optional()
        .meta({
          description: 'Data point marker visibility on line and area series',
          ...tfRename('point_visibility'),
          ...tfValues({ visible: 'always', hidden: 'never' }),
        }),
    })
    .strict()
    .optional()
    .meta({
      id: 'visXyStylingPoints',
      description: 'Data point marker settings for line and area series',
    })
);

const visXyStylingAreasSchema = lazySchema(() =>
  z
    .object({
      fill_opacity: z
        .number()
        .min(0)
        .max(2)
        .default(DEFAULT_AREAS_FILL_OPACITY)
        .optional()
        .meta({ description: 'Area fill opacity (0-1 typical, max 2 for legacy)' }),
      fill: z
        .enum(['solid', 'gradient'])
        .default(DEFAULT_AREAS_FILL)
        .optional()
        .meta({
          description: 'Area fill type: solid or gradient.',
          openapi: {
            availability: {
              since: '9.6.0',
            },
          },
          // The provider has no area fill type.
          ...tfOmit(),
        }),
    })
    .strict()
    .optional()
    .meta({
      id: 'visXyStylingAreas',
      description: 'Area-specific rendering settings',
    })
);

const visXyStylingBarsSchema = lazySchema(() =>
  z
    .object({
      minimum_height: z
        .number()
        .min(0)
        .default(DEFAULT_BARS_MINIMUM_HEIGHT)
        .optional()
        .meta({ description: 'Minimum bar height in pixels', ...tfRename('minimum_bar_height') }),
      data_labels: z
        .object({
          visible: z
            .boolean()
            .default(DEFAULT_DATA_LABELS_VISIBLE)
            .meta({
              description: 'Display value labels on bar data points',
              ...tfRename('show_value_labels'),
            }),
        })
        .strict()
        .optional()
        .meta({ description: 'Data label configuration for bar series', ...tfFlatten() }),
    })
    .strict()
    .optional()
    .meta({
      id: 'visXyStylingBars',
      description: 'Bar-specific rendering settings',
    })
);

const xyStylingSchema = lazySchema(() =>
  z
    .object({
      // The provider splits styling into `decorations` (everything but fitting, flattened) and `fitting`.
      // Chart-level (always present)
      overlays: visXyStylingOverlaysSchema.meta({ ...tfFlatten(), ...tfGroup('decorations') }),

      // Lines + areas shared (alphabetical)
      // The provider requires `fitting`; Lens leaves it out of charts with no lines or areas.
      fitting: visXyFittingSchema.meta(tfDefault({ type: 'none' })),
      interpolation: z
        .union([
          z.literal(XY_API_LINE_INTERPOLATION.LINEAR),
          z.literal(XY_API_LINE_INTERPOLATION.SMOOTH),
          z.literal(XY_API_LINE_INTERPOLATION.STEPPED),
        ])
        .optional()
        .meta({
          description: 'Curve interpolation method for line and area series. Defaults to linear.',
          ...tfGroup('decorations'),
          ...tfRename('line_interpolation'),
        }),
      points: visXyStylingPointsSchema.meta({ ...tfFlatten(), ...tfGroup('decorations') }),

      // Series-type specific (alphabetical)
      areas: visXyStylingAreasSchema.meta({ ...tfFlatten(), ...tfGroup('decorations') }),
      bars: visXyStylingBarsSchema.meta({ ...tfFlatten(), ...tfGroup('decorations') }),
    })
    .strict()
    .meta({
      id: 'visXyStyling',
      description: 'Visual styling options for the chart',
    })
);

/*
 * Legend schema variants
 */

const xyLegendOutsideHorizontalSchema = lazySchema(() =>
  sharedLegendSchema
    .extend({
      placement: z.literal('outside').optional(),
      layout: z
        .union([gridLayout, listLayout])
        .optional()
        .meta({ ...tfUnion({ merge: true }), ...tfFlatten() }),
      position: z.enum(['top', 'bottom']).optional(),
    })
    .meta({
      id: 'visXyLegendOutsideHorizontal',
      title: 'Outside horizontal',
      description: 'Outside legend positioned horizontal (top/bottom) of the chart',
    })
);

const xyLegendOutsideVerticalSchema = lazySchema(() =>
  sharedLegendSchema
    .extend({
      placement: z.literal('outside').optional(),
      layout: gridLayout.optional().meta(tfFlatten()),
      position: z.enum(['left', 'right']).optional(),
      size: legendSizeSchema,
    })
    .meta({
      id: 'visXyLegendOutsideVertical',
      title: 'Outside vertical',
      description: 'Outside legend positioned vertical (left/right) of the chart',
    })
);

const xyLegendInsideSchema = lazySchema(() =>
  sharedLegendSchema
    .extend({
      placement: z.literal('inside'),
      layout: gridLayout.optional().meta(tfFlatten()),
      columns: z
        .number()
        .min(1)
        .max(5)
        .optional()
        .meta({ description: 'Number of legend columns' }),
      position: cornerPositionSchema.optional().meta({
        description: 'Legend position inside the chart',
        ...tfRename('alignment'),
      }),
    })
    .meta({
      id: 'visXyLegendInside',
      title: 'Inside',
      description: 'Inside legend',
    })
);

/**
 * Shared settings that apply to the entire XY chart visualization
 */
const xySharedSettings = {
  legend: z
    .union([xyLegendOutsideHorizontalSchema, xyLegendOutsideVerticalSchema, xyLegendInsideSchema])
    .optional()
    .meta({
      id: 'visXyLegend',
      title: 'Legend',
      description: 'Legend configuration for XY chart',
      // The provider holds every placement in one `legend` object, with `inside` as a boolean.
      ...tfUnion({
        discriminator: 'placement',
        default_value: 'outside',
        flatten_variants: true,
        discriminator_attribute: { name: 'inside', values: { inside: true, outside: false } },
      }),
    }),

  axis: z
    .object({
      x: xAxisSchema.optional(),
      y: yAxisSchema.optional(),
      y2: yAxisSchema.optional(),
    })
    .strict()
    .optional()
    .meta({
      id: 'visApiXyAxisConfig',
      title: 'Axis',
      description:
        'Axis configuration for X, Y, and Y2 axes. The Y axis is on the start (leading) side, the Y2 axis is on the end (trailing) side.',
    }),
  styling: xyStylingSchema.optional().meta(tfFlatten()),
};

const yMetricOnAxisSchema = lazySchema(() =>
  z
    .union([z.literal('y'), z.literal('y2')])
    .default('y')
    .meta({
      description:
        'The Y axis this metric is plotted on. Values match the root axis configuration keys (axis.y, axis.y2). If omitted, defaults to the Y axis start (leading) side.',
    })
);
/**
 * Data layer configuration for standard (non-ES|QL) queries with breakdown and metrics
 */
const xyDataLayerSchemaNoESQL = lazySchema(() =>
  z
    .object({
      ...layerSettingsSchema.shape,
      ...dataSourceSchema.shape,
      ...xyDataLayerSharedShape,
      breakdown_by: getBucketsWithChartDimensionSchema('xyBreakdown')
        .and(
          z.object({
            collapse_by: collapseBySchema.optional(),
            color: colorMappingSchema.optional(),
            aggregate_first: z.boolean().optional().meta({
              description:
                'When `true`, aggregates data before splitting into series. Defaults to `false`.',
            }),
          })
        )
        .optional(),
      y: z
        .array(
          getMetricsWithChartDimensionSchemaWithRefBasedOps('xyY').and(
            z.object({
              axis: yMetricOnAxisSchema.optional(),
              color: z.union([staticColorSchema, autoColorSchema]).default(AUTO_COLOR).optional(),
            })
          )
        )
        .max(100)
        .meta({ description: 'Array of metrics to display on Y-axis' }),
      x: getBucketsWithChartDimensionSchema('xyX').optional(),
    })
    .strict()
    .meta({
      id: 'visXyLayerNoESQL',
      ...tfVariant({
        key: 'data_layer',
        json_leaves: {
          data_source: 'data_source_json',
          breakdown_by: 'breakdown_by_json',
          x: 'x_json',
          'y[]': 'config_json',
        },
      }),
      title: 'Layer (DSL)',
      description: 'Data layer for standard queries with metrics and buckets',
    })
);

/**
 * Data layer configuration for ES|QL queries with column-based metrics
 */
const xyDataLayerSchemaESQL = lazySchema(() =>
  z
    .object({
      ...layerSettingsSchema.shape,
      ...dataSourceEsqlTableSchema.shape,
      ...xyDataLayerSharedShape,
      breakdown_by: esqlColumnWithFormatSchema
        .extend({
          color: colorMappingSchema.optional(),
          collapse_by: collapseBySchema.optional(),
        })
        .strict()
        .optional()
        .meta({ description: 'ES|QL column for breakdown' }),
      y: z
        .array(
          esqlColumnWithFormatSchema
            .extend({
              axis: yMetricOnAxisSchema.optional(),
              color: z.union([staticColorSchema, autoColorSchema]).default(AUTO_COLOR).optional(),
            })
            .strict()
            .meta({ description: 'ES|QL column for Y-axis metric' })
        )
        .max(100)
        .meta({ description: 'Array of ES|QL columns for Y-axis metrics' }),
      x: esqlColumnWithFormatSchema.optional(),
    })
    .strict()
    .meta({
      id: 'visXyLayerESQL',
      ...tfVariant({
        key: 'data_layer',
        json_leaves: {
          data_source: 'data_source_json',
          breakdown_by: 'breakdown_by_json',
          x: 'x_json',
          'y[]': 'config_json',
        },
      }),
      title: 'Layer (ES|QL)',
      description: 'Data layer for ES|QL queries with column references',
    })
);

const getListOfAvailableIcons = (description: string) =>
  z
    .union([
      z.literal('asterisk'),
      z.literal('alert'),
      z.literal('bell'),
      z.literal('bolt'),
      z.literal('bug'),
      z.literal('circle'),
      z.literal('editor_comment'),
      z.literal('flag'),
      z.literal('heart'),
      z.literal('map_marker'),
      z.literal('pin_filled'),
      z.literal('star_empty'),
      z.literal('star_filled'),
      z.literal('tag'),
      z.literal('triangle'),
    ])
    .meta({ description });

const STROKE_WIDTH_MIN = 1;
const STROKE_WIDTH_MAX = 10;

/**
 * Common visual configuration for reference lines
 */
const referenceLineLayerSharedShape = {
  fill: z
    .union([z.literal('above'), z.literal('below')])
    .optional()
    .meta({ description: 'Fill direction for reference line' }),
  text: z
    .object({
      visible: z.boolean().meta({ description: 'Show text label on the reference line' }),
    })
    .strict()
    .optional()
    .meta({ description: 'Reference line text label configuration' }),
  icon: getListOfAvailableIcons('Icon to display on the reference line').optional(),
  stroke_width: z
    .number()
    .min(STROKE_WIDTH_MIN)
    .max(STROKE_WIDTH_MAX)
    .optional()
    .meta({ description: 'Line width in pixels' }),
  stroke_dash: z
    .union([z.literal('solid'), z.literal('dashed'), z.literal('dotted')])
    .optional()
    .meta({ description: 'Line style' }),
  color: z.union([staticColorSchema, autoColorSchema]).default(AUTO_COLOR).optional(),
  position: z
    .union([z.literal('auto'), z.literal('left'), z.literal('right')])
    .optional()
    .meta({ description: 'Position of the icon and label relative to the reference line' }),
  axis: z
    .union([z.literal('x'), z.literal('y'), z.literal('y2')])
    .default('y')
    .optional()
    .meta({
      description:
        'The axis this reference line is drawn on. Values match the root axis configuration keys. If omitted, defaults to the primary Y axis.',
    }),
};

/**
 * Reference line layer for standard queries with threshold values
 */
const referenceLineLayerSchemaNoESQL = lazySchema(() =>
  z
    .object({
      ...layerSettingsSchema.shape,
      ...dataSourceSchema.shape,
      type: z.literal('reference_lines'),
      thresholds: z
        .array(
          getMetricsWithChartDimensionSchemaWithStaticOps('xyRefLine').and(
            z.object(referenceLineLayerSharedShape)
          )
        )
        .min(1)
        .max(100)
        .meta({ description: 'Array of reference line thresholds' }),
    })
    .strict()
    .meta({
      id: 'visXyReferenceLineLayerNoESQL',
      ...tfVariant({
        key: 'reference_line_layer',
        // The provider holds a threshold whole in the value_json of an object.
        json_leaves: { data_source: 'data_source_json', 'thresholds[]': 'value_json' },
      }),
      title: 'Reference Line Layer (DSL)',
      description: 'Reference line layer for standard queries',
    })
);

/**
 * Reference line layer with thresholds from ES|QL query columns.
 */
const esqlReferenceLineLayerSchema = lazySchema(() =>
  z
    .object({
      ...layerSettingsSchema.shape,
      ...dataSourceEsqlTableSchema.shape,
      type: z.literal('reference_lines'),
      thresholds: z
        .array(esqlColumnWithFormatSchema.extend(referenceLineLayerSharedShape))
        .min(1)
        .max(100)
        .meta({ description: 'Array of ES|QL-based reference line thresholds' }),
    })
    .strict()
    .meta({
      id: 'visXyReferenceLineLayerESQL',
      ...tfVariant({
        key: 'reference_line_layer',
        // The provider holds a threshold whole in the value_json of an object.
        json_leaves: { data_source: 'data_source_json', 'thresholds[]': 'value_json' },
      }),
      title: 'ES|QL Reference Line Layer',
      description: 'Reference lines defined by numeric columns from a layer-specific ES|QL query.',
    })
);

/**
 * Common properties for all annotation types
 */
const annotationEventShared = {
  color: z.union([staticColorSchema, autoColorSchema]).default(AUTO_COLOR).optional(),
  visible: z.boolean().optional().meta({ description: 'Show the annotation' }),
};

/**
 * Visual properties specific to point annotations
 */
const annotationPointShared = {
  ...annotationEventShared,
  icon: getListOfAvailableIcons('Icon to display at the annotation point').optional(),
  line: z
    .object({
      stroke_width: z
        .number()
        .min(STROKE_WIDTH_MIN)
        .max(STROKE_WIDTH_MAX)
        .meta({ description: 'Vertical line width in pixels' }),
      stroke_dash: z
        .union([z.literal('solid'), z.literal('dashed'), z.literal('dotted')])
        .meta({ description: 'Vertical line style' }),
    })
    .strict()
    .optional()
    .meta({ description: 'Vertical line configuration for point annotation' }),
};

/**
 * Timestamp format for annotations (Unix timestamp or ISO date string)
 */
const annotationTimestampSchema = lazySchema(() =>
  z.union([
    z.number().meta({ description: 'Unix timestamp in milliseconds' }),
    z.string().meta({ description: 'ISO date string' }),
  ])
);

/**
 * Query-based annotation that finds events matching a filter
 */
const annotationQuery = lazySchema(() =>
  z
    .object({
      ...annotationPointShared,
      type: z.literal('query'),
      query: filterSchema,
      time_field: z.string().meta({ description: 'Field containing the timestamp' }),
      label: z.string().optional().meta({ description: 'Label text for the annotation' }),
      text: z
        .object({
          visible: z.boolean().meta({ description: 'Show text label on the annotation' }),
          field: z.string().optional().meta({ description: 'Field name for text label source' }),
        })
        .strict()
        .optional()
        .meta({ description: 'Annotation text label configuration' }),
      extra_fields: z
        .array(z.string().meta({ description: 'Additional field to include in tooltip' }))
        .max(100)
        .optional()
        .meta({ description: 'Additional fields for annotation tooltip' }),
    })
    .strict()
    .meta({
      id: 'visXyAnnotationQuery',
      description: 'Annotation from query results matching a filter',
    })
);

/**
 * Manually specified point annotation at a specific timestamp
 */
const annotationManualEvent = lazySchema(() =>
  z
    .object({
      ...annotationPointShared,
      type: z.literal('point'),
      timestamp: annotationTimestampSchema,
      label: z.string().optional().meta({ description: 'Label text for the annotation' }),
      text: z
        .object({
          visible: z.boolean().meta({ description: 'Show text label on the annotation' }),
        })
        .strict()
        .optional()
        .meta({ description: 'Annotation text label visibility' }),
    })
    .strict()
    .meta({
      id: 'visXyAnnotationManualEvent',
      description: 'Manual point annotation at specific timestamp',
    })
);

/**
 * Manually specified range annotation spanning a time interval
 */
const annotationManualRange = lazySchema(() =>
  z
    .object({
      ...annotationEventShared,
      type: z.literal('range'),
      interval: z
        .object({
          from: annotationTimestampSchema,
          to: annotationTimestampSchema,
        })
        .strict()
        .meta({ description: 'Time range for annotation' }),
      label: z.string().optional().meta({ description: 'Label text for the annotation' }),
      fill: z
        .union([z.literal('inside'), z.literal('outside')])
        .default('inside')
        .optional()
        .meta({ description: 'Fill direction for range' }),
    })
    .strict()
    .meta({
      id: 'visXyAnnotationManualRange',
      description: 'Manual range annotation spanning time interval',
    })
);

/**
 * Annotation layer containing query-based, point, and range annotations (by-value)
 */
const annotationLayerByValueSchema = lazySchema(() =>
  z
    .object({
      ...ignoringGlobalFiltersSchema.shape,
      // A by-value annotation layer does not require its own data source: manual
      // point-in-time/range annotations carry no field references and the Lens XY
      // renderer resolves the data view by falling back to the chart's data layers.
      // When omitted, the data view is re-derived from the sibling data layers when
      // converting back to Lens state. See
      // x-pack/.../lens/public/visualizations/xy/persistence.ts.
      data_source: dataSourceSchema.shape.data_source.optional(),
      type: z.literal('annotations'),
      events: z
        .array(z.union([annotationQuery, annotationManualEvent, annotationManualRange]))
        .min(1)
        .max(100)
        .meta({ description: 'Array of annotation configurations' }),
    })
    .strict()
    .meta({
      id: 'visXyAnnotationLayerNoESQL',
      ...tfVariant({ omit: true }),
      title: 'Annotation Layer (DSL)',
      description: 'Layer containing annotations (query-based, points, and ranges)',
    })
);

/**
 * By-reference annotation layer that links to a library annotation group
 */
const annotationByRefLayerSchema = lazySchema(() =>
  z
    .object({
      type: z.literal('annotation_group'),
      group_id: z
        .string()
        .meta({ description: 'ID of the linked annotation group from the library' }),
    })
    .strict()
    .meta({
      id: 'visXyAnnotationByRefLayer',
      ...tfVariant({ omit: true }),
      title: 'Annotation Layer (By Reference)',
      description: 'Reference to a library annotation group',
    })
);

const annotationLayerSchema = lazySchema(() =>
  z.union([annotationLayerByValueSchema, annotationByRefLayerSchema]).meta({
    id: 'visXyAnnotationLayer',
    description: 'Annotation layer which can be defined by-value or by-reference',
  })
);

const xyLayerUnionNoESQL = lazySchema(() =>
  z
    .union([
      xyDataLayerSchemaNoESQL,
      referenceLineLayerSchemaNoESQL,
      annotationLayerByValueSchema,
      annotationByRefLayerSchema,
    ])
    .meta({
      id: 'visXyLayersNoESQL',
      // Keys live on the branches
      ...tfUnion({
        discriminator: 'type',
        discriminator_placement: 'outside',
        exclusivity: 'conflicts_with',
      }),
      description: 'XY chart layer types for DSL queries',
    })
);

/**
 * Annotation layer for ES|QL charts: manual (point/range) annotations only.
 * Query-based annotations require a data view and are hidden in the ES|QL UI,
 * so the API surface matches. This is deliberately narrower than
 * `annotationLayerByValueSchema`; widening it later (e.g. adding an ES|QL-based
 * event type) is an additive, non-breaking change.
 */
const annotationLayerESQLSchema = lazySchema(() =>
  z
    .object({
      ...ignoringGlobalFiltersSchema.shape,
      // no `data_source`: manual annotations carry no field references and the
      // Lens XY runtime resolves the data view from the chart's data layers
      type: z.literal('annotations'),
      events: z
        .array(z.union([annotationManualEvent, annotationManualRange]))
        .min(1)
        .max(100)
        .meta({ description: 'Array of static annotation configurations' }),
    })
    .strict()
    .meta({
      id: 'visXyAnnotationLayerESQL',
      ...tfVariant({ omit: true }),
      title: 'Annotation Layer (ES|QL)',
      description: 'Layer containing annotations (points and ranges)',
    })
);

/**
 * Static-value reference line layer for ES|QL charts.
 */
const staticReferenceLineLayerSchemaForESQLCharts = lazySchema(() =>
  z
    .object({
      ...layerSettingsSchema.shape,
      ...dataSourceSchema.shape,
      type: z.literal('reference_lines'),
      thresholds: z
        .array(staticOperationDefinitionSchema.extend(referenceLineLayerSharedShape))
        .min(1)
        .max(100)
        .meta({ description: 'Array of static value reference line thresholds' }),
    })
    .strict()
    .meta({
      id: 'visXyReferenceLineLayerESQLStatic',
      ...tfVariant({
        key: 'reference_line_layer',
        // The provider holds a threshold whole in the value_json of an object.
        json_leaves: { data_source: 'data_source_json', 'thresholds[]': 'value_json' },
      }),
      title: 'Static Reference Line Layer for ES|QL Charts',
      description: 'Reference lines defined by constant numeric values on ES|QL charts.',
    })
);

const xyLayerUnionESQL = lazySchema(() =>
  z
    .union([
      xyDataLayerSchemaESQL,
      staticReferenceLineLayerSchemaForESQLCharts,
      esqlReferenceLineLayerSchema,
      annotationLayerESQLSchema,
    ])
    .meta({
      id: 'visXyLayersESQL',
      // Keys live on the branches
      ...tfUnion({
        discriminator: 'type',
        discriminator_placement: 'outside',
        exclusivity: 'conflicts_with',
      }),
      description: 'XY chart layer types for ES|QL queries.',
    })
);

/**
 * XY chart state for DSL layers
 */
export const xyConfigSchemaNoESQL = lazySchema(() =>
  z
    .object({
      type: z.literal('xy'),
      ...sharedPanelInfoSchema.shape,
      ...xySharedSettings,
      ...dslOnlyPanelInfoSchema.shape,
      layers: z.array(xyLayerUnionNoESQL).min(1).max(100).meta({ description: 'Chart layers' }),
    })
    .meta({
      id: 'visXyChartNoESQL',
      title: 'XY Chart (DSL)',
      description: 'XY chart configuration for DSL queries',
    })
);

/**
 * XY chart state for ES|QL data layers. Annotation and reference line layers may
 * accompany ES|QL data layers; annotation layers never use the ES|QL datasource
 * (query annotations resolve their own data view, manual annotations need none).
 */
export const xyConfigSchemaESQL = lazySchema(() =>
  z
    .object({
      type: z.literal('xy'),
      ...sharedPanelInfoSchema.shape,
      ...xySharedSettings,
      layers: z.array(xyLayerUnionESQL).min(1).max(100).meta({ description: 'ES|QL chart layers' }),
    })
    .meta({
      id: 'visXyChartESQL',
      title: 'XY Chart (ES|QL)',
      description: 'XY chart configuration for ES|QL queries',
    })
);

/**
 * XY chart state
 */
export const xyConfigSchema = lazySchema(() =>
  z.union([xyConfigSchemaNoESQL, xyConfigSchemaESQL]).meta({
    id: 'visXyChart',
    title: 'XY Chart',
    ...tfUnion({ merge: true }),
    description: 'XY chart configuration',
  })
);

export type XYConfigNoESQL = z.output<typeof xyConfigSchemaNoESQL>;
export type XYConfigESQL = z.output<typeof xyConfigSchemaESQL>;
export type XYConfig = z.output<typeof xyConfigSchema>;
export type XYConfigInput = z.input<typeof xyConfigSchema>;
export type DataLayerTypeESQL = z.output<typeof xyDataLayerSchemaESQL>;
export type DataLayerTypeNoESQL = z.output<typeof xyDataLayerSchemaNoESQL>;
export type DataLayerType = DataLayerTypeNoESQL | DataLayerTypeESQL;
export type ReferenceLineLayerTypeESQL = z.output<typeof esqlReferenceLineLayerSchema>;
export type ReferenceLineLayerTypeNoESQL = z.output<typeof referenceLineLayerSchemaNoESQL>;
export type ReferenceLineLayerType = ReferenceLineLayerTypeNoESQL | ReferenceLineLayerTypeESQL;
export type AnnotationLayerType = z.output<typeof annotationLayerSchema>;
export type AnnotationLayerByRefType = z.output<typeof annotationByRefLayerSchema>;
export type AnnotationLayerByValueType = z.output<typeof annotationLayerByValueSchema>;
/**
 * Layers whose data source is ES|QL. Annotation layers are intentionally excluded
 * even though ES|QL charts may contain them: they never use the ES|QL datasource
 * (query annotations carry their own data-view data source, manual annotations none).
 */
export type LayerTypeESQL = DataLayerTypeESQL | ReferenceLineLayerTypeESQL;
export type LayerTypeNoESQL =
  | DataLayerTypeNoESQL
  | ReferenceLineLayerTypeNoESQL
  | AnnotationLayerType;
export type XYLayer = LayerTypeNoESQL | LayerTypeESQL;

export type XYLegendOutsideHorizontal = z.output<typeof xyLegendOutsideHorizontalSchema>;
export type XYLegendOutsideVertical = z.output<typeof xyLegendOutsideVerticalSchema>;
export type XYLegendInside = z.output<typeof xyLegendInsideSchema>;
export type XYLegendStatistic = z.output<typeof statisticsSchema>;
export type XYLegendSize = z.output<typeof legendSizeSchema>;
