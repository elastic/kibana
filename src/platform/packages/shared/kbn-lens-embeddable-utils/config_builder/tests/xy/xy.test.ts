/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { XYDataLayerConfig, XYVisualizationState } from '@kbn/lens-common';
import {
  xyConfigSchema,
  type DataLayerType,
  type XYConfig,
  type XYConfigNoESQL,
} from '../../schema/charts/xy';
import { AUTO_COLOR, DEFAULT_CATEGORICAL_COLOR_MAPPING } from '../../schema/color';
import { LensConfigBuilder } from '../../config_builder';
import type { LensAttributes } from '../../types';
import { validator } from '../utils/validator';
import {
  apiXYWithNoTitleAndCustomOutsideLegend,
  apiXYWithNoYTitleAndInsideLegend,
  apiXYWithTopListWithTruncationLegend,
  barWithTwoLayersAttributes,
  breakdownXY,
  fullBasicXY,
  minimalAttributesXY,
  mixedChartAttributes,
  multipleMetricsXY,
  xyWithFormulaRefColumnsAndRankByTermsBucketOperationAttributes,
} from './basicXY.mock';
import { dualReferenceLineXY, referenceLineXY } from './referenceLines.mock';
import {
  annotationXY,
  annotationXYWithEsqlAnnotations,
  annotationXYWithMixedAnnotations,
  byRefAnnotationXY,
  runtimeByRefAnnotationXY,
} from './annotations.mock';
import {
  esqlChart,
  esqlChartWithByRefAnnotationLayer,
  esqlChartWithBreakdownColorMapping,
  esqlChartWithManualAnnotationLayer,
  esqlChartWithReferenceLineLayer,
  esqlXYWithCollapseByBreakdown,
} from './esqlXY.mock';
import {
  AS_CODE_DATA_VIEW_REFERENCE_TYPE,
  AS_CODE_DATA_VIEW_SPEC_TYPE,
} from '@kbn/as-code-data-views-schema';
import { DEFAULT_LINE_CATEGORICAL_COLOR_MAPPING } from '../../transforms/charts/xy/defaults';

function setSeriesType(attributes: LensAttributes, seriesType: 'bar' | 'line' | 'area') {
  return {
    ...attributes,
    state: {
      ...attributes.state,
      visualization: {
        ...(attributes.state.visualization as XYVisualizationState),
        layers: (attributes.state.visualization as XYVisualizationState).layers.map((layer) => {
          if (!layer.layerType || layer.layerType === 'data') {
            return {
              ...layer,
              seriesType,
            };
          }
          return layer;
        }),
      },
    },
  };
}

type AnnotationApiLayer = Extract<XYConfigNoESQL['layers'][number], { type: 'annotations' }>;

// Builds an XY API config whose annotation layer points at the given
// data_source. Reuses annotationXY so every defaulted field is present and only
// the annotation layer's data_source is swapped.
function withAnnotationDataSource(
  builder: LensConfigBuilder,
  dataSource: AnnotationApiLayer['data_source']
): XYConfigNoESQL {
  const api = builder.toAPIFormat(annotationXY) as XYConfigNoESQL;
  return {
    ...api,
    layers: api.layers.map((layer) =>
      layer.type === 'annotations' ? { ...layer, data_source: dataSource } : layer
    ),
  };
}

