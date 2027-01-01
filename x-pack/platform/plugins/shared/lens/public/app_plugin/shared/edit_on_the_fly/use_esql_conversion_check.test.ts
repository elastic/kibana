/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';

import type { EventAnnotationConfig } from '@kbn/event-annotation-common';
import {
  generateEsqlQuery,
  getFailureTooltipText,
  type FramePublicAPI,
  type TypedLensSerializedState,
  type Visualization,
} from '@kbn/lens-common';
import type { CoreStart } from '@kbn/core/public';

import { hasUnsupportedAnnotations, useEsqlConversionCheck } from './use_esql_conversion_check';
import { convertFormBasedToTextBasedLayer } from './convert_to_text_based_layer';
import type { LensPluginStartDependencies } from '../../../plugin';

jest.mock('@kbn/lens-common', () => ({
  ...jest.requireActual('@kbn/lens-common'),
  generateEsqlQuery: jest.fn(),
}));

jest.mock('./convert_to_text_based_layer', () => ({
  convertFormBasedToTextBasedLayer: jest.fn(() => ({ converted: true })),
}));

let mockStoreState: { lens: Record<string, unknown> };

jest.mock('../../../state_management', () => ({
  useLensSelector: jest.fn((selector: (state: unknown) => unknown) => selector(mockStoreState)),
  selectPersistedDoc: (state: { lens: { persistedDoc?: unknown } }) => state.lens.persistedDoc,
}));

const manualAnnotation: EventAnnotationConfig = {
  id: 'manual',
  type: 'manual',
  key: { type: 'point_in_time', timestamp: '2024-01-01T00:00:00.000Z' },
  label: 'Manual',
};

const queryAnnotation: EventAnnotationConfig = {
  id: 'query',
  type: 'query',
  filter: { type: 'kibana_query', query: 'foo: bar', language: 'kuery' },
  key: { type: 'point_in_time' },
  timeField: '@timestamp',
  label: 'Query',
};

describe('hasUnsupportedAnnotations', () => {
  it('returns false for a state without layers', () => {
    expect(hasUnsupportedAnnotations(undefined)).toBe(false);
    expect(hasUnsupportedAnnotations({})).toBe(false);
    expect(hasUnsupportedAnnotations({ layers: 'not-an-array' })).toBe(false);
  });

  it('returns false for data and reference line layers', () => {
    expect(
      hasUnsupportedAnnotations({
        layers: [
          { layerId: 'a', layerType: 'data' },
          { layerId: 'b', layerType: 'referenceLine' },
        ],
      })
    ).toBe(false);
  });

  it('returns false for annotation layers with only manual annotations', () => {
    expect(
      hasUnsupportedAnnotations({
        layers: [{ layerId: 'a', layerType: 'annotations', annotations: [manualAnnotation] }],
      })
    ).toBe(false);
  });

  it('returns false for query-based annotations, which are converted separately', () => {
    expect(
      hasUnsupportedAnnotations({
        layers: [
          { layerId: 'a', layerType: 'data' },
          {
            layerId: 'b',
            layerType: 'annotations',
            annotations: [manualAnnotation, queryAnnotation],
          },
        ],
      })
    ).toBe(false);
  });

  it.each([
    ['annotationGroupId', { annotationGroupId: 'saved-annotation-group' }],
    ['__lastSaved', { __lastSaved: { title: 'Saved annotation group' } }],
  ])('returns true for a manual by-reference annotation layer carrying %s', (_, byReference) => {
    expect(
      hasUnsupportedAnnotations({
        layers: [
          {
            layerId: 'annotation',
            layerType: 'annotations',
            annotations: [manualAnnotation],
            ...byReference,
          },
        ],
      })
    ).toBe(true);
  });
});

