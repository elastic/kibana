/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  AS_CODE_DATA_VIEW_REFERENCE_TYPE,
  AS_CODE_DATA_VIEW_SPEC_TYPE,
} from '@kbn/as-code-data-views-schema';
import { LENS_METRIC_SECONDARY_TREND_PALETTES } from '@kbn/lens-common';
import type { MetricVisualizationState, TermsIndexPatternColumn } from '@kbn/lens-common';

import { validator } from '../utils/validator';
import { DEFAULT_LAYER_ID } from '../../constants';
import { metricConfigSchema, type MetricConfig } from '../../schema/charts/metric';
import { AUTO_COLOR, NO_COLOR } from '../../schema/color';
import { getPalettes, KbnPalette } from '@kbn/palettes';
import { LensConfigBuilder } from '../../config_builder';
import {
  simpleMetricAttributes,
  breakdownMetricAttributes,
  complexMetricAttributes,
  breakdownMetricWithFormulaRefColumnsAttributes,
  selectorColorByValueAttributes,
  defaultColorByValueAttributes,
  dynamicColorsMetricAttributes,
  singleBandMetricAttributes,
  tsvbSingleRuleMetricAttributes,
} from './lens_state_config.mock';
import {
  simpleMetricAPIAttributes,
  breakdownMetricAPIAttributes,
  complexMetricAPIAttributes,
  complexESQLMetricAPIAttributes,
  esqlMetricWithTrendAPIAttributes,
  metricAPIWithTermsRankedBySecondary,
} from './lens_api_config.mock';