describe('XY', () => {
  describe('state transform validation', () => {
    describe('Data only', () => {
      for (const type of ['bar', 'line', 'area'] as const) {
        it(`should convert a minimal ${type} chart with one data layer`, () => {
          validator.xy.fromState(setSeriesType(minimalAttributesXY, type));
        });
      }

      it(`should convert a full xy chart with one data layer`, () => {
        validator.xy.fromState(fullBasicXY);
      });

      it(`should convert a xy chart with multiple metrics`, () => {
        validator.xy.fromState(multipleMetricsXY);
      });

      it(`should convert a xy chart with multiple metrics and a breakdown`, () => {
        validator.xy.fromState(breakdownXY);
      });

      it('should convert a bar chart with 2 layers', () => {
        validator.xy.fromState(barWithTwoLayersAttributes);
      });

      // Regression test for https://github.com/elastic/kibana/issues/268820
      // Column/accessor ids must be unique across the whole document, not just
      // within a layer. Two layers of the same series type used to produce
      // colliding column ids (e.g. both `line_x`/`line_y_0`) on the
      // `fromAPIFormat` round trip, which corrupts multi-layer state and prevents
      // the suggestion engine from recognizing the layer/column shape (e.g. the
      // treemap suggestion no longer appears when transitioning a multi-layer
      // stacked bar chart).
      it('produces unique, layer-aligned column ids for a multi-layer chart after an API round trip', () => {
        const builder = new LensConfigBuilder(undefined, true);
        const api = builder.toAPIFormat(barWithTwoLayersAttributes);
        const lensState = builder.fromAPIFormat(api);

        const layers = lensState.state.datasourceStates.formBased?.layers ?? {};

        // Column ids must be globally unique across all layers.
        const allColumnIds = Object.values(layers).flatMap((layer) => Object.keys(layer.columns));
        expect(new Set(allColumnIds).size).toBe(allColumnIds.length);

        // Every visualization data-layer accessor must resolve to a column in its
        // own datasource layer.
        const visualizationLayers = (lensState.state.visualization as XYVisualizationState).layers;
        for (const vizLayer of visualizationLayers as Array<{
          layerId: string;
          layerType?: string;
          accessors?: string[];
          xAccessor?: string;
          splitAccessors?: string[];
        }>) {
          if (vizLayer.layerType && vizLayer.layerType !== 'data') {
            continue;
          }
          const layerColumns = layers[vizLayer.layerId]?.columns ?? {};
          for (const accessor of vizLayer.accessors ?? []) {
            expect(layerColumns).toHaveProperty(accessor);
          }
          if (vizLayer.xAccessor) {
            expect(layerColumns).toHaveProperty(vizLayer.xAccessor);
          }
          for (const splitAccessor of vizLayer.splitAccessors ?? []) {
            expect(layerColumns).toHaveProperty(splitAccessor);
          }
        }
      });

      it('should convert a mixed chart with 3 layers', () => {
        validator.xy.fromState(mixedChartAttributes);
      });

      it('should convert a chart with formula ref columns and rank_by in the terms bucket operation', () => {
        validator.xy.fromState(xyWithFormulaRefColumnsAndRankByTermsBucketOperationAttributes);
      });

      it('should convert an esql xy with collapse by breakdown', () => {
        validator.xy.fromState(esqlXYWithCollapseByBreakdown);
      });
    });

    describe('Reference lines', () => {
      for (const type of ['bar', 'line', 'area'] as const) {
        it(`should work for a reference line with a ${type} chart`, () => {
          validator.xy.fromState(setSeriesType(referenceLineXY, type));
        });
      }

      it('should work for both horizontal and vertical reference lines', () => {
        validator.xy.fromState(dualReferenceLineXY);
      });
    });

    describe('Annotations', () => {
      for (const type of ['bar', 'line', 'area'] as const) {
        it(`should work for an annotation with a ${type} chart`, () => {
          validator.xy.fromState(setSeriesType(annotationXY, type));
        });
      }

      for (const type of ['bar', 'line', 'area'] as const) {
        it(`should work for a by-reference annotation with a ${type} chart`, () => {
          validator.xy.fromState(setSeriesType(byRefAnnotationXY, type));
        });
      }

      // Regression test for https://github.com/elastic/kibana/issues/268821
      // A by-value annotation layer must round-trip its data view reference under
      // the `xy-visualization-layer-` name, matching the layer id in the rebuilt
      // visualization state. If the reference is emitted with the generic
      // `indexpattern-datasource-layer-` prefix, the runtime cannot resolve the
      // annotation layer's data view and the panel fails to render.
      it('preserves resolvable data view references for a by-value annotation layer after an API round trip', () => {
        const builder = new LensConfigBuilder(undefined, true);
        const api = builder.toAPIFormat(annotationXY);
        const lensState = builder.fromAPIFormat(api);

        const referenceNames = new Set(lensState.references.map((ref) => ref.name));

        const visualizationLayers = (
          lensState.state.visualization as { layers: Array<Record<string, unknown>> }
        ).layers;
        for (const layer of visualizationLayers) {
          if (layer.layerType === 'annotations' && layer.persistanceType !== 'byReference') {
            expect(referenceNames.has(`xy-visualization-layer-${layer.layerId}`)).toBe(true);
          }
        }

        const formBasedLayerIds = Object.keys(
          lensState.state.datasourceStates.formBased?.layers ?? {}
        );
        for (const layerId of formBasedLayerIds) {
          expect(referenceNames.has(`indexpattern-datasource-layer-${layerId}`)).toBe(true);
        }
      });

      // Regression test for https://github.com/elastic/kibana/issues/268821
      // A by-value annotation layer made of manual (point/range) annotations does
      // not query an index, so the data view is not useful for it. Even when the
      // state still carries a `xy-visualization-layer-<layerId>` reference (e.g.
      // sample data / older saved objects), `toAPIFormat` should NOT emit a
      // `data_source` for a manual-only layer, and the round trip back to state
      // produces a persisted by-value layer (no `indexPatternId`) that relies on
      // the Lens XY runtime fallback.
      it('omits data_source for a manual-only annotation layer and persists it for the runtime fallback', () => {
        const manualAnnotationXY: LensAttributes = {
          ...annotationXY,
          state: {
            ...annotationXY.state,
            visualization: {
              ...(annotationXY.state.visualization as XYVisualizationState),
              layers: (annotationXY.state.visualization as XYVisualizationState).layers.map(
                (layer) =>
                  layer.layerType === 'annotations'
                    ? {
                        ...layer,
                        annotations: [
                          {
                            type: 'manual',
                            id: 'manual_event_0',
                            label: 'Event',
                            key: {
                              type: 'point_in_time',
                              timestamp: '2016-02-09T10:30:00.000Z',
                            },
                          },
                        ],
                      }
                    : layer
              ),
            },
          },
        } as LensAttributes;

        const builder = new LensConfigBuilder(undefined, true);

        expect(() => builder.toAPIFormat(manualAnnotationXY)).not.toThrow();

        const api = builder.toAPIFormat(manualAnnotationXY) as XYConfigNoESQL;
        const annotationLayer = api.layers.find((layer) => layer.type === 'annotations');

        // Manual-only annotation layer: no data view is emitted on the API layer,
        // even though the source state still has the `xy-visualization-layer-` ref.
        expect(annotationLayer).toBeDefined();
        expect(
          annotationLayer && 'data_source' in annotationLayer
            ? annotationLayer.data_source
            : undefined
        ).toBeUndefined();

        // Round trip back to state must produce a persisted by-value annotation
        // layer (no `indexPatternId`, no own reference). The Lens XY runtime then
        // injects the data view via the first-index-pattern fallback.
        const lensState = builder.fromAPIFormat(api);
        const referenceNames = new Set(lensState.references.map((ref) => ref.name));

        const visualizationLayers = (
          lensState.state.visualization as { layers: Array<Record<string, unknown>> }
        ).layers;
        const rebuiltAnnotationLayer = visualizationLayers.find(
          (layer) => layer.layerType === 'annotations'
        );

        expect(rebuiltAnnotationLayer).toBeDefined();
        expect(rebuiltAnnotationLayer).not.toHaveProperty('indexPatternId');
        expect(rebuiltAnnotationLayer?.persistanceType).toBe('byValue');
        expect(
          referenceNames.has(`xy-visualization-layer-${rebuiltAnnotationLayer?.layerId}`)
        ).toBe(false);
      });

      // A query annotation genuinely queries an index, so `toAPIFormat` must emit
      // its `data_source` (and `fromAPIFormat` must round-trip the reference).
      it('emits data_source for a query annotation layer', () => {
        const builder = new LensConfigBuilder(undefined, true);
        const api = builder.toAPIFormat(annotationXY) as XYConfigNoESQL;
        const annotationLayer = api.layers.find((layer) => layer.type === 'annotations');

        expect(
          annotationLayer && 'data_source' in annotationLayer
            ? annotationLayer.data_source
            : undefined
        ).toEqual(
          expect.objectContaining({
            type: AS_CODE_DATA_VIEW_REFERENCE_TYPE,
            ref_id: 'metrics-*',
          })
        );
      });

      // The inbound direction must reject a query annotation layer that arrives
      // without a data_source, since a query event cannot be represented without
      // an index to query.
      it('throws when a query annotation layer is missing its data_source', () => {
        const builder = new LensConfigBuilder(undefined, true);
        // annotationXY is a DSL chart, so narrow to the concrete (non-ES|QL)
        // config to keep the spread within a single union member.
        const api = builder.toAPIFormat(annotationXY) as XYConfigNoESQL;

        // Strip data_source from the annotation layer to simulate a query
        // annotation arriving without an index to query. data_source is optional
        // in the schema, so the resulting config is still a valid XYConfig.
        const apiWithoutAnnotationDataSource: XYConfigNoESQL = {
          ...api,
          layers: api.layers.map((layer) => {
            if (layer.type !== 'annotations') {
              return layer;
            }
            const { data_source: _, ...rest } = layer;
            return rest;
          }),
        };

        expect(() => builder.fromAPIFormat(apiWithoutAnnotationDataSource)).toThrow(
          'A data source is required for annotation layers with query events'
        );
      });

      // Regression test for https://github.com/elastic/kibana/issues/280977
      //
      // A query annotation layer that uses an inline (ad hoc) data view must
      // round-trip through state and back:
      //   - API -> state: the `xy-visualization-layer-<layerId>` reference lives in
      //     `state.internalReferences` (not the top-level `references`) and points
      //     at an ad hoc data view in `adHocDataViews`, matching Lens's own
      //     persistence so the runtime resolves the correct data view.
      //   - state -> API: the reference must be resolved from `internalReferences`
      //     and the inline `data_view_spec` re-emitted, instead of throwing
      //     "cannot find data view ID for annotation layer".
      it('round-trips an inline (ad hoc) data view for a query annotation layer', () => {
        const builder = new LensConfigBuilder(undefined, true);
        const apiConfig = withAnnotationDataSource(builder, {
          type: AS_CODE_DATA_VIEW_SPEC_TYPE,
          index_pattern: 'annotations-*',
          time_field: '@timestamp',
        });

        const lensState = builder.fromAPIFormat(apiConfig);

        const visualizationLayers = (
          lensState.state.visualization as { layers: Array<Record<string, unknown>> }
        ).layers;
        const annotationLayer = visualizationLayers.find(
          (layer) => layer.layerType === 'annotations'
        );
        expect(annotationLayer).toBeDefined();

        // Ad hoc data view references are stored in internalReferences, pointing at
        // an entry in adHocDataViews.
        const internalReferences = lensState.state.internalReferences ?? [];
        const annotationReference = internalReferences.find(
          (ref) => ref.name === `xy-visualization-layer-${annotationLayer?.layerId}`
        );
        expect(annotationReference).toBeDefined();
        expect(annotationReference?.type).toBe('index-pattern');

        const adHocDataViews = lensState.state.adHocDataViews ?? {};
        expect(annotationReference?.id).toBeDefined();
        expect(Object.keys(adHocDataViews)).toContain(annotationReference?.id);

        // Reading the state back to API must resolve the internalReferences entry
        // and re-emit the inline data view spec.
        const roundTripped = builder.toAPIFormat(lensState) as XYConfigNoESQL;
        const roundTrippedAnnotationLayer = roundTripped.layers.find(
          (layer) => layer.type === 'annotations'
        );
        expect(roundTrippedAnnotationLayer?.data_source).toEqual(
          expect.objectContaining({
            type: AS_CODE_DATA_VIEW_SPEC_TYPE,
            index_pattern: 'annotations-*',
            time_field: '@timestamp',
          })
        );
      });

      // Guards the by-reference (persisted data view) branch through the full
      // builder: a query annotation layer pointing at a persisted data view must
      // round-trip API -> state -> API as a `data_view_reference`, preserving the
      // referenced id rather than collapsing into an inline spec.
      it('round-trips a persisted data view reference for a query annotation layer', () => {
        const builder = new LensConfigBuilder(undefined, true);
        const apiConfig = withAnnotationDataSource(builder, {
          type: AS_CODE_DATA_VIEW_REFERENCE_TYPE,
          ref_id: 'metrics-*',
        });

        const lensState = builder.fromAPIFormat(apiConfig);
        const roundTripped = builder.toAPIFormat(lensState) as XYConfigNoESQL;
        const annotationLayer = roundTripped.layers.find((layer) => layer.type === 'annotations');

        expect(annotationLayer?.data_source).toEqual(
          expect.objectContaining({
            type: AS_CODE_DATA_VIEW_REFERENCE_TYPE,
            ref_id: 'metrics-*',
          })
        );
      });

      for (const type of ['bar', 'line', 'area'] as const) {
        it(`should validate a runtime by-reference annotation with a ${type} chart`, () => {
          validator.xy.fromState(setSeriesType(runtimeByRefAnnotationXY, type));
        });
      }

      it('emits annotation_group with group_id for a runtime by-reference annotation layer', () => {
        const builder = new LensConfigBuilder(undefined, true);
        const api = builder.toAPIFormat(runtimeByRefAnnotationXY) as XYConfig;
        const annotationLayer = api.layers.find((l) => l.type === 'annotation_group');

        expect(annotationLayer).toBeDefined();
        expect(annotationLayer).toEqual({
          type: 'annotation_group',
          group_id: 'my-runtime-annotation-group-id',
        });
      });

      it('does not emit inline annotations or data_source for a runtime by-reference annotation layer', () => {
        const builder = new LensConfigBuilder(undefined, true);
        const api = builder.toAPIFormat(runtimeByRefAnnotationXY) as XYConfig;
        const annotationLayer = api.layers.find((l) => l.type === 'annotation_group');

        expect(annotationLayer).toBeDefined();
        expect(annotationLayer).not.toHaveProperty('annotations');
        expect(annotationLayer).not.toHaveProperty('data_source');
        expect(annotationLayer).not.toHaveProperty('events');
      });

      it('round-trips a runtime by-reference annotation as a persisted by-reference layer', () => {
        const builder = new LensConfigBuilder(undefined, true);
        const api = builder.toAPIFormat(runtimeByRefAnnotationXY);
        const lensState = builder.fromAPIFormat(api);

        const visualizationLayers = (
          lensState.state.visualization as { layers: Array<Record<string, unknown>> }
        ).layers;
        const annotationLayer = visualizationLayers.find(
          (layer) => layer.layerType === 'annotations'
        );

        expect(annotationLayer).toBeDefined();
        expect(annotationLayer?.persistanceType).toBe('byReference');
        expect(annotationLayer).toHaveProperty('annotationGroupRef');
        expect(annotationLayer).not.toHaveProperty('indexPatternId');
        expect(annotationLayer).not.toHaveProperty('annotations');

        const matchingRef = lensState.references.find(
          (ref) => ref.name === annotationLayer?.annotationGroupRef
        );
        expect(matchingRef).toBeDefined();
        expect(matchingRef?.id).toBe('my-runtime-annotation-group-id');
        expect(matchingRef?.type).toBe('event-annotation-group');
      });
    });

    describe('ES|QL panels', () => {
      for (const type of ['bar', 'line', 'area'] as const) {
        it(`should work for an annotation with a ${type} chart`, () => {
          validator.xy.fromState(setSeriesType(esqlChart, type));
        });
      }

      for (const type of ['bar', 'line', 'area'] as const) {
        it(`should work for an ES|QL ${type} chart with breakdown and color mapping`, () => {
          validator.xy.fromState(setSeriesType(esqlChartWithBreakdownColorMapping, type));
        });
      }

      it('should convert an ES|QL chart with a manual by-value annotation layer', () => {
        validator.xy.fromState(esqlChartWithManualAnnotationLayer);
      });

      describe('ES|QL annotations on data view charts', () => {
        it('should convert a data view chart with ES|QL annotations', () => {
          validator.xy.fromState(annotationXYWithEsqlAnnotations);
        });

        it('should convert a data view chart mixing query and ES|QL annotations in one layer', () => {
          validator.xy.fromState(annotationXYWithMixedAnnotations);
        });

        it('should emit no data source for an annotation layer with only ES|QL annotations', () => {
          const api = new LensConfigBuilder(undefined, true).toAPIFormat(
            annotationXYWithEsqlAnnotations
          );
          const annotationLayer =
            'layers' in api ? api.layers.find(({ type }) => type === 'annotations') : undefined;
          expect(annotationLayer).toBeDefined();
          expect(annotationLayer).not.toHaveProperty('data_source');
        });

        it('should keep the data source for a layer mixing query and ES|QL annotations', () => {
          const api = new LensConfigBuilder(undefined, true).toAPIFormat(
            annotationXYWithMixedAnnotations
          );
          const annotationLayer =
            'layers' in api ? api.layers.find(({ type }) => type === 'annotations') : undefined;
          expect(annotationLayer).toHaveProperty('data_source');
          expect(
            annotationLayer && 'events' in annotationLayer
              ? annotationLayer.events.map(({ type }) => type)
              : []
          ).toEqual(['query', 'esql', 'esql']);
        });
      });

      describe('rejects Lens state with annotations an ES|QL chart cannot hold', () => {
        const replaceAnnotations = (
          attributes: LensAttributes,
          annotations: unknown[]
        ): LensAttributes => {
          const visualization = attributes.state.visualization as XYVisualizationState;
          return {
            ...attributes,
            state: {
              ...attributes.state,
              visualization: {
                ...visualization,
                layers: visualization.layers.map((layer) =>
                  layer.layerType === 'annotations' ? { ...layer, annotations } : layer
                ),
              },
            },
          } as LensAttributes;
        };
        it('throws for query annotations in an ES|QL chart', () => {
          const builder = new LensConfigBuilder(undefined, true);
          const [queryAnnotation] = (
            annotationXY.state.visualization as XYVisualizationState
          ).layers.flatMap((layer) => ('annotations' in layer ? layer.annotations : []));
          const esqlChartWithQueryAnnotation = replaceAnnotations(
            esqlChartWithManualAnnotationLayer,
            [queryAnnotation]
          );
          // Query annotations need their data view reference to reach the mode check
          const annotationDataViewReferences = annotationXY.references.filter(({ name }) =>
            name.startsWith('xy-visualization-layer-')
          );
          expect(() =>
            builder.toAPIFormat({
              ...esqlChartWithQueryAnnotation,
              references: [
                ...esqlChartWithQueryAnnotation.references,
                ...annotationDataViewReferences,
              ],
            })
          ).toThrow('Query-based annotations are not supported in ES|QL charts');
        });
      });

      it('should convert an ES|QL chart with a library annotation group layer', () => {
        validator.xy.fromState(esqlChartWithByRefAnnotationLayer);
      });

      it('should convert an ES|QL chart with a form-based reference line layer', () => {
        validator.xy.fromState(esqlChartWithReferenceLineLayer);
      });

      describe('ES|QL configs with annotation and reference line layers (API-first)', () => {
        const esqlDataLayer = {
          data_source: {
            type: 'esql' as const,
            query:
              'FROM kibana_sample_data_logs | STATS count = COUNT(*) BY buckets = BUCKET(3 hours, @timestamp)',
          },
          type: 'bar' as const,
          ignore_global_filters: false,
          sampling: 1,
          x: { column: 'buckets' },
          y: [{ column: 'count' }],
        };

        it('should accept a manual annotation layer alongside an ES|QL data layer', () => {
          validator.xy.fromApi({
            type: 'xy',
            title: 'ES|QL chart with manual annotation',
            layers: [
              esqlDataLayer,
              {
                type: 'annotations',
                ignore_global_filters: true,
                events: [
                  {
                    type: 'point',
                    label: 'Alert fired',
                    timestamp: '2026-07-15T14:00:00.000Z',
                  },
                ],
              },
            ],
          });
        });

        it('should accept a static value reference line layer alongside an ES|QL data layer', () => {
          validator.xy.fromApi({
            type: 'xy',
            title: 'ES|QL chart with static reference line',
            layers: [
              esqlDataLayer,
              {
                type: 'reference_lines',
                data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'logs-*' },
                ignore_global_filters: false,
                sampling: 1,
                thresholds: [
                  {
                    operation: 'static_value',
                    value: 200,
                    color: { type: 'static', color: '#e5281e' },
                  },
                ],
              },
            ],
          });
        });

        it('should reject query-based annotations on ES|QL charts', () => {
          const result = xyConfigSchema.safeParse({
            type: 'xy',
            title: 'ES|QL chart with query annotation',
            layers: [
              esqlDataLayer,
              {
                type: 'annotations',
                ignore_global_filters: false,
                data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'logs-*' },
                events: [
                  {
                    type: 'query',
                    query: { language: 'kuery', query: 'error: true' },
                    time_field: '@timestamp',
                  },
                ],
              },
            ],
          });
          expect(result.success).toBe(false);
        });

        const esqlAnnotationLayer = {
          type: 'annotations' as const,
          ignore_global_filters: true,
          events: [
            {
              type: 'point' as const,
              label: 'Alert fired',
              timestamp: '2026-07-15T14:00:00.000Z',
            },
            {
              type: 'esql' as const,
              data_source: {
                type: 'esql' as const,
                query: 'FROM deployments | KEEP @timestamp, version, service',
              },
              time_column: '@timestamp',
              time_field: '@timestamp',
              label: 'Deployments',
              text: { visible: true, column: 'version' },
              extra_columns: ['service'],
              icon: 'flag' as const,
              line: { stroke_width: 2, stroke_dash: 'dashed' as const },
              color: { type: 'static' as const, color: '#e5281e' },
            },
            {
              type: 'esql' as const,
              data_source: {
                type: 'esql' as const,
                query: 'FROM maintenance | KEEP start, end, reason',
              },
              time_column: 'start',
              end_time_column: 'end',
              label: 'Maintenance',
              text: { column: 'reason' },
              fill: 'outside' as const,
              visible: false,
            },
          ],
        };

        it('should round-trip ES|QL point and range annotations next to manual annotations', () => {
          validator.xy.fromApi({
            type: 'xy',
            title: 'ES|QL chart with ES|QL annotations',
            layers: [esqlDataLayer, esqlAnnotationLayer],
          });
        });

        it.each([true, false])(
          'should round-trip ignore_global_filters=%s on an ES|QL annotation layer',
          (ignoreGlobalFilters) => {
            const config = {
              type: 'xy' as const,
              title: 'ES|QL chart with ES|QL annotations',
              layers: [
                esqlDataLayer,
                { ...esqlAnnotationLayer, ignore_global_filters: ignoreGlobalFilters },
              ],
            };
            validator.xy.fromApi(config);

            const state = new LensConfigBuilder(undefined, true).fromAPIFormat(config);
            const annotationLayer = (state.state.visualization as XYVisualizationState).layers.find(
              ({ layerType }) => layerType === 'annotations'
            );
            expect(annotationLayer).toEqual(expect.objectContaining({ ignoreGlobalFilters }));
          }
        );

        it('should round-trip ES|QL annotation state through the API', () => {
          const builder = new LensConfigBuilder(undefined, true);
          const state = builder.fromAPIFormat({
            type: 'xy',
            title: 'ES|QL chart with ES|QL annotations',
            layers: [esqlDataLayer, esqlAnnotationLayer],
          });
          validator.xy.fromState(state);

          const annotationLayer = (state.state.visualization as XYVisualizationState).layers.find(
            ({ layerType }) => layerType === 'annotations'
          );
          expect(
            annotationLayer && 'annotations' in annotationLayer && annotationLayer.annotations
          ).toEqual([
            expect.objectContaining({ type: 'manual' }),
            expect.objectContaining({
              type: 'esql',
              query: { esql: 'FROM deployments | KEEP @timestamp, version, service' },
              key: { type: 'point_in_time' },
              timeColumn: '@timestamp',
              timeField: '@timestamp',
              textColumn: 'version',
              textVisibility: true,
              extraColumns: ['service'],
              icon: 'flag',
              lineWidth: 2,
              lineStyle: 'dashed',
              color: '#e5281e',
            }),
            expect.objectContaining({
              type: 'esql',
              key: { type: 'range' },
              timeColumn: 'start',
              endTimeColumn: 'end',
              textColumn: 'reason',
              outside: true,
              isHidden: true,
            }),
          ]);
        });

        it('should reject point-only styling on ES|QL range annotations', () => {
          const [, , range] = esqlAnnotationLayer.events;
          const result = xyConfigSchema.safeParse({
            type: 'xy',
            title: 'ES|QL range with an icon',
            layers: [
              esqlDataLayer,
              { ...esqlAnnotationLayer, events: [{ ...range, icon: 'flag' }] },
            ],
          });
          expect(result.success).toBe(false);
        });

        describe('ES|QL annotations on DSL charts', () => {
          const dslDataLayer = {
            type: 'bar' as const,
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'logs-*' },
            ignore_global_filters: false,
            sampling: 1,
            x: {
              operation: 'date_histogram' as const,
              field: '@timestamp',
              include_empty_rows: false,
              suggested_interval: 'auto',
              use_original_time_range: true,
              drop_partial_intervals: false,
            },
            y: [{ operation: 'count' as const, empty_as_null: false }],
          };

          it('should accept ES|QL annotations on DSL charts', () => {
            const [manualEvent, esqlEvent] = esqlAnnotationLayer.events;
            const parse = (events: Array<typeof manualEvent | typeof esqlEvent>) =>
              xyConfigSchema.safeParse({
                type: 'xy',
                title: 'DSL chart with annotations',
                layers: [dslDataLayer, { ...esqlAnnotationLayer, events }],
              }).success;

            expect(parse([manualEvent])).toBe(true);
            expect(parse([esqlEvent])).toBe(true);
          });

          it('should round-trip ES|QL annotations on a DSL chart', () => {
            validator.xy.fromApi({
              type: 'xy',
              title: 'DSL chart with ES|QL annotations',
              layers: [dslDataLayer, esqlAnnotationLayer],
            });
          });

          it('should round-trip a DSL annotation layer mixing query and ES|QL annotations', () => {
            const [, esqlEvent] = esqlAnnotationLayer.events;
            validator.xy.fromApi({
              type: 'xy',
              title: 'DSL chart with mixed annotations',
              layers: [
                dslDataLayer,
                {
                  type: 'annotations',
                  data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'logs-*' },
                  ignore_global_filters: true,
                  events: [
                    {
                      type: 'query',
                      label: 'Errors',
                      query: { language: 'kql', expression: 'log.level : "error"' },
                      time_field: '@timestamp',
                    },
                    esqlEvent,
                  ],
                },
              ],
            });
          });
        });

        it('should round-trip a library annotation group on an ES|QL chart', () => {
          validator.xy.fromApi({
            type: 'xy',
            title: 'ES|QL chart with by-ref annotation group',
            layers: [esqlDataLayer, { type: 'annotation_group', group_id: 'my-group' }],
          });
        });

        it('should reject non-static reference line thresholds on ES|QL charts', () => {
          const result = xyConfigSchema.safeParse({
            type: 'xy',
            title: 'ES|QL chart with dynamic reference line',
            layers: [
              esqlDataLayer,
              {
                type: 'reference_lines',
                data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'logs-*' },
                ignore_global_filters: false,
                sampling: 1,
                thresholds: [{ operation: 'average', field: 'bytes' }],
              },
            ],
          });
          expect(result.success).toBe(false);
        });

        it('should round-trip ES|QL column-based reference line layers', () => {
          validator.xy.fromApi({
            type: 'xy',
            title: 'ES|QL chart with ES|QL reference line',
            layers: [
              esqlDataLayer,
              {
                type: 'reference_lines',
                data_source: { type: 'esql', query: 'FROM logs | STATS threshold = AVG(bytes)' },
                ignore_global_filters: false,
                sampling: 1,
                thresholds: [{ column: 'threshold' }],
              },
            ],
          });
        });

        it('should round-trip static and ES|QL reference lines in separate layers', () => {
          validator.xy.fromApi({
            type: 'xy',
            title: 'Mixed reference lines',
            layers: [
              esqlDataLayer,
              {
                type: 'reference_lines',
                data_source: { type: 'esql', query: 'FROM logs | STATS threshold = AVG(bytes)' },
                ignore_global_filters: false,
                sampling: 1,
                thresholds: [{ column: 'threshold' }],
              },
              {
                type: 'reference_lines',
                data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'logs-*' },
                ignore_global_filters: false,
                sampling: 1,
                thresholds: [
                  {
                    operation: 'static_value',
                    value: 42,
                    format: { type: 'bytes', decimals: 1 },
                  },
                ],
              },
            ],
          });
        });
      });

      describe('reference line source boundaries', () => {
        const esqlDataLayer = {
          type: 'bar',
          data_source: {
            type: 'esql',
            query: 'FROM logs | STATS count = COUNT(*) BY buckets = BUCKET(3 hours, @timestamp)',
          },
          ignore_global_filters: false,
          sampling: 1,
          x: { column: 'buckets' },
          y: [{ column: 'count' }],
        };

        it.each([
          { thresholds: [{ operation: 'static_value', value: 42 }] },
          { thresholds: [{ column: 'threshold' }, { operation: 'static_value', value: 42 }] },
        ])('rejects static thresholds in an ES|QL-backed layer: $thresholds', ({ thresholds }) => {
          const result = xyConfigSchema.safeParse({
            type: 'xy',
            title: 'Invalid ES|QL reference line source',
            layers: [
              esqlDataLayer,
              {
                type: 'reference_lines',
                data_source: { type: 'esql', query: 'FROM logs | STATS threshold = AVG(bytes)' },
                ignore_global_filters: false,
                sampling: 1,
                thresholds,
              },
            ],
          });
          expect(result.success).toBe(false);
        });

        it('rejects query columns in a static reference line layer', () => {
          const result = xyConfigSchema.safeParse({
            type: 'xy',
            title: 'Invalid static reference line source',
            layers: [
              esqlDataLayer,
              {
                type: 'reference_lines',
                data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'logs-*' },
                ignore_global_filters: false,
                sampling: 1,
                thresholds: [{ column: 'threshold' }],
              },
            ],
          });
          expect(result.success).toBe(false);
        });
      });

      describe('X-axis scale detection', () => {
        it('should detect temporal scale for ES|QL chart with date column', () => {
          const esqlChartWithDateColumn: LensAttributes = {
            title: 'ES|QL Chart with Date X-Axis',
            references: [],
            visualizationType: 'lnsXY',
            state: {
              datasourceStates: {
                textBased: {
                  layers: {
                    layer1: {
                      index: 'test-index',
                      query: {
                        esql: 'FROM logs | STATS count = COUNT(*) BY timestamp',
                      },
                      columns: [
                        {
                          columnId: 'timestamp',
                          fieldName: 'timestamp',
                          meta: {
                            type: 'date',
                            esType: 'date',
                          },
                        },
                        {
                          columnId: 'count',
                          fieldName: 'count',
                          meta: {
                            type: 'number',
                            esType: 'long',
                          },
                          inMetricDimension: true,
                        },
                      ],
                    },
                  },
                },
              },
              visualization: {
                legend: { isVisible: true, position: 'right' },
                preferredSeriesType: 'bar',
                layers: [
                  {
                    layerId: 'layer1',
                    seriesType: 'bar',
                    xAccessor: 'timestamp',
                    accessors: ['count'],
                    layerType: 'data',
                  },
                ],
              },
              filters: [],
            },
          };

          validator.xy.fromState(esqlChartWithDateColumn);
        });

        it('should detect linear scale for ES|QL chart with numeric column', () => {
          const esqlChartWithNumericColumn: LensAttributes = {
            title: 'ES|QL Chart with Numeric X-Axis',
            references: [],
            visualizationType: 'lnsXY',
            state: {
              datasourceStates: {
                textBased: {
                  layers: {
                    layer1: {
                      index: 'test-index',
                      query: {
                        esql: 'FROM logs | STATS count = COUNT(*) BY bytes',
                      },
                      columns: [
                        {
                          columnId: 'bytes',
                          fieldName: 'bytes',
                          meta: {
                            type: 'number',
                            esType: 'long',
                          },
                        },
                        {
                          columnId: 'count',
                          fieldName: 'count',
                          meta: {
                            type: 'number',
                            esType: 'long',
                          },
                          inMetricDimension: true,
                        },
                      ],
                    },
                  },
                },
              },
              visualization: {
                legend: { isVisible: true, position: 'right' },
                preferredSeriesType: 'line',
                layers: [
                  {
                    layerId: 'layer1',
                    seriesType: 'line',
                    xAccessor: 'bytes',
                    accessors: ['count'],
                    layerType: 'data',
                  },
                ],
              },
              filters: [],
            },
          };

          validator.xy.fromState(esqlChartWithNumericColumn);
        });

        it('should default to ordinal scale for form-based chart', () => {
          validator.xy.fromState(minimalAttributesXY);
        });
      });
    });
  });

  describe('api transform validation', () => {
    const universalTypes = [
      'bar',
      'line',
      'area',
      'bar_stacked',
      'area_stacked',
      'bar_horizontal',
      'bar_horizontal_stacked',
    ] as const;

    const typesWithBreakdown = [
      'bar_percentage',
      'area_percentage',
      'bar_horizontal_percentage',
    ] as const;
    const anyType = [...universalTypes, ...typesWithBreakdown];
    it.each(universalTypes)('should work for for a minimal %s', (type) => {
      validator.xy.fromApi({
        type: 'xy',
        title: `${type} Chart`,
        layers: [
          {
            ignore_global_filters: false,
            sampling: 1,
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
            type,
            y: [{ operation: 'count', empty_as_null: false }],
          },
        ],
      });
    });

    it.each(anyType)('should work for ES|QL mode for a minimal %s chart with breakdown', (type) => {
      validator.xy.fromApi({
        type: 'xy',
        title: `${type} Chart`,
        layers: [
          {
            data_source: {
              type: 'esql',
              query:
                'FROM kibana_simple_logs_data | STATS count = count() BY buckets = BUCKET(3 hours, order_date), product',
            },
            type,
            ignore_global_filters: false,
            sampling: 1,
            x: { column: 'order_date' },
            y: [{ column: 'count' }],
            breakdown_by: { column: 'product' },
          },
        ],
      });
    });

    it.each(anyType)(
      'should work for ES|QL mode for a %s chart with breakdown and collapse_by',
      (type) => {
        validator.xy.fromApi({
          type: 'xy',
          title: `${type} Chart with collapse`,
          layers: [
            {
              data_source: {
                type: 'esql',
                query: 'FROM kibana_sample_data_logs',
              },
              type,
              ignore_global_filters: false,
              sampling: 1,
              x: { column: '@timestamp' },
              y: [{ column: 'bytes' }],
              breakdown_by: { column: 'agent', collapse_by: 'max' },
            },
          ],
        });
      }
    );

    it.each(anyType)(
      'should work for ES|QL mode for %s chart with breakdown and categorical color mapping',
      (type) => {
        validator.xy.fromApi({
          type: 'xy',
          title: `${type} Chart with Color Mapping`,
          layers: [
            {
              data_source: {
                type: 'esql',
                query:
                  'FROM kibana_sample_data | STATS count = count() BY category, buckets = BUCKET(3 hours, order_date)',
              },
              type,
              ignore_global_filters: false,
              sampling: 1,
              x: { column: 'buckets' },
              y: [{ column: 'count' }],
              breakdown_by: {
                column: 'category',
                color: {
                  mode: 'categorical',
                  palette: 'default',
                  mapping: [
                    {
                      values: ['Clothing'],
                      color: { type: 'color_code', value: '#ff0000' },
                    },
                  ],
                },
              },
            },
          ],
        });
      }
    );
    it.each(anyType.map((type) => anyType.map((anotherType) => [type, anotherType])).flat(1))(
      'should handle multiple metric in multiple layers %s + %s with reference lines and annotations (DSL layers only)',
      (type1, type2) => {
        validator.xy.fromApi({
          type: 'xy',
          title: `Mixed Chart`,
          layers: [
            {
              data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'companyBIndex' },
              type: type1,
              ignore_global_filters: false,
              sampling: 1,
              x: {
                operation: 'date_histogram',
                field: 'order_date',
                include_empty_rows: false,
                suggested_interval: 'auto',
                use_original_time_range: true,
                drop_partial_intervals: false,
              },
              y: [
                { operation: 'count', empty_as_null: false },
                { operation: 'average', field: 'price' },
              ],
              breakdown_by: {
                operation: 'terms',
                fields: ['product', 'category'],
                limit: 5,
                rank_by: {
                  direction: 'desc',
                  metric_index: 0,
                  type: 'metric',
                },
              },
            },
            {
              data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'companyBIndex' },
              type: type2,
              ignore_global_filters: false,
              sampling: 1,
              x: {
                operation: 'date_histogram',
                field: 'order_date',
                include_empty_rows: false,
                suggested_interval: 'auto',
                use_original_time_range: true,
                drop_partial_intervals: false,
              },
              y: [
                { operation: 'count', empty_as_null: false },
                { operation: 'average', field: 'price' },
              ],
              breakdown_by: {
                operation: 'terms',
                fields: ['product', 'category'],
                limit: 5,
                rank_by: {
                  direction: 'desc',
                  metric_index: 0,
                  type: 'metric',
                },
              },
            },
            {
              data_source: {
                type: AS_CODE_DATA_VIEW_SPEC_TYPE,
                index_pattern: 'companyIndex',
                time_field: '@timestamp',
              },
              type: 'reference_lines',
              ignore_global_filters: false,
              sampling: 1,
              thresholds: [
                {
                  operation: 'median',
                  field: 'price',
                  label: 'Median Price',
                  color: { type: 'static', color: 'red' },
                  text: { visible: true },
                },
                {
                  operation: 'average',
                  field: 'price',
                  label: 'Average Price',
                  color: { type: 'static', color: 'blue' },
                  text: { visible: false },
                },
              ],
            },
            {
              type: 'annotations',
              ignore_global_filters: false,
              data_source: {
                type: AS_CODE_DATA_VIEW_REFERENCE_TYPE,
                ref_id: 'metrics-*',
              },
              events: [
                {
                  type: 'point',
                  label: 'New Year',
                  timestamp: '2023-01-01T00:00:00Z',
                  text: { visible: true },
                  color: {
                    type: 'static',
                    color: '#ff0000',
                  },
                },
                {
                  type: 'point',
                  label: 'Christmas',
                  timestamp: '2023-12-25T00:00:00Z',
                  text: { visible: true },
                  color: {
                    type: 'static',
                    color: '#ff0000',
                  },
                },
                {
                  type: 'range',
                  label: 'Promotion',
                  interval: {
                    from: '2023-12-20T00:00:00Z',
                    to: '2023-12-27T23:59:59Z',
                  },
                  fill: 'outside',
                  color: {
                    type: 'static',
                    color: '#00ff00',
                  },
                },
                {
                  type: 'query',
                  label: 'Bingo!',
                  query: { language: 'kql', expression: 'order_amount > 1000' },
                  time_field: 'order_date',
                  text: {
                    visible: true,
                    field: 'order_id',
                  },
                  color: {
                    type: 'static',
                    color: '#0000ff',
                  },
                },
              ],
            },
          ],
        });
      }
    );

    it('should correctly transform no title and inside legend - bug 248611', () => {
      validator.xy.fromApi(apiXYWithNoYTitleAndInsideLegend);
    });

    it('should correctly transform top list layout', () => {
      validator.xy.fromApi(apiXYWithTopListWithTruncationLegend);
    });

    it('should correctly transform with custom position legend - bug 248611', () => {
      validator.xy.fromApi(apiXYWithNoTitleAndCustomOutsideLegend);
    });

    it('should round-trip area fill styling', () => {
      validator.xy.fromApi({
        type: 'xy',
        title: 'Area fill test',
        styling: {
          areas: { fill: 'gradient', fill_opacity: 0.5 },
        },
        layers: [
          {
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
            type: 'area',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ operation: 'count', empty_as_null: false }],
          },
        ],
      });
    });

    it('should convert API with by-reference annotation layer', () => {
      validator.xy.fromApi({
        type: 'xy',
        title: 'Chart with by-ref annotation',
        layers: [
          {
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
            type: 'line',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ operation: 'count', empty_as_null: false }],
          },
          {
            type: 'annotation_group',
            group_id: 'my-library-annotation-group',
          },
        ],
      });
    });

    describe('XY axis scale support (text-based)', () => {
      it('should convert temporal scale correctly for ES|QL layer', () => {
        validator.xy.fromApi({
          type: 'xy',
          title: 'XY Chart with Temporal Scale',
          axis: {
            x: {
              scale: 'temporal',
            },
          },
          layers: [
            {
              ignore_global_filters: false,
              sampling: 1,
              data_source: {
                type: 'esql',
                query:
                  'FROM kibana_sample_data_logs | STATS count = count() BY buckets = BUCKET(@timestamp, 1 hour)',
              },
              type: 'bar',
              x: { column: 'buckets' },
              y: [{ column: 'count' }],
            },
          ],
        });
      });

      it('should convert linear scale correctly for ES|QL layer', () => {
        validator.xy.fromApi({
          type: 'xy',
          title: 'XY Chart with Linear Scale',
          axis: {
            x: {
              scale: 'linear',
            },
          },
          layers: [
            {
              ignore_global_filters: false,
              sampling: 1,
              data_source: {
                type: 'esql',
                query: 'FROM kibana_sample_data_logs | STATS count = count() BY bytes',
              },
              type: 'line',
              x: { column: 'bytes' },
              y: [{ column: 'count' }],
            },
          ],
        });
      });

      it('should handle config without axis object', () => {
        validator.xy.fromApi({
          type: 'xy',
          title: 'XY Chart without Axis',
          layers: [
            {
              ignore_global_filters: false,
              sampling: 1,
              data_source: {
                type: 'esql',
                query: 'FROM kibana_sample_data_logs | STATS count = count() BY bytes',
              },
              type: 'bar',
              y: [{ column: 'count' }],
            },
          ],
        });
      });

      it('should handle config with axis but no x axis', () => {
        validator.xy.fromApi({
          type: 'xy',
          title: 'XY Chart with Y-Axis Only',
          axis: {
            y: {
              ticks: { visible: true },
              grid: { visible: true },
            },
          },
          layers: [
            {
              ignore_global_filters: false,
              sampling: 1,
              data_source: {
                type: 'esql',
                query: 'FROM kibana_sample_data_logs | STATS count = count() BY bytes',
              },
              type: 'bar',
              y: [{ column: 'count' }],
            },
          ],
        });
      });
    });
  });

  describe('color default application', () => {
    it('should emit AUTO_COLOR on y-axis metrics when no breakdown is present', () => {
      const config = {
        type: 'xy',
        title: 'Y-axis color default test',
        layers: [
          {
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
            type: 'bar',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ operation: 'count', empty_as_null: false }],
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const apiOutput = builder.toAPIFormat(lensState) as XYConfig;

      const dataLayer = apiOutput.layers[0];
      expect('y' in dataLayer && dataLayer.y[0].color).toEqual(AUTO_COLOR);
    });

    it('should emit default categorical color mapping on breakdown_by (bar)', () => {
      const config = {
        type: 'xy',
        title: 'Breakdown color default test',
        layers: [
          {
            data_source: {
              type: 'esql',
              query: 'FROM logs | STATS count = count() BY product',
            },
            type: 'bar',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ column: 'count' }],
            breakdown_by: { column: 'product' },
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const apiOutput = builder.toAPIFormat(lensState) as XYConfig;

      const dataLayer = apiOutput.layers[0];
      expect('breakdown_by' in dataLayer && dataLayer.breakdown_by?.color).toEqual(
        DEFAULT_CATEGORICAL_COLOR_MAPPING
      );
    });

    it('should emit elastic_line_optimized palette on breakdown_by for line charts', () => {
      const config = {
        type: 'xy',
        title: 'Line breakdown color default test',
        layers: [
          {
            data_source: {
              type: 'esql',
              query: 'FROM logs | STATS count = count() BY product',
            },
            type: 'line',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ column: 'count' }],
            breakdown_by: { column: 'product' },
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const apiOutput = builder.toAPIFormat(lensState) as XYConfig;

      const dataLayer = apiOutput.layers[0];
      expect('breakdown_by' in dataLayer && dataLayer.breakdown_by?.color).toEqual(
        DEFAULT_LINE_CATEGORICAL_COLOR_MAPPING
      );
    });

    it('should emit default categorical palette on breakdown_by for stacked area charts', () => {
      const config = {
        type: 'xy',
        title: 'Stacked area breakdown color default test',
        layers: [
          {
            data_source: {
              type: 'esql',
              query: 'FROM logs | STATS count = count() BY product',
            },
            type: 'area_stacked',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ column: 'count' }],
            breakdown_by: { column: 'product' },
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const apiOutput = builder.toAPIFormat(lensState) as XYConfig;

      const dataLayer = apiOutput.layers[0];
      expect('breakdown_by' in dataLayer && dataLayer.breakdown_by?.color).toEqual(
        DEFAULT_CATEGORICAL_COLOR_MAPPING
      );
    });

    it('should store the default categorical color mapping on breakdown_by for bar charts', () => {
      const config = {
        type: 'xy',
        title: 'Bar breakdown color default in state',
        layers: [
          {
            data_source: {
              type: 'esql',
              query: 'FROM logs | STATS count = count() BY product',
            },
            type: 'bar',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ column: 'count' }],
            breakdown_by: { column: 'product' },
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const vizState = lensState.state.visualization as XYVisualizationState;
      const dataLayer = vizState.layers[0] as XYDataLayerConfig;

      expect(dataLayer.colorMapping).toEqual({
        colorMode: { type: 'categorical' },
        paletteId: 'default',
        assignments: [],
        specialAssignments: [{ rules: [{ type: 'other' }], color: { type: 'loop' } }],
      });
    });

    it('should store the elastic_line_optimized color mapping on breakdown_by for line charts', () => {
      const config = {
        type: 'xy',
        title: 'Line breakdown color default in state',
        layers: [
          {
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
            type: 'line',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ operation: 'count', empty_as_null: false }],
            breakdown_by: { operation: 'terms', fields: ['product'], limit: 3 },
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const vizState = lensState.state.visualization as XYVisualizationState;
      const dataLayer = vizState.layers[0] as XYDataLayerConfig;

      expect(dataLayer.colorMapping).toEqual({
        colorMode: { type: 'categorical' },
        paletteId: 'elastic_line_optimized',
        assignments: [],
        specialAssignments: [{ rules: [{ type: 'other' }], color: { type: 'loop' } }],
      });
    });

    it('should not store a color mapping without breakdown_by', () => {
      const config = {
        type: 'xy',
        title: 'No breakdown, no color mapping in state',
        layers: [
          {
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
            type: 'bar',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ operation: 'count', empty_as_null: false }],
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const vizState = lensState.state.visualization as XYVisualizationState;
      const dataLayer = vizState.layers[0] as XYDataLayerConfig;

      expect(dataLayer.colorMapping).toBeUndefined();
    });

    it('should emit AUTO_COLOR on reference line when no color is specified', () => {
      const config = {
        type: 'xy',
        title: 'Reference line color default test',
        layers: [
          {
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
            type: 'bar',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ operation: 'count', empty_as_null: false }],
          },
          {
            data_source: {
              type: AS_CODE_DATA_VIEW_SPEC_TYPE,
              index_pattern: 'test-index',
              time_field: '@timestamp',
            },
            type: 'reference_lines',
            ignore_global_filters: false,
            sampling: 1,
            thresholds: [
              {
                operation: 'median',
                field: 'bytes',
                label: 'Median',
                axis: 'y',
              },
            ],
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const apiOutput = builder.toAPIFormat(lensState) as XYConfig;

      const refLineLayer = apiOutput.layers.find((l) => 'thresholds' in l);
      expect(refLineLayer).toBeDefined();
      if (refLineLayer && 'thresholds' in refLineLayer) {
        expect(refLineLayer.thresholds[0].color).toEqual(AUTO_COLOR);
      }
    });

    it('should emit AUTO_COLOR on annotation events when no color is specified', () => {
      const config = {
        type: 'xy',
        title: 'Annotation color default test',
        layers: [
          {
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
            type: 'bar',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ operation: 'count', empty_as_null: false }],
          },
          {
            type: 'annotations',
            ignore_global_filters: false,
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
            events: [
              {
                type: 'point',
                label: 'Test Event',
                timestamp: '2023-01-01T00:00:00Z',
              },
              {
                type: 'range',
                label: 'Test Range',
                interval: {
                  from: '2023-01-01T00:00:00Z',
                  to: '2023-01-02T00:00:00Z',
                },
                fill: 'inside',
              },
            ],
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const apiOutput = builder.toAPIFormat(lensState) as XYConfig;

      const annotationLayer = apiOutput.layers.find((l) => 'events' in l);
      expect(annotationLayer).toBeDefined();
      if (annotationLayer && 'events' in annotationLayer) {
        for (const event of annotationLayer.events) {
          expect(event.color).toEqual(AUTO_COLOR);
        }
      }
    });

    it('should neither store nor emit a static y-axis color under an active breakdown in DSL layer', () => {
      const config = {
        type: 'xy',
        title: 'Y-axis static color with active breakdown',
        layers: [
          {
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
            type: 'bar',
            ignore_global_filters: false,
            sampling: 1,
            y: [
              {
                operation: 'count',
                empty_as_null: false,
                color: { type: 'static', color: '#e5281e' },
              },
            ],
            breakdown_by: { operation: 'terms', fields: ['clientip'], limit: 5 },
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const apiOutput = builder.toAPIFormat(lensState) as XYConfig;

      const stateLayer = (lensState.state.visualization as XYVisualizationState)
        .layers[0] as XYDataLayerConfig;
      expect(stateLayer.yConfig?.[0]?.color).toBeUndefined();
      const dataLayer = apiOutput.layers[0];
      expect('y' in dataLayer && dataLayer.y[0].color).toBeUndefined();
      expect(xyConfigSchema.parse(apiOutput)).toEqual(apiOutput);
    });

    it('should neither store nor emit a static y-axis color under an active breakdown in ES|QL layer', () => {
      const config = {
        type: 'xy',
        title: 'Y-axis static color with active breakdown',
        layers: [
          {
            data_source: {
              type: 'esql',
              query: 'FROM logs | STATS count = count() BY product',
            },
            type: 'bar',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ column: 'count', color: { type: 'static', color: '#e5281e' } }],
            breakdown_by: { column: 'product' },
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const apiOutput = builder.toAPIFormat(lensState) as XYConfig;

      const stateLayer = (lensState.state.visualization as XYVisualizationState)
        .layers[0] as XYDataLayerConfig;
      expect(stateLayer.yConfig?.[0]?.color).toBeUndefined();
      const dataLayer = apiOutput.layers[0];
      expect('y' in dataLayer && dataLayer.y[0].color).toBeUndefined();
      expect(xyConfigSchema.parse(apiOutput)).toEqual(apiOutput);
    });

    it('should keep a static y-axis color under a collapsed breakdown in DSL layer', () => {
      const config = {
        type: 'xy',
        title: 'Y-axis static color with collapsed breakdown',
        layers: [
          {
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
            type: 'bar',
            ignore_global_filters: false,
            sampling: 1,
            y: [
              {
                operation: 'count',
                empty_as_null: false,
                color: { type: 'static', color: '#e5281e' },
              },
            ],
            breakdown_by: {
              operation: 'terms',
              fields: ['clientip'],
              limit: 5,
              collapse_by: 'sum',
            },
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const apiOutput = builder.toAPIFormat(lensState) as XYConfig;

      const stateLayer = (lensState.state.visualization as XYVisualizationState)
        .layers[0] as XYDataLayerConfig;
      expect(stateLayer.yConfig?.[0]?.color).toBe('#e5281e');
      const dataLayer = apiOutput.layers[0];
      expect('y' in dataLayer && dataLayer.y[0].color).toEqual({
        type: 'static',
        color: '#e5281e',
      });
      expect(xyConfigSchema.parse(apiOutput)).toEqual(apiOutput);
    });

    it('should keep a static y-axis color under a collapsed breakdown in ES|QL layer', () => {
      const config = {
        type: 'xy',
        title: 'Y-axis static color with collapsed breakdown',
        layers: [
          {
            data_source: {
              type: 'esql',
              query: 'FROM logs | STATS count = count() BY product',
            },
            type: 'bar',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ column: 'count', color: { type: 'static', color: '#e5281e' } }],
            breakdown_by: { column: 'product', collapse_by: 'sum' },
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const apiOutput = builder.toAPIFormat(lensState) as XYConfig;

      const stateLayer = (lensState.state.visualization as XYVisualizationState)
        .layers[0] as XYDataLayerConfig;
      expect(stateLayer.yConfig?.[0]?.color).toBe('#e5281e');
      const dataLayer = apiOutput.layers[0];
      expect('y' in dataLayer && dataLayer.y[0].color).toEqual({
        type: 'static',
        color: '#e5281e',
      });
      expect(xyConfigSchema.parse(apiOutput)).toEqual(apiOutput);
    });

    it('should emit AUTO_COLOR on y-axis metrics when the breakdown is collapsed and no color is set', () => {
      const config = {
        type: 'xy',
        title: 'Y-axis color default with collapsed breakdown',
        layers: [
          {
            data_source: {
              type: 'esql',
              query: 'FROM logs | STATS count = count() BY product',
            },
            type: 'bar',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ column: 'count' }],
            breakdown_by: { column: 'product', collapse_by: 'sum' },
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const apiOutput = builder.toAPIFormat(lensState) as XYConfig;

      const dataLayer = apiOutput.layers[0];
      expect('y' in dataLayer && dataLayer.y[0].color).toEqual(AUTO_COLOR);
      expect(xyConfigSchema.parse(apiOutput)).toEqual(apiOutput);
    });

    it('should neither store nor emit a breakdown color under a collapsed breakdown in DSL layer', () => {
      const config = {
        type: 'xy',
        title: 'Breakdown color with collapsed breakdown',
        layers: [
          {
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
            type: 'bar',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ operation: 'count', empty_as_null: false }],
            breakdown_by: {
              operation: 'terms',
              fields: ['clientip'],
              limit: 5,
              collapse_by: 'sum',
              color: {
                mode: 'categorical',
                palette: 'default',
                mapping: [{ values: ['a'], color: { type: 'color_code', value: '#ff0000' } }],
              },
            },
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const apiOutput = builder.toAPIFormat(lensState) as XYConfig;

      const stateLayer = (lensState.state.visualization as XYVisualizationState)
        .layers[0] as XYDataLayerConfig;
      expect(stateLayer.colorMapping).toBeUndefined();
      const dataLayer = apiOutput.layers[0];
      expect('breakdown_by' in dataLayer && dataLayer.breakdown_by?.color).toBeUndefined();
      expect('breakdown_by' in dataLayer && dataLayer.breakdown_by?.collapse_by).toBe('sum');
      expect(xyConfigSchema.parse(apiOutput)).toEqual(apiOutput);
    });
  });

  describe('axis settings', () => {
    const dslConfig = {
      data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
      type: 'bar',
      ignore_global_filters: false,
      sampling: 1,
    } as const;

    const esqlConfig = {
      data_source: {
        type: 'esql',
        query: 'FROM logs | STATS count = count(), max = max(bytes) BY product',
      },
      type: 'bar',
      ignore_global_filters: false,
      sampling: 1,
      x: { column: 'product' },
    } as const;

    type AxisSettingsConfig = Omit<XYConfig, 'layers'> & { layers: DataLayerType[] };

    const layersByDataSource: Array<[string, DataLayerType, DataLayerType, DataLayerType]> = [
      [
        'DSL',
        { ...dslConfig, y: [{ operation: 'count', empty_as_null: false }] },
        { ...dslConfig, y: [{ operation: 'count', empty_as_null: false, axis: 'y2' }] },
        {
          ...dslConfig,
          y: [
            { operation: 'count', empty_as_null: false },
            { operation: 'max', field: 'bytes', axis: 'y2' },
          ],
        },
      ],
      [
        'ES|QL',
        { ...esqlConfig, y: [{ column: 'count' }] },
        { ...esqlConfig, y: [{ column: 'count', axis: 'y2' }] },
        { ...esqlConfig, y: [{ column: 'count' }, { column: 'max', axis: 'y2' }] },
      ],
    ];

    describe.each(layersByDataSource)('with %s layers', (_name, onY, onY2, onBoth) => {
      it('should not store the settings of the second Y axis when every metric is on the first', () => {
        const config = {
          type: 'xy',
          title: 'Second Y axis settings without a metric on it',
          axis: {
            y: { title: { text: 'Left', visible: true }, scale: 'log' },
            y2: {
              title: { text: 'Right', visible: true },
              scale: 'log',
              ticks: { visible: false },
            },
          },
          layers: [onY],
        } satisfies AxisSettingsConfig;

        const builder = new LensConfigBuilder();
        const lensState = builder.fromAPIFormat(config as XYConfig);
        const vizState = lensState.state.visualization as XYVisualizationState;

        expect(vizState.yTitle).toBe('Left');
        expect(vizState.yLeftScale).toBe('log');
        expect(vizState.yRightTitle).toBeUndefined();
        expect(vizState.yRightScale).toBeUndefined();
        expect(vizState.tickLabelsVisibilitySettings).toBeUndefined();
      });

      it('should store the settings of the second Y axis when a metric is on it', () => {
        const config = {
          type: 'xy',
          title: 'Second Y axis settings with a metric on it',
          axis: {
            y: { title: { text: 'Left', visible: true }, scale: 'log' },
            y2: {
              title: { text: 'Right', visible: true },
              scale: 'log',
              ticks: { visible: false },
            },
          },
          layers: [onBoth],
        } satisfies AxisSettingsConfig;

        const builder = new LensConfigBuilder();
        const lensState = builder.fromAPIFormat(config as XYConfig);
        const vizState = lensState.state.visualization as XYVisualizationState;

        expect(vizState.yTitle).toBe('Left');
        expect(vizState.yRightTitle).toBe('Right');
        expect(vizState.yRightScale).toBe('log');
        expect(vizState.tickLabelsVisibilitySettings).toEqual({
          x: true,
          yLeft: true,
          yRight: false,
        });
      });

      it('should not store the settings of the first Y axis when every metric is on the second', () => {
        const config = {
          type: 'xy',
          title: 'First Y axis settings without a metric on it',
          axis: {
            y: { title: { text: 'Left', visible: true }, scale: 'log' },
            y2: { title: { text: 'Right', visible: true } },
          },
          layers: [onY2],
        } satisfies AxisSettingsConfig;

        const builder = new LensConfigBuilder();
        const lensState = builder.fromAPIFormat(config as XYConfig);
        const vizState = lensState.state.visualization as XYVisualizationState;

        expect(vizState.yTitle).toBeUndefined();
        expect(vizState.yLeftScale).toBeUndefined();
        expect(vizState.yRightTitle).toBe('Right');
      });

      it('should not store the text of a hidden axis title', () => {
        const config = {
          type: 'xy',
          title: 'Hidden axis titles',
          axis: {
            x: { title: { text: 'X label', visible: false } },
            y: { title: { text: 'Y label', visible: false } },
            y2: { title: { text: 'Y2 label', visible: false } },
          },
          layers: [onBoth],
        } satisfies AxisSettingsConfig;

        const builder = new LensConfigBuilder();
        const lensState = builder.fromAPIFormat(config as XYConfig);
        const vizState = lensState.state.visualization as XYVisualizationState;
        const apiOutput = builder.toAPIFormat(lensState) as XYConfig;

        expect(vizState.xTitle).toBeUndefined();
        expect(vizState.yTitle).toBeUndefined();
        expect(vizState.yRightTitle).toBeUndefined();
        expect(vizState.axisTitlesVisibilitySettings).toEqual({
          x: false,
          yLeft: false,
          yRight: false,
        });
        expect(apiOutput.axis?.x?.title).toEqual({ visible: false });
      });

      it.each<[string, { visible?: boolean }]>([
        ['the title is visible', { visible: true }],
        ['the title visibility is not set', {}],
      ])('should store the text of an axis title when %s', (_visibility, visibility) => {
        const config = {
          type: 'xy',
          title: 'Axis titles with text',
          axis: {
            x: { title: { text: 'X label', ...visibility } },
            y: { title: { text: 'Y label', ...visibility } },
            y2: { title: { text: 'Y2 label', ...visibility } },
          },
          layers: [onBoth],
        } satisfies AxisSettingsConfig;

        const builder = new LensConfigBuilder();
        const lensState = builder.fromAPIFormat(config as XYConfig);
        const vizState = lensState.state.visualization as XYVisualizationState;

        expect(vizState.xTitle).toBe('X label');
        expect(vizState.yTitle).toBe('Y label');
        expect(vizState.yRightTitle).toBe('Y2 label');
      });
    });

    it('should not store the settings of the second Y axis when only a reference line is on it', () => {
      const config = {
        type: 'xy',
        title: 'Second Y axis settings with only a reference line on it',
        axis: {
          y2: { title: { text: 'Right', visible: true }, ticks: { visible: false } },
        },
        layers: [
          {
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'myDataView' },
            type: 'bar',
            ignore_global_filters: false,
            sampling: 1,
            y: [{ operation: 'count', empty_as_null: false }],
          },
          {
            data_source: {
              type: AS_CODE_DATA_VIEW_SPEC_TYPE,
              index_pattern: 'test-index',
              time_field: '@timestamp',
            },
            type: 'reference_lines',
            ignore_global_filters: false,
            sampling: 1,
            thresholds: [{ operation: 'median', field: 'bytes', label: 'Median', axis: 'y2' }],
          },
        ],
      } satisfies XYConfig;

      const builder = new LensConfigBuilder();
      const lensState = builder.fromAPIFormat(config);
      const vizState = lensState.state.visualization as XYVisualizationState;

      expect(vizState.yRightTitle).toBeUndefined();
      expect(vizState.tickLabelsVisibilitySettings).toBeUndefined();
      expect(vizState.axisTitlesVisibilitySettings).toBeUndefined();
    });
  });

  describe('dashboard GET parse vs serialize', () => {
    const builder = new LensConfigBuilder(undefined, true);

    it('keeps a default bar panel equal after schema parse', () => {
      const api = builder.toAPIFormat(setSeriesType(minimalAttributesXY, 'bar'));
      expect(xyConfigSchema.parse(api)).toEqual(api);
    });

    it('keeps an ES|QL primary-axis panel equal after schema parse', () => {
      const api = builder.toAPIFormat(esqlChart);
      expect(xyConfigSchema.parse(api)).toEqual(api);
      const dataLayer = (api as XYConfig).layers[0];
      expect('y' in dataLayer && dataLayer.y[0].axis).toBe('y');
    });

    it.each(['line', 'area'] as const)(
      'fills omitted interpolation and points on a %s panel so serialize matches',
      (type) => {
        const api = builder.toAPIFormat(setSeriesType(minimalAttributesXY, type)) as XYConfig;
        const {
          interpolation: _interpolation,
          points: _points,
          ...stylingRest
        } = api.styling ?? {};
        const omitted = { ...api, styling: stylingRest };
        expect(builder.toAPIFormat(builder.fromAPIFormat(omitted))).toEqual(api);
      }
    );
  });
});