describe('useEsqlConversionCheck', () => {
  const generateEsqlQueryMock = generateEsqlQuery as jest.Mock;

  const esqlSuccess = {
    success: true,
    esql: 'FROM index | STATS count = COUNT(*)',
    esAggsIdMap: {},
    partialRows: false,
  };
  const esqlFormulaFailure = { success: false, reason: 'formula_not_supported' };

  const makeFormBasedLayer = () => ({
    indexPatternId: 'dv1',
    columnOrder: ['col1'],
    columns: { col1: { operationType: 'count', label: 'Count', dataType: 'number' } },
  });

  const framePublicAPI = {
    dataViews: {
      indexPatterns: {
        dv1: {
          id: 'dv1',
          title: 'index',
          name: 'index',
          fields: [],
          getFieldByName: () => undefined,
        },
      },
    },
    dateRange: { fromDate: '2024-01-01', toDate: '2024-01-02' },
  } as unknown as FramePublicAPI;

  const attributesWithState = (state: Record<string, unknown>) =>
    ({ state }) as unknown as TypedLensSerializedState['attributes'];

  const hookParams = {
    attributes: {
      state: { query: { query: '', language: 'kuery' } },
    } as TypedLensSerializedState['attributes'],
    datasourceId: 'formBased' as const,
    layerIds: ['layer1', 'layer2'],
    visualization: { state: { layers: [] }, activeId: 'lnsXY', selectedLayerId: null },
    activeVisualization: { getLayerType: () => 'data' } as unknown as Visualization,
  };

  const hookServices = {
    framePublicAPI,
    coreStart: { uiSettings: {} } as CoreStart,
    startDependencies: {
      data: { nowProvider: { get: () => new Date('2024-01-02') } },
    } as unknown as LensPluginStartDependencies,
  };

  const servicesWithRuntimeField = () => {
    const runtimeField = { name: 'runtime_host', type: 'string', runtime: true };
    return {
      ...hookServices,
      framePublicAPI: {
        ...framePublicAPI,
        dataViews: {
          indexPatterns: {
            dv1: {
              id: 'dv1',
              title: 'index',
              name: 'index',
              fields: [runtimeField],
              getFieldByName: (name: string) =>
                name === 'runtime_host' ? runtimeField : undefined,
            },
          },
        },
      } as unknown as FramePublicAPI,
    };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockStoreState = {
      lens: {
        datasourceStates: {
          formBased: {
            state: { layers: { layer1: makeFormBasedLayer(), layer2: makeFormBasedLayer() } },
          },
        },
        persistedDoc: undefined,
      },
    };
  });

  it('disables conversion when any data layer is non-convertible to avoid mixed data-layer state', () => {
    // layer1 converts, layer2 fails (e.g. formula)
    generateEsqlQueryMock.mockReturnValueOnce(esqlSuccess).mockReturnValueOnce(esqlFormulaFailure);

    const { result } = renderHook(() => useEsqlConversionCheck(true, hookParams, hookServices));

    expect(result.current.isConvertToEsqlButtonDisabled).toBe(true);
    expect(result.current.convertToEsqlButtonTooltip).toBe(
      getFailureTooltipText('formula_not_supported')
    );
    expect(convertFormBasedToTextBasedLayer).not.toHaveBeenCalled();
  });

  it('enables conversion when all data layers are convertible', () => {
    generateEsqlQueryMock.mockReturnValue(esqlSuccess);

    const { result } = renderHook(() => useEsqlConversionCheck(true, hookParams, hookServices));

    expect(result.current.isConvertToEsqlButtonDisabled).toBe(false);
    expect(convertFormBasedToTextBasedLayer).toHaveBeenCalledWith(
      expect.objectContaining({
        layersToConvert: [
          expect.objectContaining({ id: 'layer1', isConvertibleToEsql: true }),
          expect.objectContaining({ id: 'layer2', isConvertibleToEsql: true }),
        ],
      })
    );
  });

  describe('query choice', () => {
    const makeTopValuesLayer = () => ({
      ...makeFormBasedLayer(),
      columnOrder: ['col1', 'col2'],
      columns: {
        ...makeFormBasedLayer().columns,
        col2: { operationType: 'terms', label: 'Top values', dataType: 'string', isBucketed: true },
      },
    });

    it('offers the optimized and the exact query for a single data layer with a top N dimension', () => {
      generateEsqlQueryMock.mockReturnValue(esqlSuccess);
      mockStoreState = {
        lens: {
          datasourceStates: { formBased: { state: { layers: { layer1: makeTopValuesLayer() } } } },
          persistedDoc: undefined,
        },
      };

      const { result } = renderHook(() =>
        useEsqlConversionCheck(true, { ...hookParams, layerIds: ['layer1'] }, hookServices)
      );

      const [layer] = result.current.convertibleLayers;
      expect(layer.optimizedQuery).toEqual(expect.any(String));
      // The exact query stays the layer's own query.
      expect(layer.query).toBe(esqlSuccess.esql);
    });

    it('does not offer a choice without a top N dimension', () => {
      generateEsqlQueryMock.mockReturnValue(esqlSuccess);
      mockStoreState = {
        lens: {
          datasourceStates: { formBased: { state: { layers: { layer1: makeFormBasedLayer() } } } },
          persistedDoc: undefined,
        },
      };

      const { result } = renderHook(() =>
        useEsqlConversionCheck(true, { ...hookParams, layerIds: ['layer1'] }, hookServices)
      );

      expect(result.current.convertibleLayers[0].optimizedQuery).toBeUndefined();
    });

    describe('buildAttributes', () => {
      const convertedLayerQueries = () =>
        jest
          .mocked(convertFormBasedToTextBasedLayer)
          .mock.calls.at(-1)?.[0]
          .layersToConvert.map(({ query }) => query);

      const renderWithTopValuesLayer = () => {
        generateEsqlQueryMock.mockReturnValue(esqlSuccess);
        mockStoreState = {
          lens: {
            datasourceStates: {
              formBased: { state: { layers: { layer1: makeTopValuesLayer() } } },
            },
            persistedDoc: undefined,
          },
        };
        return renderHook(() =>
          useEsqlConversionCheck(true, { ...hookParams, layerIds: ['layer1'] }, hookServices)
        ).result;
      };

      it('converts with the optimized query when it is chosen', () => {
        const result = renderWithTopValuesLayer();
        const [{ optimizedQuery }] = result.current.convertibleLayers;

        result.current.buildAttributes?.({ layer1: 'optimized' });

        expect(convertedLayerQueries()).toEqual([optimizedQuery]);
      });

      it.each([[{ layer1: 'exact' as const }], [{}]])(
        'converts with the exact query for %j',
        (queryChoiceByLayerId) => {
          const result = renderWithTopValuesLayer();

          result.current.buildAttributes?.(queryChoiceByLayerId);

          expect(convertedLayerQueries()).toEqual([esqlSuccess.esql]);
        }
      );
    });
  });

  it('passes the chart-scoped panel query condition to the ES|QL generation of each layer', () => {
    generateEsqlQueryMock.mockReturnValue(esqlSuccess);
    const attributes = attributesWithState({
      query: { query: 'host.name : "web-1"', language: 'kuery' },
      filters: [],
    });

    renderHook(() => useEsqlConversionCheck(true, { ...hookParams, attributes }, hookServices));

    expect(generateEsqlQueryMock).toHaveBeenCalledTimes(2);
    generateEsqlQueryMock.mock.calls.forEach((args) => {
      expect(args[args.length - 1]).toBe('KQL("""host.name : "web-1"""")');
    });
    expect(convertFormBasedToTextBasedLayer).toHaveBeenCalled();
  });

  it('does not pass a panel query condition when the panel has no query', () => {
    generateEsqlQueryMock.mockReturnValue(esqlSuccess);

    renderHook(() => useEsqlConversionCheck(true, hookParams, hookServices));

    generateEsqlQueryMock.mock.calls.forEach((args) => {
      expect(args[args.length - 1]).toBeUndefined();
    });
  });

  it('does not apply the panel query to layers that ignore global filters', () => {
    generateEsqlQueryMock.mockReturnValue(esqlSuccess);
    mockStoreState = {
      lens: {
        datasourceStates: {
          formBased: {
            state: {
              layers: {
                layer1: { ...makeFormBasedLayer(), ignoreGlobalFilters: true },
                layer2: makeFormBasedLayer(),
              },
            },
          },
        },
        persistedDoc: undefined,
      },
    };
    const attributes = attributesWithState({
      query: { query: 'host.name : "web-1"', language: 'kuery' },
      filters: [],
    });

    renderHook(() => useEsqlConversionCheck(true, { ...hookParams, attributes }, hookServices));

    const conditions = generateEsqlQueryMock.mock.calls.map((args) => args[args.length - 1]);
    expect(conditions).toEqual([undefined, 'KQL("""host.name : "web-1"""")']);
  });

  it('disables conversion when the panel query references a runtime field', () => {
    generateEsqlQueryMock.mockReturnValue(esqlSuccess);
    const attributes = attributesWithState({
      query: { query: 'runtime_host : "web-1"', language: 'kuery' },
      filters: [],
    });
    const services = servicesWithRuntimeField();

    const { result } = renderHook(() =>
      useEsqlConversionCheck(true, { ...hookParams, attributes }, services)
    );

    expect(result.current.isConvertToEsqlButtonDisabled).toBe(true);
    expect(result.current.convertToEsqlButtonTooltip).toBe(
      getFailureTooltipText('panel_query_data_view_only_field_not_supported')
    );
    expect(convertFormBasedToTextBasedLayer).not.toHaveBeenCalled();
  });

  it('disables conversion instead of throwing when a layer data view is missing and the panel has a query', () => {
    const attributes = attributesWithState({
      query: { query: 'extension : "css"', language: 'kuery' },
      filters: [],
    });
    const services = {
      ...hookServices,
      framePublicAPI: {
        ...framePublicAPI,
        dataViews: { indexPatterns: {} },
      } as unknown as FramePublicAPI,
    };

    const { result } = renderHook(() =>
      useEsqlConversionCheck(true, { ...hookParams, attributes }, services)
    );

    expect(result.current.isConvertToEsqlButtonDisabled).toBe(true);
    expect(result.current.convertToEsqlButtonTooltip).toBe(getFailureTooltipText('unknown'));
    expect(generateEsqlQueryMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      'an annotation library group',
      { annotationGroupId: 'saved-group' },
      'annotation_library_not_supported',
    ],
    [
      'a query annotation layer with a missing data view',
      { ignoreGlobalFilters: true, indexPatternId: 'missing' },
      'query_annotation_data_view_not_found',
    ],
  ] as const)('shows the specific tooltip for %s', (_, layerOverrides, expectedReason) => {
    generateEsqlQueryMock.mockReturnValue(esqlSuccess);
    const visualization = {
      ...hookParams.visualization,
      state: {
        layers: [
          {
            layerId: 'annotations',
            layerType: 'annotations',
            annotations: [queryAnnotation],
            ...layerOverrides,
          },
        ],
      },
    };

    const { result } = renderHook(() =>
      useEsqlConversionCheck(true, { ...hookParams, visualization }, hookServices)
    );

    expect(result.current.isConvertToEsqlButtonDisabled).toBe(true);
    expect(result.current.convertToEsqlButtonTooltip).toBe(getFailureTooltipText(expectedReason));
  });

  it.each(['average', 'formula'])(
    'disables conversion when a reference line uses %s instead of a static value',
    (operationType) => {
      generateEsqlQueryMock.mockReturnValue(esqlSuccess);
      mockStoreState = {
        lens: {
          datasourceStates: {
            formBased: {
              state: {
                layers: {
                  layer1: makeFormBasedLayer(),
                  reference: {
                    indexPatternId: 'dv1',
                    columnOrder: ['reference-column'],
                    columns: {
                      'reference-column': {
                        operationType,
                        label: 'Reference line',
                        dataType: 'number',
                      },
                    },
                  },
                },
              },
            },
          },
          persistedDoc: undefined,
        },
      };
      const paramsWithReferenceLine = {
        ...hookParams,
        layerIds: ['layer1', 'reference'],
        activeVisualization: {
          getLayerType: (layerId: string) => (layerId === 'reference' ? 'referenceLine' : 'data'),
        } as unknown as Visualization,
      };

      const { result } = renderHook(() =>
        useEsqlConversionCheck(true, paramsWithReferenceLine, hookServices)
      );

      expect(result.current.isConvertToEsqlButtonDisabled).toBe(true);
      expect(convertFormBasedToTextBasedLayer).not.toHaveBeenCalled();
    }
  );
});
