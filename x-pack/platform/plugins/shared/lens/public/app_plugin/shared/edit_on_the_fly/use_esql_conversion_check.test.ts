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
  selectQuery: (state: { lens: { query?: unknown } }) => state.lens.query,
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

  const attributesWithFilters = (filters: unknown[]) =>
    attributesWithState({ query: { query: '', language: 'kuery' }, filters });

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
        query: { query: '', language: 'kuery' },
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

  it('inlines a chart-scoped panel query into each convertible layer ES|QL', () => {
    generateEsqlQueryMock.mockReturnValue(esqlSuccess);
    mockStoreState.lens.query = { query: 'host.name : "web-1"', language: 'kuery' };

    renderHook(() => useEsqlConversionCheck(true, hookParams, hookServices));

    expect(convertFormBasedToTextBasedLayer).toHaveBeenCalledWith(
      expect.objectContaining({
        layersToConvert: [
          expect.objectContaining({
            id: 'layer1',
            query: expect.stringContaining('WHERE KQL("""host.name : "web-1"""")'),
          }),
          expect.objectContaining({
            id: 'layer2',
            query: expect.stringContaining('WHERE KQL("""host.name : "web-1"""")'),
          }),
        ],
      })
    );
  });

  it('inlines panel query from attributes when Redux query is empty', () => {
    generateEsqlQueryMock.mockReturnValue(esqlSuccess);
    mockStoreState.lens.query = { query: '', language: 'kuery' };
    const attributes = attributesWithState({
      query: { query: 'agent.name : "firefox"', language: 'kuery' },
      filters: [],
    });

    renderHook(() => useEsqlConversionCheck(true, { ...hookParams, attributes }, hookServices));

    expect(convertFormBasedToTextBasedLayer).toHaveBeenCalledWith(
      expect.objectContaining({
        layersToConvert: [
          expect.objectContaining({
            query: expect.stringContaining('WHERE KQL("""agent.name : "firefox"""")'),
          }),
          expect.objectContaining({
            query: expect.stringContaining('WHERE KQL("""agent.name : "firefox"""")'),
          }),
        ],
      })
    );
  });

  it('inlines panel filter pills from attributes into each convertible layer ES|QL', () => {
    generateEsqlQueryMock.mockReturnValue(esqlSuccess);
    mockStoreState.lens.query = { query: '', language: 'kuery' };
    const attributes = attributesWithFilters([
      {
        meta: { index: 'dv1', key: 'host.name', type: 'phrase', disabled: false },
        query: { match_phrase: { 'host.name': 'web-1' } },
      },
    ]);

    renderHook(() => useEsqlConversionCheck(true, { ...hookParams, attributes }, hookServices));

    expect(convertFormBasedToTextBasedLayer).toHaveBeenCalledWith(
      expect.objectContaining({
        layersToConvert: [
          expect.objectContaining({
            query: expect.stringContaining('host.name'),
          }),
          expect.objectContaining({
            query: expect.stringContaining('host.name'),
          }),
        ],
      })
    );
  });

  it('disables conversion when the panel query references a runtime field', () => {
    generateEsqlQueryMock.mockReturnValue(esqlSuccess);
    mockStoreState.lens.query = { query: 'runtime_host : "web-1"', language: 'kuery' };
    const services = servicesWithRuntimeField();

    const { result } = renderHook(() => useEsqlConversionCheck(true, hookParams, services));

    expect(result.current.isConvertToEsqlButtonDisabled).toBe(true);
    expect(result.current.convertToEsqlButtonTooltip).toBe(
      getFailureTooltipText('panel_query_data_view_only_field_not_supported')
    );
    expect(convertFormBasedToTextBasedLayer).not.toHaveBeenCalled();
  });

  it('disables conversion when a panel filter pill cannot be translated to ES|QL', () => {
    generateEsqlQueryMock.mockReturnValue(esqlSuccess);
    mockStoreState.lens.query = { query: '', language: 'kuery' };
    const attributes = attributesWithFilters([
      {
        meta: { index: 'dv1', type: 'custom', disabled: false },
        query: { bool: { filter: [{ term: { 'host.name': 'web-1' } }] } },
      },
    ]);

    const { result } = renderHook(() =>
      useEsqlConversionCheck(true, { ...hookParams, attributes }, hookServices)
    );

    expect(result.current.isConvertToEsqlButtonDisabled).toBe(true);
    expect(result.current.convertToEsqlButtonTooltip).toBe(
      getFailureTooltipText('panel_filters_not_convertible')
    );
    expect(convertFormBasedToTextBasedLayer).not.toHaveBeenCalled();
  });

  it('disables conversion when a panel filter pill uses a runtime field', () => {
    generateEsqlQueryMock.mockReturnValue(esqlSuccess);
    mockStoreState.lens.query = { query: '', language: 'kuery' };
    const attributes = attributesWithFilters([
      {
        meta: { index: 'dv1', key: 'runtime_host', type: 'phrase', disabled: false },
        query: { match_phrase: { runtime_host: 'web-1' } },
      },
    ]);
    const services = servicesWithRuntimeField();

    const { result } = renderHook(() =>
      useEsqlConversionCheck(true, { ...hookParams, attributes }, services)
    );

    expect(result.current.isConvertToEsqlButtonDisabled).toBe(true);
    expect(result.current.convertToEsqlButtonTooltip).toBe(
      getFailureTooltipText('panel_filters_data_view_only_field_not_supported')
    );
    expect(convertFormBasedToTextBasedLayer).not.toHaveBeenCalled();
  });

  it('allows conversion when the only untranslatable panel filter pill is disabled', () => {
    generateEsqlQueryMock.mockReturnValue(esqlSuccess);
    mockStoreState.lens.query = { query: '', language: 'kuery' };
    const attributes = attributesWithFilters([
      {
        meta: { index: 'dv1', type: 'custom', disabled: true },
        query: { bool: { filter: [{ term: { 'host.name': 'web-1' } }] } },
      },
    ]);

    const { result } = renderHook(() =>
      useEsqlConversionCheck(true, { ...hookParams, attributes }, hookServices)
    );

    expect(result.current.isConvertToEsqlButtonDisabled).toBe(false);
    expect(convertFormBasedToTextBasedLayer).toHaveBeenCalled();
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
