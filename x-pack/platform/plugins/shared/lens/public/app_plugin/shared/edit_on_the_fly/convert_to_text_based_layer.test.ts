/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  FormBasedPrivateState,
  TextBasedPersistedState,
  TypedLensSerializedState,
  DatasourceStates,
  IndexPattern,
  IndexPatternField,
} from '@kbn/lens-common';
import { esql } from '@elastic/esql';
import { createMockFramePublicAPI } from '../../../mocks';
import { convertFormBasedToTextBasedLayer } from './convert_to_text_based_layer';
import type { ConvertibleLayer, EsqlConversionData } from './esql_conversion_types';

describe('convertFormBasedToTextBasedLayer', () => {
  const layerId = 'layer1';

  const mockIndexPattern: IndexPattern = {
    id: 'test-index-pattern',
    title: 'test-index',
    name: 'test-index',
    timeFieldName: '@timestamp',
    fields: [
      {
        name: '@timestamp',
        type: 'date',
        aggregatable: true,
        searchable: true,
        displayName: '@timestamp',
      },
      {
        name: 'bytes',
        type: 'number',
        aggregatable: true,
        searchable: true,
        displayName: 'bytes',
      },
      {
        displayName: 'Records',
        customLabel: 'Records',
        name: 'records',
        type: 'document',
        aggregatable: true,
        searchable: true,
      },
    ] satisfies IndexPatternField[],
    getFieldByName: (name: string) =>
      ({
        '@timestamp': { name: '@timestamp', type: 'date', displayName: '@timestamp' },
        bytes: { name: 'bytes', type: 'number', displayName: 'bytes' },
        records: {
          name: 'records',
          displayName: 'Records',
          type: 'document',
        },
      })[name],
    getFormatterForField: () => ({ id: 'number', params: {} }),
    hasRestrictions: false,
  } as unknown as IndexPattern;

  const mockFormBasedLayer = {
    indexPatternId: 'test-index-pattern',
    columnOrder: ['col1', 'col2'],
    columns: {
      col1: {
        operationType: 'date_histogram',
        sourceField: '@timestamp',
        label: '@timestamp',
        dataType: 'date',
        isBucketed: true,
        scale: 'interval',
        params: { interval: 'auto' },
      },
      col2: {
        operationType: 'count',
        sourceField: 'records',
        label: 'Count of records',
        dataType: 'number',
        isBucketed: false,
        scale: 'ratio',
      },
    },
  };

  const mockFormBasedState: FormBasedPrivateState = {
    layers: { [layerId]: mockFormBasedLayer },
    currentIndexPatternId: 'test-index-pattern',
  } as unknown as FormBasedPrivateState;

  const mockDatasourceStates: DatasourceStates = {
    formBased: { state: mockFormBasedState, isLoading: false },
  };

  const mockVisualizationState = {
    layers: [{ layerId, layerType: 'data', xAccessor: 'col1', accessors: ['col2'] }],
  };

  const mockAttributes: TypedLensSerializedState['attributes'] = {
    title: 'Test',
    visualizationType: 'lnsXY',
    state: {
      query: { query: '', language: 'kuery' },
      filters: [],
      datasourceStates: { formBased: mockFormBasedState },
      visualization: mockVisualizationState,
    },
    references: [],
  } as unknown as TypedLensSerializedState['attributes'];

  // Helper to create framePublicAPI with optional fieldFormatMap
  const createFrameAPI = (fieldFormatMap?: Record<string, unknown>) => {
    const indexPattern = fieldFormatMap
      ? ({ ...mockIndexPattern, fieldFormatMap } as unknown as IndexPattern)
      : mockIndexPattern;
    return createMockFramePublicAPI({
      dataViews: {
        indexPatterns: { 'test-index-pattern': indexPattern },
        indexPatternRefs: [{ id: 'test-index-pattern', title: 'test-index', name: 'test-index' }],
      },
      dateRange: {
        fromDate: '2024-01-01T00:00:00.000Z',
        toDate: '2024-01-02T00:00:00.000Z',
      },
    });
  };

  // Helper to create ConvertibleLayer with minimal boilerplate
  const createConvertibleLayer = (
    query: string,
    esAggsIdMap: ConvertibleLayer['conversionData']['esAggsIdMap'],
    partialRows = false
  ): ConvertibleLayer => ({
    id: layerId,
    icon: 'layers',
    name: '',
    type: 'data',
    query,
    isConvertibleToEsql: true,
    conversionData: { esAggsIdMap, partialRows },
  });

  // Helper to create column mapping entry
  const createColumnMapping = (
    id: string,
    label: string,
    dataType: string,
    overrides: Record<string, unknown> = {}
  ): EsqlConversionData['esAggsIdMap'][string] => [
    {
      id,
      label,
      operationType: (overrides.operationType as string) ?? 'count',
      sourceField: (overrides.sourceField as string) ?? 'records',
      dataType,
      interval: undefined as never,
      ...overrides,
    } as EsqlConversionData['esAggsIdMap'][string][number],
  ];

  const defaultConvertibleLayers: ConvertibleLayer[] = [
    createConvertibleLayer(
      `FROM test-index | WHERE @timestamp >= ?_tstart AND @timestamp <= ?_tend | STATS bucket_0_0 = COUNT(*) BY @timestamp = BUCKET(@timestamp, 30 minutes)`,
      {
        bucket_0_0: createColumnMapping('col2', 'Count of records', 'number'),
        '@timestamp': createColumnMapping('col1', '@timestamp', 'date', {
          operationType: 'date_histogram',
          sourceField: '@timestamp',
          interval: 1800000,
        }),
      }
    ),
  ];

  beforeEach(() => jest.clearAllMocks());

  it('returns undefined when layersToConvert is empty', () => {
    expect(
      convertFormBasedToTextBasedLayer({
        layersToConvert: [],
        attributes: mockAttributes,
        visualizationState: mockVisualizationState,
        datasourceStates: mockDatasourceStates,
        framePublicAPI: createFrameAPI(),
      })
    ).toBeUndefined();
  });

  it('returns undefined when formBased state is missing', () => {
    expect(
      convertFormBasedToTextBasedLayer({
        layersToConvert: defaultConvertibleLayers,
        attributes: mockAttributes,
        visualizationState: mockVisualizationState,
        datasourceStates: {},
        framePublicAPI: createFrameAPI(),
      })
    ).toBeUndefined();
  });

  it('returns undefined when layer ID does not exist', () => {
    const nonExistentLayer = createConvertibleLayer('FROM test-index | STATS count = COUNT(*)', {});
    nonExistentLayer.id = 'non-existent-layer';
    expect(
      convertFormBasedToTextBasedLayer({
        layersToConvert: [nonExistentLayer],
        attributes: mockAttributes,
        visualizationState: mockVisualizationState,
        datasourceStates: mockDatasourceStates,
        framePublicAPI: createFrameAPI(),
      })
    ).toBeUndefined();
  });

  it('converts a form-based layer to text-based successfully', () => {
    const result = convertFormBasedToTextBasedLayer({
      layersToConvert: defaultConvertibleLayers,
      attributes: mockAttributes,
      visualizationState: mockVisualizationState,
      datasourceStates: mockDatasourceStates,
      framePublicAPI: createFrameAPI(),
    });

    expect(result).toBeDefined();
    expect(result?.state.datasourceStates.textBased).toBeDefined();
    // Chart-scoped KQL/Lucene is inlined into layer ES|QL before conversion; clear the slot
    expect(result?.state.query).toEqual({ query: '', language: 'kuery' });
    const convertedLayers = Object.values(
      (result?.state.datasourceStates.textBased as TextBasedPersistedState).layers
    );
    // Layer queries are stored pretty-printed with line-wrapping
    expect(convertedLayers[0]?.query).toEqual({
      esql: esql(defaultConvertibleLayers[0].query).print('wrapping'),
    });
  });

  it('keeps ignoring global filters on the converted layer', () => {
    const formBasedState = {
      ...mockFormBasedState,
      layers: { [layerId]: { ...mockFormBasedLayer, ignoreGlobalFilters: true } },
    } as unknown as FormBasedPrivateState;

    const result = convertFormBasedToTextBasedLayer({
      layersToConvert: defaultConvertibleLayers,
      attributes: mockAttributes,
      visualizationState: mockVisualizationState,
      datasourceStates: { formBased: { state: formBasedState, isLoading: false } },
      framePublicAPI: createFrameAPI(),
    });

    const [convertedLayer] = Object.values(
      (result?.state.datasourceStates.textBased as TextBasedPersistedState).layers
    );
    expect(convertedLayer.ignoreGlobalFilters).toBe(true);
  });

  it('clears the chart-scoped query and panel filter pills after conversion', () => {
    const panelFilters = [
      {
        meta: { index: 'test-index-pattern', key: 'host.name', type: 'phrase', disabled: false },
        query: { match_phrase: { 'host.name': 'web-1' } },
      },
      // Disabled pills never applied, so they are dropped too
      {
        meta: { index: 'test-index-pattern', key: 'host.name', type: 'phrase', disabled: true },
        query: { match_phrase: { 'host.name': 'web-2' } },
      },
    ];
    const attributesWithPanelQuery = {
      ...mockAttributes,
      state: {
        ...mockAttributes.state,
        query: { query: 'host.name : "web-1"', language: 'kuery' },
        filters: panelFilters,
      },
    } as TypedLensSerializedState['attributes'];
    const injectedQuery = defaultConvertibleLayers[0].query.replace(
      'FROM test-index',
      'FROM test-index\n| WHERE (KQL("""host.name : "web-1"""")) AND (`host.name` : "web-1")'
    );
    const layersWithInjectedQuery = [
      createConvertibleLayer(injectedQuery, defaultConvertibleLayers[0].conversionData.esAggsIdMap),
    ];

    const result = convertFormBasedToTextBasedLayer({
      layersToConvert: layersWithInjectedQuery,
      attributes: attributesWithPanelQuery,
      visualizationState: mockVisualizationState,
      datasourceStates: mockDatasourceStates,
      framePublicAPI: createFrameAPI(),
    });

    expect(result?.state.query).toEqual({ query: '', language: 'kuery' });
    // The query and pills are inlined into the ES|QL, which an ES|QL chart shows and edits
    expect(result?.state.filters).toEqual([]);
    const convertedLayers = Object.values(
      (result?.state.datasourceStates.textBased as TextBasedPersistedState).layers
    );
    expect(convertedLayers[0]?.query?.esql).toContain('WHERE KQL(');
  });

  it('preserves non-convertible annotation layers in the form-based datasource', () => {
    const annotationLayerId = 'annotation-layer';
    const annotationLayer = {
      ...mockFormBasedLayer,
      columnOrder: ['annotation-col'],
      columns: {
        'annotation-col': {
          operationType: 'count',
          sourceField: 'records',
          label: 'Annotation',
          dataType: 'number',
          isBucketed: false,
          scale: 'ratio',
        },
      },
    };
    const formBasedState = {
      ...mockFormBasedState,
      layers: {
        [layerId]: mockFormBasedLayer,
        [annotationLayerId]: annotationLayer,
      },
    } as unknown as FormBasedPrivateState;
    const datasourceStates: DatasourceStates = {
      formBased: { state: formBasedState, isLoading: false },
    };
    const attributes = {
      ...mockAttributes,
      state: {
        ...mockAttributes.state,
        datasourceStates: { formBased: formBasedState },
      },
    } as TypedLensSerializedState['attributes'];
    const annotationConversion: ConvertibleLayer = {
      id: annotationLayerId,
      icon: 'layers',
      name: 'Annotation layer',
      type: 'annotations',
      query: '',
      isConvertibleToEsql: false,
      conversionData: { esAggsIdMap: {}, partialRows: false },
    };

    const result = convertFormBasedToTextBasedLayer({
      layersToConvert: [...defaultConvertibleLayers, annotationConversion],
      attributes,
      visualizationState: mockVisualizationState,
      datasourceStates,
      framePublicAPI: createFrameAPI(),
    });

    expect(result?.state.datasourceStates.textBased?.layers).toHaveProperty(layerId);
    expect(result?.state.datasourceStates.formBased?.layers).toEqual({
      [annotationLayerId]: annotationLayer,
    });
  });

  it('returns undefined instead of parsing an empty query for non-convertible layers', () => {
    const annotationConversion: ConvertibleLayer = {
      id: 'annotation-layer',
      icon: 'layers',
      name: 'Annotation layer',
      type: 'annotations',
      query: '',
      isConvertibleToEsql: false,
      conversionData: { esAggsIdMap: {}, partialRows: false },
    };

    expect(
      convertFormBasedToTextBasedLayer({
        layersToConvert: [annotationConversion],
        attributes: mockAttributes,
        visualizationState: mockVisualizationState,
        datasourceStates: mockDatasourceStates,
        framePublicAPI: createFrameAPI(),
      })
    ).toBeUndefined();
  });

  it('preserves original column IDs in visualization state', () => {
    const result = convertFormBasedToTextBasedLayer({
      layersToConvert: defaultConvertibleLayers,
      attributes: mockAttributes,
      visualizationState: mockVisualizationState,
      datasourceStates: mockDatasourceStates,
      framePublicAPI: createFrameAPI(),
    });

    expect(result?.state.visualization).toEqual(mockVisualizationState);
    // columnOrder is buckets then metrics; esAggsIdMap insertion is metrics-first.
    expect(result?.state.datasourceStates.textBased?.layers[layerId]?.columns).toEqual([
      {
        columnId: 'col1',
        customLabel: true,
        fieldName: '@timestamp',
        label: '@timestamp',
        meta: { type: 'date' },
        params: { dropPartials: false },
      },
      {
        columnId: 'col2',
        customLabel: true,
        fieldName: 'bucket_0_0',
        label: 'Count of records',
        meta: { type: 'number' },
        inMetricDimension: true,
      },
    ]);
  });

  it('orders columns by form-based columnOrder and marks metrics with inMetricDimension', () => {
    // Mirrors a datatable suggestion: one terms row + several metrics. esAggsIdMap is
    // deliberately metrics-first (production insertion order) while columnOrder is rows-first.
    const datatableLayer = {
      indexPatternId: 'test-index-pattern',
      columnOrder: ['row1', 'metric1', 'metric2', 'metric3', 'metric4'],
      columns: {
        row1: {
          operationType: 'terms',
          sourceField: 'extension.keyword',
          label: 'Top values of extension.keyword',
          dataType: 'string',
          isBucketed: true,
          scale: 'ordinal',
          params: { size: 9, orderBy: { type: 'alphabetical' }, orderDirection: 'asc' },
        },
        metric1: {
          operationType: 'average',
          sourceField: 'bytes',
          label: 'Average of bytes',
          dataType: 'number',
          isBucketed: false,
          scale: 'ratio',
        },
        metric2: {
          operationType: 'max',
          sourceField: 'bytes',
          label: 'Maximum of bytes',
          dataType: 'number',
          isBucketed: false,
          scale: 'ratio',
        },
        metric3: {
          operationType: 'max',
          sourceField: 'machine.ram',
          label: 'Maximum of machine.ram',
          dataType: 'number',
          isBucketed: false,
          scale: 'ratio',
        },
        metric4: {
          operationType: 'percentile',
          sourceField: 'bytes',
          label: 'Percentile of bytes',
          dataType: 'number',
          isBucketed: false,
          scale: 'ratio',
          params: { percentile: 95 },
        },
      },
    };
    const datatableState = {
      layers: { [layerId]: datatableLayer },
      currentIndexPatternId: 'test-index-pattern',
    } as unknown as FormBasedPrivateState;

    const result = convertFormBasedToTextBasedLayer({
      layersToConvert: [
        createConvertibleLayer(
          'FROM test-index | STATS AVG(bytes), MAX(bytes), MAX(`machine.ram`), PERCENTILE(bytes, 95) BY extension.keyword | LIMIT 9',
          {
            'AVG(bytes)': createColumnMapping('metric1', 'Average of bytes', 'number', {
              operationType: 'average',
              sourceField: 'bytes',
            }),
            'MAX(bytes)': createColumnMapping('metric2', 'Maximum of bytes', 'number', {
              operationType: 'max',
              sourceField: 'bytes',
            }),
            'MAX(`machine.ram`)': createColumnMapping(
              'metric3',
              'Maximum of machine.ram',
              'number',
              {
                operationType: 'max',
                sourceField: 'machine.ram',
              }
            ),
            'PERCENTILE(bytes, 95)': createColumnMapping(
              'metric4',
              'Percentile of bytes',
              'number',
              {
                operationType: 'percentile',
                sourceField: 'bytes',
              }
            ),
            'extension.keyword': createColumnMapping(
              'row1',
              'Top values of extension.keyword',
              'string',
              {
                operationType: 'terms',
                sourceField: 'extension.keyword',
              }
            ),
          }
        ),
      ],
      attributes: mockAttributes,
      visualizationState: {
        layerId,
        layerType: 'data',
        columns: [
          { columnId: 'row1' },
          { columnId: 'metric1' },
          { columnId: 'metric2' },
          { columnId: 'metric3' },
          { columnId: 'metric4' },
        ],
      },
      datasourceStates: { formBased: { state: datatableState, isLoading: false } },
      framePublicAPI: createFrameAPI(),
    });

    const columns = result?.state.datasourceStates.textBased?.layers[layerId]?.columns;
    expect(columns?.map((c) => c.columnId)).toEqual([
      'row1',
      'metric1',
      'metric2',
      'metric3',
      'metric4',
    ]);
    expect(columns?.map((c) => c.fieldName)).toEqual([
      'extension.keyword',
      'AVG(bytes)',
      'MAX(bytes)',
      'MAX(`machine.ram`)',
      'PERCENTILE(bytes, 95)',
    ]);
    expect(columns?.[0]).not.toHaveProperty('inMetricDimension');
    expect(columns?.slice(1).every((c) => c.inMetricDimension === true)).toBe(true);
  });

  it('appends esAggsIdMap columns missing from columnOrder', () => {
    // Stale/incomplete order: orphan metric is in the map + columns, but not columnOrder.
    const layer = {
      indexPatternId: 'test-index-pattern',
      columnOrder: ['row1', 'metric1'],
      columns: {
        row1: {
          operationType: 'terms',
          sourceField: 'extension.keyword',
          label: 'Top values of extension.keyword',
          dataType: 'string',
          isBucketed: true,
          scale: 'ordinal',
          params: { size: 9, orderBy: { type: 'alphabetical' }, orderDirection: 'asc' },
        },
        metric1: {
          operationType: 'average',
          sourceField: 'bytes',
          label: 'Average of bytes',
          dataType: 'number',
          isBucketed: false,
          scale: 'ratio',
        },
        orphanMetric: {
          operationType: 'max',
          sourceField: 'bytes',
          label: 'Maximum of bytes',
          dataType: 'number',
          isBucketed: false,
          scale: 'ratio',
        },
      },
    };

    const result = convertFormBasedToTextBasedLayer({
      layersToConvert: [
        createConvertibleLayer(
          'FROM test-index | STATS AVG(bytes), MAX(bytes) BY extension.keyword',
          {
            'AVG(bytes)': createColumnMapping('metric1', 'Average of bytes', 'number', {
              operationType: 'average',
              sourceField: 'bytes',
            }),
            'MAX(bytes)': createColumnMapping('orphanMetric', 'Maximum of bytes', 'number', {
              operationType: 'max',
              sourceField: 'bytes',
            }),
            'extension.keyword': createColumnMapping(
              'row1',
              'Top values of extension.keyword',
              'string',
              {
                operationType: 'terms',
                sourceField: 'extension.keyword',
              }
            ),
          }
        ),
      ],
      attributes: mockAttributes,
      visualizationState: {
        layerId,
        layerType: 'data',
        columns: [{ columnId: 'row1' }, { columnId: 'metric1' }, { columnId: 'orphanMetric' }],
      },
      datasourceStates: {
        formBased: {
          state: {
            layers: { [layerId]: layer },
            currentIndexPatternId: 'test-index-pattern',
          } as unknown as FormBasedPrivateState,
          isLoading: false,
        },
      },
      framePublicAPI: createFrameAPI(),
    });

    expect(
      result?.state.datasourceStates.textBased?.layers[layerId]?.columns.map((c) => c.columnId)
    ).toEqual(['row1', 'metric1', 'orphanMetric']);
  });

  it('creates one column per original column when several share one ES|QL column', () => {
    // A primary and a secondary metric that are both "Average of bytes" collapse to a single
    // ES|QL column, but each Lens dimension still needs its own column to reference.
    const duplicateMetricColumn = {
      operationType: 'average',
      sourceField: 'bytes',
      label: 'Average of bytes',
      dataType: 'number',
      isBucketed: false,
      scale: 'ratio',
    };
    const duplicateMetricState = {
      layers: {
        [layerId]: {
          indexPatternId: 'test-index-pattern',
          columnOrder: ['col1', 'col2'],
          columns: { col1: duplicateMetricColumn, col2: duplicateMetricColumn },
        },
      },
      currentIndexPatternId: 'test-index-pattern',
    } as unknown as FormBasedPrivateState;

    const result = convertFormBasedToTextBasedLayer({
      layersToConvert: [
        createConvertibleLayer('FROM test-index | STATS AVG(bytes)', {
          'AVG(bytes)': [
            ...createColumnMapping('col1', 'Primary', 'number', {
              operationType: 'average',
              sourceField: 'bytes',
              customLabel: true,
            }),
            ...createColumnMapping('col2', 'Secondary', 'number', {
              operationType: 'average',
              sourceField: 'bytes',
              customLabel: true,
            }),
          ],
        }),
      ],
      attributes: mockAttributes,
      visualizationState: { layerId, layerType: 'data', metricAccessor: 'col1' },
      datasourceStates: { formBased: { state: duplicateMetricState, isLoading: false } },
      framePublicAPI: createFrameAPI(),
    });

    expect(result?.state.datasourceStates.textBased?.layers[layerId]?.columns).toEqual([
      {
        columnId: 'col1',
        customLabel: true,
        fieldName: 'AVG(bytes)',
        label: 'Primary',
        meta: { type: 'number' },
        inMetricDimension: true,
      },
      {
        columnId: 'col2',
        customLabel: true,
        fieldName: 'AVG(bytes)',
        label: 'Secondary',
        meta: { type: 'number' },
        inMetricDimension: true,
      },
    ]);
  });

  it('works with visualization states without layers array', () => {
    const metricVisualizationState = { layerId, layerType: 'data', accessor: 'col2' };
    const result = convertFormBasedToTextBasedLayer({
      layersToConvert: defaultConvertibleLayers,
      attributes: mockAttributes,
      visualizationState: metricVisualizationState,
      datasourceStates: mockDatasourceStates,
      framePublicAPI: createFrameAPI(),
    });

    expect(result?.state.visualization).toEqual(metricVisualizationState);
    expect(
      result?.state.datasourceStates.textBased?.layers[layerId]?.columns?.map((c) => c.columnId)
    ).toEqual(['col1', 'col2']);
  });

  describe('column properties preservation', () => {
    const createDatasourceStatesWithColumnFormat = (format: { id: string; params?: object }) => {
      const formBasedLayerWithFormat = {
        ...mockFormBasedLayer,
        columns: {
          ...mockFormBasedLayer.columns,
          col2: {
            ...mockFormBasedLayer.columns.col2,
            params: { format },
          },
        },
      } as typeof mockFormBasedLayer;
      const formBasedStateWithFormat = {
        ...mockFormBasedState,
        layers: { [layerId]: formBasedLayerWithFormat },
      } as FormBasedPrivateState;
      return { formBased: { state: formBasedStateWithFormat, isLoading: false } };
    };

    it.each([
      ['custom labels', { customLabel: true }, { customLabel: true }, mockDatasourceStates],
      [
        'format',
        {
          format: { id: 'bytes', params: { decimals: 2 } },
        },
        {
          params: { format: { id: 'bytes', params: { decimals: 2 } } },
          label: 'Count of records',
        },
        createDatasourceStatesWithColumnFormat({ id: 'bytes', params: { decimals: 2 } }),
      ],
      [
        'custom label and format',
        {
          customLabel: true,
          format: { id: 'bytes', params: { decimals: 1 } },
        },
        {
          customLabel: true,
          params: {
            format: { id: 'bytes', params: { decimals: 1 } },
          },
          label: 'My Label',
        },
        createDatasourceStatesWithColumnFormat({ id: 'bytes', params: { decimals: 1 } }),
      ],
    ])('preserves %s', (_, inputOverrides, expectedOverrides, datasourceStates) => {
      const layers = [
        createConvertibleLayer('FROM test-index | STATS my_count = COUNT(*)', {
          my_count: createColumnMapping('col2', 'My Label', 'number', inputOverrides),
        }),
      ];

      const result = convertFormBasedToTextBasedLayer({
        layersToConvert: layers,
        attributes: mockAttributes,
        visualizationState: mockVisualizationState,
        datasourceStates,
        framePublicAPI: createFrameAPI(),
      });

      expect(result?.state.datasourceStates.textBased?.layers[layerId]?.columns?.[0]).toEqual({
        columnId: 'col2',
        customLabel: true,
        fieldName: 'my_count',
        label: 'My Label',
        meta: { type: 'number' },
        inMetricDimension: true,
        ...expectedOverrides,
      });
    });

    it('does not set format on text-based column when user did not set format on form-based column', () => {
      const layers = [
        createConvertibleLayer('FROM test-index | STATS my_count = COUNT(*)', {
          my_count: createColumnMapping('col2', 'Count', 'number', {
            format: { id: 'bytes', params: {} },
          }),
        }),
      ];
      // mockFormBasedState has col2 without params.format, so user never set format

      const result = convertFormBasedToTextBasedLayer({
        layersToConvert: layers,
        attributes: mockAttributes,
        visualizationState: mockVisualizationState,
        datasourceStates: mockDatasourceStates,
        framePublicAPI: createFrameAPI(),
      });

      const column = result?.state.datasourceStates.textBased?.layers[layerId]?.columns?.find(
        (c) => c.columnId === 'col2'
      );
      expect(column).not.toHaveProperty('params');
      expect(column?.inMetricDimension).toBe(true);
    });

    it('does not include params when format is undefined', () => {
      const layers = [
        createConvertibleLayer('FROM test-index | STATS my_count = COUNT(*)', {
          my_count: createColumnMapping('col2', 'Count', 'number'),
        }),
      ];

      const result = convertFormBasedToTextBasedLayer({
        layersToConvert: layers,
        attributes: mockAttributes,
        visualizationState: mockVisualizationState,
        datasourceStates: mockDatasourceStates,
        framePublicAPI: createFrameAPI(),
      });

      const column = result?.state.datasourceStates.textBased?.layers[layerId]?.columns?.find(
        (c) => c.columnId === 'col2'
      );
      expect(column).not.toHaveProperty('params');
      expect(column?.inMetricDimension).toBe(true);
    });
  });

  describe('drop partial buckets', () => {
    const getDateHistogramColumn = (
      dropPartials: boolean | undefined,
      datasourceStates: DatasourceStates = mockDatasourceStates
    ) => {
      const layers = [
        createConvertibleLayer(
          `FROM test-index | WHERE @timestamp >= ?_tstart AND @timestamp <= ?_tend | STATS bucket_0_0 = COUNT(*) BY @timestamp = BUCKET(@timestamp, 30 minutes)`,
          {
            bucket_0_0: createColumnMapping('col2', 'Count of records', 'number'),
            '@timestamp': createColumnMapping('col1', '@timestamp', 'date', {
              operationType: 'date_histogram',
              sourceField: '@timestamp',
              interval: 1800000,
              ...(dropPartials !== undefined ? { dropPartials } : {}),
            }),
          }
        ),
      ];

      const result = convertFormBasedToTextBasedLayer({
        layersToConvert: layers,
        attributes: mockAttributes,
        visualizationState: mockVisualizationState,
        datasourceStates,
        framePublicAPI: createFrameAPI(),
      });

      return result?.state.datasourceStates.textBased?.layers[layerId]?.columns?.find(
        (column) => column.columnId === 'col1'
      );
    };

    it('explicitly keeps partial buckets when the form-based column does not drop them', () => {
      expect(getDateHistogramColumn(false)?.params).toEqual({ dropPartials: false });
    });

    it('explicitly keeps partial buckets when the form-based column has no drop partials setting', () => {
      expect(getDateHistogramColumn(undefined)?.params).toEqual({ dropPartials: false });
    });

    it('preserves drop partial buckets when the form-based column drops them', () => {
      expect(getDateHistogramColumn(true)?.params).toEqual({ dropPartials: true });
    });

    it('keeps the user format alongside drop partials', () => {
      const formBasedLayerWithFormat = {
        ...mockFormBasedLayer,
        columns: {
          ...mockFormBasedLayer.columns,
          col1: {
            ...mockFormBasedLayer.columns.col1,
            params: { interval: 'auto', format: { id: 'date', params: { pattern: 'YYYY' } } },
          },
        },
      } as typeof mockFormBasedLayer;
      const datasourceStates: DatasourceStates = {
        formBased: {
          state: {
            ...mockFormBasedState,
            layers: { [layerId]: formBasedLayerWithFormat },
          } as FormBasedPrivateState,
          isLoading: false,
        },
      };
      const layers = [
        createConvertibleLayer(
          `FROM test-index | STATS bucket_0_0 = COUNT(*) BY @timestamp = BUCKET(@timestamp, 30 minutes)`,
          {
            bucket_0_0: createColumnMapping('col2', 'Count of records', 'number'),
            '@timestamp': createColumnMapping('col1', '@timestamp', 'date', {
              operationType: 'date_histogram',
              sourceField: '@timestamp',
              interval: 1800000,
              dropPartials: false,
              format: { id: 'date', params: { pattern: 'YYYY' } },
            }),
          }
        ),
      ];

      const result = convertFormBasedToTextBasedLayer({
        layersToConvert: layers,
        attributes: mockAttributes,
        visualizationState: mockVisualizationState,
        datasourceStates,
        framePublicAPI: createFrameAPI(),
      });

      const column = result?.state.datasourceStates.textBased?.layers[layerId]?.columns?.find(
        (col) => col.columnId === 'col1'
      );
      expect(column?.params).toEqual({
        format: { id: 'date', params: { pattern: 'YYYY' } },
        dropPartials: false,
      });
    });
  });
});