describe('Metric', () => {
  const baseMetric = {
    type: 'metric',
    title: 'Color default test',
    data_source: {
      type: AS_CODE_DATA_VIEW_SPEC_TYPE,
      index_pattern: 'test-index',
      time_field: '@timestamp',
    },
    metrics: [
      {
        type: 'primary',
        operation: 'count',
        empty_as_null: false,
      },
    ],
    sampling: 1,
    ignore_global_filters: false,
  } satisfies MetricConfig;

  describe('secondary comparison palette', () => {
    const esqlMetric = (palette?: string) => ({
      type: 'metric',
      data_source: { type: 'esql', query: 'FROM logs' },
      metrics: [
        { type: 'primary', column: 'clusters' },
        { type: 'secondary', column: 'clusters_2', compare: { to: 'primary', palette } },
      ],
    });

    it.each([
      'random',
      KbnPalette.Neutral,
      'reversed',
      'status_reversed_extra',
      'status_reversed_reversed',
    ])('rejects %s', (palette) => {
      expect(metricConfigSchema.safeParse(esqlMetric(palette)).success).toBe(false);
    });

    const basePalettes = [
      ...LENS_METRIC_SECONDARY_TREND_PALETTES,
      'default',
      'elastic_line_optimized',
      'severity',
      'eui_amsterdam',
      'kibana_v7_legacy',
      'elastic_brand_2023',
      'status',
    ];

    it.each(basePalettes.flatMap((id) => [id, `${id}_reversed`]))('round-trips %s', (palette) => {
      validator.metric.fromApi(metricConfigSchema.parse(esqlMetric(palette)));
    });

    it.each([
      { palette: undefined, paletteId: 'compare_to', reversed: false },
      { palette: 'compare_to_reversed', paletteId: 'compare_to', reversed: true },
      { palette: 'status_reversed', paletteId: 'status', reversed: true },
    ])('stores $palette as a base ID and reversal flag', ({ palette, paletteId, reversed }) => {
      const builder = new LensConfigBuilder();
      const state = builder.fromAPIFormat(metricConfigSchema.parse(esqlMetric(palette)));
      const viz = state.state.visualization as MetricVisualizationState;
      expect(viz.secondaryTrend).toMatchObject({ paletteId, reversed });
      const output = metricConfigSchema.parse(builder.toAPIFormat(state));
      expect(output.metrics[1]).toMatchObject({ compare: { palette: palette ?? 'compare_to' } });
    });

    it.each([
      ['status_reversed', 'status_reversed'],
      ['status_reversed_reversed', 'status_reversed'],
      ['reversed', 'compare_to_reversed'],
    ])('exports legacy palette ID %s with a single suffix', (paletteId, palette) => {
      const builder = new LensConfigBuilder();
      const state = builder.fromAPIFormat(metricConfigSchema.parse(esqlMetric('status')));
      const viz = state.state.visualization as MetricVisualizationState;
      Object.assign(viz.secondaryTrend ?? {}, { paletteId, reversed: true });

      const output = metricConfigSchema.parse(builder.toAPIFormat(state));
      expect(output.metrics[1]).toMatchObject({ compare: { palette } });
    });
  });

  describe('state transform validation', () => {
    it('should convert a simple metric', () => {
      validator.metric.fromState(simpleMetricAttributes);
    });

    it('should convert a complex metric', () => {
      validator.metric.fromState(complexMetricAttributes);
    });

    it('should convert a breakdown-by metric', () => {
      validator.metric.fromState(breakdownMetricAttributes);
    });

    it('should convert a breakdown-by metric with formula reference columns and rank_by in the terms bucket operation', () => {
      validator.metric.fromState(breakdownMetricWithFormulaRefColumnsAttributes);
    });

    it('should convert a default color by value palette', () => {
      validator.metric.fromState(defaultColorByValueAttributes);
    });

    it('should convert a selector color by value palette', () => {
      validator.metric.fromState(selectorColorByValueAttributes);
    });

    it('should convert a dynamic colors metric', () => {
      validator.metric.fromState(dynamicColorsMetricAttributes);
    });
  });

  describe('api transform validation', () => {
    it('should convert a simple metric', () => {
      validator.metric.fromApi(simpleMetricAPIAttributes);
    });

    it('should convert a complex metric', () => {
      validator.metric.fromApi(complexMetricAPIAttributes);
    });

    it('should convert a breakdown-by metric', () => {
      validator.metric.fromApi(breakdownMetricAPIAttributes);
    });

    it('should convert a complex ESQL metric chart', () => {
      validator.metric.fromApi(complexESQLMetricAPIAttributes);
    });

    it('should convert an ESQL metric with trend background chart', () => {
      validator.metric.fromApi(esqlMetricWithTrendAPIAttributes);
    });

    it('should convert a metric with a terms agg ranked by secondary metric', () => {
      validator.metric.fromApi(metricAPIWithTermsRankedBySecondary);
    });
  });

  describe('comparison palette backwards compatibility with unvalidated input', () => {
    const getComparePalette = (palette: string) => {
      const builder = new LensConfigBuilder(undefined, true);
      const config = {
        ...baseMetric,
        metrics: [
          ...baseMetric.metrics,
          {
            type: 'secondary',
            operation: 'count',
            compare: { to: 'baseline', baseline: 0, palette },
          },
        ],
      } as MetricConfig;
      const apiOutput = builder.toAPIFormat(builder.fromAPIFormat(config)) as MetricConfig;
      const secondary = apiOutput.metrics.find(({ type }) => type === 'secondary');
      return (secondary as { compare?: { palette?: string } }).compare?.palette;
    };

    it.each([
      ['compare_to', 'compare_to'],
      ['compare_to_reversed', 'compare_to_reversed'],
      ['compare_to_reversed_reversed', 'compare_to_reversed'],
    ])('should write %s back as %s', (palette, expected) => {
      expect(getComparePalette(palette)).toBe(expected);
    });

    it('should normalise a very long run of _reversed suffixes quickly', () => {
      const start = Date.now();
      expect(getComparePalette('compare_to' + '_reversed'.repeat(10000))).toBe(
        'compare_to_reversed'
      );
      expect(Date.now() - start).toBeLessThan(2000);
    });

    it('rejects a long run of non-trailing _reversed tokens', () => {
      const palette = '_reversed'.repeat(10000) + 'x';
      const start = Date.now();
      expect(() => getComparePalette(palette)).toThrow('Unsupported metric comparison palette');
      expect(Date.now() - start).toBeLessThan(2000);
    });
  });

  describe('icon decoration', () => {
    const icons = [
      ['article', 'article'],
      ['branch', 'branch'],
      ['calendar', 'calendar'],
      ['document', 'document'],
      ['documents', 'documents'],
      ['money', 'money'],
      ['payment', 'payment'],
      ['product_agent', 'productAgent'],
      ['server', 'server'],
      ['user', 'user'],
      ['users', 'users'],
    ] as const;

    it.each(icons)('should convert the "%s" icon from the API', (apiName) => {
      validator.metric.fromApi({
        ...simpleMetricAPIAttributes,
        styling: {
          ...simpleMetricAPIAttributes.styling,
          icon: { name: apiName, alignment: 'right' },
        },
      });
    });

    it.each(icons)('should convert the "%s" icon from the state', (_apiName, stateName) => {
      const visualization = simpleMetricAttributes.state.visualization as MetricVisualizationState;
      validator.metric.fromState({
        ...simpleMetricAttributes,
        state: {
          ...simpleMetricAttributes.state,
          visualization: { ...visualization, icon: stateName, iconAlign: 'right' },
        },
      });
    });
  });

  describe('trendline persistence', () => {
    it('should preserve an ESQL metric trendline when serializing renderable Lens state', () => {
      const builder = new LensConfigBuilder(undefined, true);
      const lensState = builder.fromAPIFormat(esqlMetricWithTrendAPIAttributes);
      const visualization = lensState.state.visualization as MetricVisualizationState;

      expect(visualization.trendlineLayerId).toBeDefined();
      expect(visualization.trendlineMetricAccessor).toBeDefined();
      expect(visualization.trendlineTimeAccessor).toBeDefined();

      delete visualization.trendlineLayerType;

      const apiOutput = builder.toAPIFormat(lensState) as MetricConfig;
      const [primaryMetric] = apiOutput.metrics;

      expect(primaryMetric).toMatchObject({
        type: 'primary',
        background_chart: { type: 'trend' },
      });
    });

    it('uses an aliased TBUCKET result column for a TS metric trendline', () => {
      const builder = new LensConfigBuilder(undefined, true);
      const query =
        'TS metrics-* | STATS avg_cpu = AVG(AVG_OVER_TIME(cpu)) BY custom_time_bucket = TBUCKET(100)';
      const lensState = builder.fromAPIFormat({
        type: 'metric',
        title: 'TS metric with aliased TBUCKET trendline',
        data_source: { type: 'esql', query },
        ignore_global_filters: false,
        sampling: 1,
        metrics: [
          {
            type: 'primary',
            column: 'avg_cpu',
            background_chart: { type: 'trend' },
          },
        ],
      } satisfies MetricConfig);
      const visualization = lensState.state.visualization as MetricVisualizationState;
      const trendlineLayerId = visualization.trendlineLayerId;
      const trendlineTimeAccessor = visualization.trendlineTimeAccessor;

      if (!trendlineLayerId || !trendlineTimeAccessor) {
        throw new Error('Expected trendline accessors in metric visualization state');
      }

      const trendlineLayer = lensState.state.datasourceStates.textBased?.layers[trendlineLayerId];
      expect(trendlineLayer?.query?.esql).toBe(query);
      expect(trendlineLayer?.query?.esql).not.toContain('BUCKET(@timestamp');
      expect(
        trendlineLayer?.columns.find(({ columnId }) => columnId === trendlineTimeAccessor)
          ?.fieldName
      ).toBe('custom_time_bucket');
    });

    it('derives the trendline from the FORK branch producing the metric column', () => {
      const builder = new LensConfigBuilder(undefined, true);
      const query =
        'FROM kibana_sample_data_flights | WHERE timestamp >= ?_tstart AND timestamp < ?_tend | FORK (STATS `Total Flights` = COUNT(*)) (STATS `Flight Count` = COUNT(*) BY `Time Bucket` = BUCKET(timestamp, 100, ?_tstart, ?_tend))';
      const lensState = builder.fromAPIFormat({
        type: 'metric',
        title: 'FORK metric with trendline',
        data_source: { type: 'esql', query },
        ignore_global_filters: false,
        sampling: 1,
        metrics: [
          {
            type: 'primary',
            column: 'Total Flights',
            background_chart: { type: 'trend' },
          },
        ],
      } satisfies MetricConfig);
      const visualization = lensState.state.visualization as MetricVisualizationState;
      const trendlineLayerId = visualization.trendlineLayerId;
      const trendlineTimeAccessor = visualization.trendlineTimeAccessor;

      if (!trendlineLayerId || !trendlineTimeAccessor) {
        throw new Error('Expected trendline accessors in metric visualization state');
      }

      const trendlineLayer = lensState.state.datasourceStates.textBased?.layers[trendlineLayerId];
      expect(trendlineLayer?.query?.esql).toBe(
        'FROM kibana_sample_data_flights | WHERE timestamp >= ?_tstart AND timestamp < ?_tend | STATS `Total Flights` = COUNT(*) BY BUCKET(timestamp, 100, ?_tstart, ?_tend)'
      );
      expect(trendlineLayer?.query?.esql).not.toContain('FORK');
      expect(
        trendlineLayer?.columns.find(({ columnId }) => columnId === trendlineTimeAccessor)
          ?.fieldName
      ).toBe('BUCKET(timestamp, 100, ?_tstart, ?_tend)');
    });
  });

  describe('form-based trendline breakdown ordering', () => {
    const TRENDLINE_LAYER_ID = `${DEFAULT_LAYER_ID}_trendline`;

    const trendlineBreakdownConfig = {
      type: 'metric',
      title: 'Metric - Trendline with breakdown',
      data_source: {
        type: AS_CODE_DATA_VIEW_SPEC_TYPE,
        index_pattern: 'test-index',
        time_field: '@timestamp',
      },
      metrics: [
        {
          type: 'primary',
          operation: 'average',
          field: 'system.cpu',
          background_chart: { type: 'trend' },
        },
        {
          type: 'secondary',
          operation: 'average',
          field: 'bytes',
        },
      ],
      breakdown_by: {
        operation: 'terms',
        fields: ['host.name'],
        limit: 3,
        columns: 3,
        rank_by: { type: 'metric', metric_index: 0, direction: 'desc' },
      },
      sampling: 1,
      ignore_global_filters: false,
    } satisfies MetricConfig;

    const getTermsColumn = (
      lensState: ReturnType<LensConfigBuilder['fromAPIFormat']>,
      layerId: string,
      columnId: string
    ): TermsIndexPatternColumn => {
      const formBased = lensState.state.datasourceStates.formBased;
      if (!formBased) {
        throw new Error('expected a form-based datasource state');
      }
      return formBased.layers[layerId].columns[columnId] as TermsIndexPatternColumn;
    };

    it(`orders the trendline layer breakdown by the trendline layer's own metric column (rank_by primary)`, () => {
      const builder = new LensConfigBuilder(undefined, true);
      const lensState = builder.fromAPIFormat(trendlineBreakdownConfig);

      // The main layer breakdown orders by the main metric column.
      expect(
        getTermsColumn(lensState, DEFAULT_LAYER_ID, 'metric_accessor_breakdown').params.orderBy
      ).toEqual({ type: 'column', columnId: 'metric_accessor_metric' });

      // The trendline layer breakdown must order by the trendline layer's own metric column,
      // otherwise the runtime terms agg silently falls back to `_key` (alphabetical) ordering.
      const trendlineBreakdown = getTermsColumn(
        lensState,
        TRENDLINE_LAYER_ID,
        'metric_accessor_breakdown_trendline'
      );
      expect(trendlineBreakdown.params.orderBy).toEqual({
        type: 'column',
        columnId: 'metric_accessor_trendline',
      });

      // The referenced column must actually exist in the trendline layer.
      const trendlineLayer = lensState.state.datasourceStates.formBased!.layers[TRENDLINE_LAYER_ID];
      expect(trendlineLayer.columns).toHaveProperty('metric_accessor_trendline');
    });

    it('orders the trendline layer breakdown by the trendline secondary column (rank_by secondary)', () => {
      const config = {
        ...trendlineBreakdownConfig,
        breakdown_by: {
          ...trendlineBreakdownConfig.breakdown_by,
          rank_by: { type: 'metric', metric_index: 1, direction: 'desc' },
        },
      } satisfies MetricConfig;

      const builder = new LensConfigBuilder(undefined, true);
      const lensState = builder.fromAPIFormat(config);

      const trendlineBreakdown = getTermsColumn(
        lensState,
        TRENDLINE_LAYER_ID,
        'metric_accessor_breakdown_trendline'
      );
      expect(trendlineBreakdown.params.orderBy).toEqual({
        type: 'column',
        columnId: 'metric_accessor_secondary_trendlineX0',
      });

      const trendlineLayer = lensState.state.datasourceStates.formBased!.layers[TRENDLINE_LAYER_ID];
      expect(trendlineLayer.columns).toHaveProperty('metric_accessor_secondary_trendlineX0');
    });
  });

  describe('default application', () => {
    it('should emit AUTO_COLOR for primary metric when no color is specified', () => {
      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(baseMetric);
      const apiOutput = builder.toAPIFormat(lensState) as MetricConfig;

      expect(apiOutput.metrics[0].color).toEqual(AUTO_COLOR);
    });

    it('should emit NO_COLOR for secondary metric when no color is specified', () => {
      const config = {
        ...baseMetric,
        metrics: [
          ...baseMetric.metrics,
          {
            type: 'secondary',
            operation: 'average',
            field: 'bytes',
          },
        ],
      } satisfies MetricConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const apiOutput = builder.toAPIFormat(lensState) as MetricConfig;

      expect(apiOutput.metrics[0].color).toEqual(AUTO_COLOR);
      expect(apiOutput.metrics[1].color).toEqual(NO_COLOR);
    });

    it('should emit default density when no density is specified', () => {
      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(baseMetric);
      const apiOutput = builder.toAPIFormat(lensState) as MetricConfig;
      const visualization = lensState.state.visualization as MetricVisualizationState;

      expect(visualization.density).toBe('default');
      expect(apiOutput.styling?.density).toBe('default');
    });
  });

  describe('secondary metric name visibility', () => {
    const getConfigWithSecondaryLabel = (
      label?: NonNullable<NonNullable<MetricConfig['styling']>['secondary']>['label']
    ) =>
      ({
        ...baseMetric,
        metrics: [
          ...baseMetric.metrics,
          {
            type: 'secondary',
            operation: 'average',
            field: 'bytes',
          },
        ],
        ...(label ? { styling: { secondary: { label } } } : {}),
      }) satisfies MetricConfig;

    const convert = (config: MetricConfig) => {
      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      return {
        visualization: lensState.state.visualization as MetricVisualizationState,
        apiOutput: builder.toAPIFormat(lensState) as MetricConfig,
      };
    };

    it('should hide the name when no label visibility is specified', () => {
      const { visualization, apiOutput } = convert(getConfigWithSecondaryLabel());

      expect(visualization.secondaryNameVisibility).toBe('hidden');
      expect(apiOutput.styling?.secondary?.label).toEqual({ visible: false });
    });

    it('should hide the name when the label is explicitly not visible', () => {
      const { visualization, apiOutput } = convert(
        getConfigWithSecondaryLabel({ visible: false, placement: 'after' })
      );

      expect(visualization.secondaryNameVisibility).toBe('hidden');
      expect(apiOutput.styling?.secondary?.label).toEqual({ visible: false });
    });

    it.each(['before', 'after', 'tooltip'] as const)(
      'should round-trip a visible name with %s placement',
      (placement) => {
        const { visualization, apiOutput } = convert(
          getConfigWithSecondaryLabel({ visible: true, placement })
        );

        expect(visualization.secondaryNameVisibility).toBe(placement);
        expect(apiOutput.styling?.secondary?.label).toEqual({ visible: true, placement });
      }
    );

    it('should default a visible name to before the value', () => {
      const { visualization } = convert(getConfigWithSecondaryLabel({ visible: true }));

      expect(visualization.secondaryNameVisibility).toBe('before');
    });

    it('should keep the default placement of a visible name after schema parse', () => {
      const { apiOutput } = convert(getConfigWithSecondaryLabel({ visible: true }));
      const parsed = metricConfigSchema.parse(apiOutput);

      expect(apiOutput.styling?.secondary?.label).toEqual({ visible: true, placement: 'before' });
      expect(parsed.styling?.secondary?.label).toEqual({ visible: true, placement: 'before' });
    });

    it('should not add a placement after schema parse when the name is hidden', () => {
      const { apiOutput } = convert(
        getConfigWithSecondaryLabel({ visible: false, placement: 'after' })
      );
      const parsed = metricConfigSchema.parse(apiOutput);

      expect(apiOutput.styling?.secondary?.label).toEqual({ visible: false });
      expect(parsed.styling?.secondary?.label).toEqual({ visible: false });
    });
  });

  describe('legacy secondaryLabel on API round-trip', () => {
    const LEGACY_LABEL = 'Custom Name (label)';

    const getLegacyAttributes = () => {
      const attributes = structuredClone(complexMetricAttributes);
      const visualization = attributes.state.visualization as MetricVisualizationState;
      visualization.secondaryLabel = LEGACY_LABEL;
      const layer = attributes.state.datasourceStates.formBased!.layers[visualization.layerId];
      const column = layer.columns[visualization.secondaryMetricAccessor!];
      column.label = 'Custom Name';
      column.customLabel = true;
      return attributes;
    };

    it('emits leftover vis secondaryLabel as the secondary metric label', () => {
      const builder = new LensConfigBuilder(undefined, true);
      const api = builder.toAPIFormat(getLegacyAttributes()) as MetricConfig;
      const secondary = api.metrics.find((metric) => metric.type === 'secondary');

      expect(secondary?.label).toBe(LEGACY_LABEL);
    });

    it('writes leftover vis secondaryLabel onto the column and drops it from visualization', () => {
      const builder = new LensConfigBuilder(undefined, true);
      const so = builder.fromAPIFormat(builder.toAPIFormat(getLegacyAttributes()));
      const visualization = so.state.visualization as MetricVisualizationState;
      const column =
        so.state.datasourceStates.formBased!.layers[DEFAULT_LAYER_ID].columns
          .metric_accessor_secondary;

      expect(visualization).not.toHaveProperty('secondaryLabel');
      expect(column.label).toBe(LEGACY_LABEL);
      expect(column.customLabel).toBe(true);
    });

    it('does not overlay an empty leftover secondaryLabel', () => {
      const attributes = getLegacyAttributes();
      (attributes.state.visualization as MetricVisualizationState).secondaryLabel = '';
      const builder = new LensConfigBuilder(undefined, true);
      const api = builder.toAPIFormat(attributes) as MetricConfig;
      const secondary = api.metrics.find((metric) => metric.type === 'secondary');

      expect(secondary?.label).toBe('Custom Name');
    });
  });

  describe('hidden bar', () => {
    const getBackgroundChart = (config: MetricConfig) => {
      const [primaryMetric] = config.metrics;
      return 'background_chart' in primaryMetric ? primaryMetric.background_chart : undefined;
    };

    it('(SO -> API) keeps the bar and its max when showBar is set', () => {
      const attributes = structuredClone(complexMetricAttributes);
      (attributes.state.visualization as MetricVisualizationState).showBar = true;

      const apiOutput = new LensConfigBuilder().toAPIFormat(attributes) as MetricConfig;

      expect(getBackgroundChart(apiOutput)).toMatchObject({ type: 'bar' });
    });

    it('(SO -> API) drops the bar when the max is set but showBar is false', () => {
      // The editor's supporting visualization None/Trend keeps the max and sets showBar to false
      const attributes = structuredClone(complexMetricAttributes);
      (attributes.state.visualization as MetricVisualizationState).showBar = false;

      const apiOutput = new LensConfigBuilder().toAPIFormat(attributes) as MetricConfig;

      expect(getBackgroundChart(apiOutput)).toBeUndefined();
    });

    it('(SO -> API) drops the bar when showBar is missing, like the runtime', () => {
      const attributes = structuredClone(complexMetricAttributes);
      delete (attributes.state.visualization as MetricVisualizationState).showBar;

      const apiOutput = new LensConfigBuilder().toAPIFormat(attributes) as MetricConfig;

      expect(getBackgroundChart(apiOutput)).toBeUndefined();
    });

    it('(SO -> API -> SO) does not show a bar for a hidden one', () => {
      const attributes = structuredClone(complexMetricAttributes);
      (attributes.state.visualization as MetricVisualizationState).showBar = false;

      const builder = new LensConfigBuilder();
      const so = builder.fromAPIFormat(builder.toAPIFormat(attributes));
      const viz = so.state.visualization as MetricVisualizationState;

      expect(viz.showBar).toBe(false);
      expect(viz.maxAccessor).toBeUndefined();
    });
  });

  describe('color by value named palette', () => {
    it('(API -> SO -> API) round-trips a named palette on a single-value metric as a numeric range', () => {
      const config = {
        ...baseMetric,
        metrics: [
          {
            type: 'primary',
            operation: 'count',
            empty_as_null: false,
            color: {
              type: 'distributed_palette',
              palette: 'status',
            },
          },
        ],
      } satisfies MetricConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const viz = lensState.state.visualization as MetricVisualizationState;
      const apiOutput = builder.toAPIFormat(lensState) as MetricConfig;

      expect(viz.palette?.params?.rangeType).toBe('number');
      expect(viz.palette?.params?.continuity).toBe('all');
      expect(apiOutput.metrics[0].color).toEqual(config.metrics[0].color);
    });

    it('(API -> SO -> API) round-trips a named palette on a breakdown metric as a percentage range', () => {
      const config = {
        ...breakdownMetricAPIAttributes,
        metrics: [
          {
            type: 'primary',
            operation: 'count',
            empty_as_null: true,
            color: {
              type: 'distributed_palette',
              palette: 'temperature',
            },
          },
        ],
      } satisfies MetricConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const viz = lensState.state.visualization as MetricVisualizationState;
      const apiOutput = builder.toAPIFormat(lensState) as MetricConfig;

      expect(viz.palette?.params?.rangeType).toBe('percent');
      expect(apiOutput.metrics[0].color).toEqual(config.metrics[0].color);
    });

    it('(SO -> API) turns a single-value custom percent palette into the static color at 50%', () => {
      const attributes = structuredClone(defaultColorByValueAttributes);
      const viz = attributes.state.visualization as MetricVisualizationState;
      viz.palette = {
        type: 'palette',
        name: 'custom',
        params: {
          name: 'custom',
          reverse: false,
          rangeType: 'percent',
          rangeMin: 0,
          continuity: 'above',
          stops: [
            { color: '#f6726a', stop: 50 },
            { color: '#24c292', stop: 100 },
          ],
          colorStops: [
            { color: '#f6726a', stop: 0 },
            { color: '#24c292', stop: 50 },
          ],
        },
      };

      const apiOutput = new LensConfigBuilder().toAPIFormat(attributes) as MetricConfig;

      expect(apiOutput.metrics[0].color).toEqual({ type: 'static', color: '#24c292' });
    });

    it('(SO -> API) turns a single-value named percent palette into the static color at 50%', () => {
      const attributes = structuredClone(defaultColorByValueAttributes);
      const viz = attributes.state.visualization as MetricVisualizationState;
      viz.palette = {
        type: 'palette',
        name: 'status',
        params: { name: 'status', rangeType: 'percent', steps: 3, continuity: 'all' },
      };

      const apiOutput = new LensConfigBuilder().toAPIFormat(attributes) as MetricConfig;

      expect(apiOutput.metrics[0].color).toEqual({
        type: 'static',
        color: getPalettes(false).get('status').colors(3)[1],
      });
    });

    it('(SO -> API -> SO) keeps the numeric range of a single-value named palette ', () => {
      const builder = new LensConfigBuilder();
      const api = builder.toAPIFormat(defaultColorByValueAttributes);
      const so = builder.fromAPIFormat(api);
      const viz = so.state.visualization as MetricVisualizationState;

      expect(viz.palette?.params?.rangeType).toBe('number');
      // A distributed palette always opens both bounds so out-of-range values stay colored
      expect(viz.palette?.params?.continuity).toBe('all');
      expect(viz.palette?.params?.steps).toBe(3);
      expect(viz.palette?.params?.stops).toBeUndefined();
      expect(viz.palette?.params?.colorStops).toBeUndefined();
    });

    it('(SO -> API -> SO) reconstructs a percentage range for a breakdown named palette even when the SO stored a numeric range', () => {
      // Breakdown shape reconstructs as `percent`, so a stored `number` range is intentionally contradictory.
      const attributes = structuredClone(breakdownMetricAttributes);
      const inViz = attributes.state.visualization as MetricVisualizationState;
      inViz.palette = {
        type: 'palette',
        name: 'status',
        params: {
          name: 'status',
          reverse: false,
          rangeType: 'number',
          // @ts-expect-error - null is allowed for rangeMin and rangeMax
          rangeMin: null,
          // @ts-expect-error - null is allowed for rangeMin and rangeMax
          rangeMax: null,
          progression: 'fixed',
          // correct stops
          stops: [
            {
              color: '#24c292',
              stop: 1548.66,
            },
            {
              color: '#fcd883',
              stop: 3097.33,
            },
            {
              color: '#f6726a',
              stop: 4646,
            },
          ],
          steps: 3,
          colorStops: [],
          continuity: 'all',
          maxSteps: 5,
        },
      };

      const builder = new LensConfigBuilder();
      const api = builder.toAPIFormat(attributes);
      const so = builder.fromAPIFormat(api);
      const outViz = so.state.visualization as MetricVisualizationState;

      expect(outViz.palette?.params?.rangeType).toBe('percent');
      expect(outViz.palette?.params?.steps).toBe(3);
      // A distributed palette always opens both bounds so out-of-range values stay colored
      expect(outViz.palette?.params?.continuity).toBe('all');
      expect(outViz.palette?.params?.stops).toBeUndefined();
      expect(outViz.palette?.params?.colorStops).toBeUndefined();
    });
  });

  describe('single band color by value', () => {
    const builder = new LensConfigBuilder();

    it.each([
      ['above', { gte: 2000 }],
      ['none', { gte: 2000, lte: 3000 }],
      ['below', { lte: 3000 }],
    ] as const)(
      '(SO -> API) exports a band made in the editor with continuity %s as one step',
      (continuity, step) => {
        const attributes = singleBandMetricAttributes[continuity];
        validator.metric.fromState(attributes);
        const apiOutput = metricConfigSchema.parse(builder.toAPIFormat(attributes));
        expect(apiOutput.metrics[0].color).toEqual({
          type: 'dynamic',
          range: 'absolute',
          steps: [{ ...step, color: '#24c292' }],
        });
      }
    );

    it('(SO -> API -> SO) keeps the max typed in the editor, as a dashboard save does', () => {
      const { state } = builder.fromAPIFormat(builder.toAPIFormat(singleBandMetricAttributes.none));

      expect(state.visualization).toMatchObject({
        palette: { params: { continuity: 'none', rangeMin: 2000, rangeMax: 3000 } },
      });
    });

    it('(SO -> API) exports a TSVB color rule converted to Lens as one step', () => {
      validator.metric.fromState(tsvbSingleRuleMetricAttributes);
      const apiOutput = metricConfigSchema.parse(
        builder.toAPIFormat(tsvbSingleRuleMetricAttributes)
      );
      expect(apiOutput.metrics[0].color).toEqual({
        type: 'dynamic',
        range: 'absolute',
        steps: [{ gte: 1000, color: '#24c292' }],
      });
    });

    it('(API -> SO -> API) keeps a single step with no upper bound', () => {
      // The panel from the issue, as the dashboards API parses it
      const config = metricConfigSchema.parse({
        type: 'metric',
        data_source: {
          type: AS_CODE_DATA_VIEW_REFERENCE_TYPE,
          ref_id: '90943e30-9a47-11e8-b64d-95841ca0b247',
        },
        metrics: [
          {
            empty_as_null: true,
            operation: 'count',
            type: 'primary',
            color: { type: 'dynamic', range: 'absolute', steps: [{ gte: 11, color: '#24c292' }] },
            apply_color_to: 'value',
          },
        ],
        breakdown_by: {
          operation: 'terms',
          fields: ['agent.keyword'],
          limit: 9,
          rank_by: { type: 'metric', metric_index: 0, direction: 'desc' },
          columns: 3,
        },
      });

      validator.metric.fromApi(config);
    });
  });

  describe('ES|QL Control Variable', () => {
    const builder = new LensConfigBuilder(undefined, true);
    const esqlControlMetric = {
      type: 'metric',
      title: 'Identifier Control variable',
      data_source: {
        type: 'esql',
        query: 'FROM logs | STATS count = COUNT(*) BY ??field',
      },
      metrics: [{ type: 'primary', column: 'count' }],
      breakdown_by: { column: '??field', columns: 3 },
      sampling: 1,
      ignore_global_filters: true,
    } satisfies MetricConfig;

    const getColumnByFieldName = (
      attributes: ReturnType<LensConfigBuilder['fromAPIFormat']>,
      fieldName: string
    ) =>
      Object.values(attributes.state.datasourceStates.textBased?.layers ?? {})
        .flatMap((layer) => layer.columns)
        .find((column) => column.fieldName === fieldName);

    it('(SO -> API -> SO) preserves `variable`', () => {
      const original = builder.fromAPIFormat(esqlControlMetric);
      expect(getColumnByFieldName(original, '??field')?.variable).toBe('field');

      const api = builder.toAPIFormat(original) as MetricConfig;
      const so = builder.fromAPIFormat(api);
      expect(getColumnByFieldName(so, '??field')?.variable).toBe('field');
    });

    it('(SO -> API -> SO) does not stamp `variable` for a Value (`?`) control', () => {
      const original = builder.fromAPIFormat({
        ...esqlControlMetric,
        title: 'Value Control variable',
        data_source: {
          ...esqlControlMetric.data_source,
          query: 'FROM logs | STATS count = COUNT(*) BY ??field, ?os',
        },
        breakdown_by: { ...esqlControlMetric.breakdown_by, column: '?os' },
      } satisfies MetricConfig);
      expect(getColumnByFieldName(original, '?os')?.variable).toBeUndefined();

      const api = builder.toAPIFormat(original) as MetricConfig;
      const so = builder.fromAPIFormat(api);

      expect(getColumnByFieldName(so, '?os')?.variable).toBeUndefined();
    });
  });
});
