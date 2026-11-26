/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import type { IStorageWrapper } from '@kbn/kibana-utils-plugin/public';
import type { Datatable } from '@kbn/expressions-plugin/public';
import { expressionsPluginMock } from '@kbn/expressions-plugin/public/mocks';
import type {
  TextBasedPersistedState,
  TextBasedPrivateState,
  DatasourcePublicAPI,
  Datasource,
  FramePublicAPI,
} from '@kbn/lens-common';
import { LENS_METRIC_GROUP_ID } from '@kbn/lens-common';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import { getTextBasedDatasource } from './text_based_languages';
import { generateId } from '../../id_generator';
jest.mock('../../id_generator');

const fieldsOne = [
  {
    name: 'timestamp',
    displayName: 'timestampLabel',
    type: 'date',
    aggregatable: true,
    searchable: true,
  },
  {
    name: 'start_date',
    displayName: 'start_date',
    type: 'date',
    aggregatable: true,
    searchable: true,
  },
  {
    name: 'bytes',
    displayName: 'bytes',
    type: 'number',
    aggregatable: true,
    searchable: true,
  },
  {
    name: 'memory',
    displayName: 'memory',
    type: 'number',
    aggregatable: true,
    searchable: true,
  },
  {
    name: 'source',
    displayName: 'source',
    type: 'string',
    aggregatable: true,
    searchable: true,
  },
  {
    name: 'dest',
    displayName: 'dest',
    type: 'string',
    aggregatable: true,
    searchable: true,
  },
];

const expectedIndexPatterns = {
  1: {
    id: '1',
    title: 'foo',
    timeFieldName: 'timestamp',
    hasRestrictions: false,
    fields: fieldsOne,
    getFieldByName: jest.fn(),
    getFormatterForField: jest.fn(),
    spec: {},
    isPersisted: true,
  },
};

const indexPatterns = expectedIndexPatterns;
const dateRange = {
  fromDate: '2022-03-17T08:25:00.000Z',
  toDate: '2022-04-17T08:25:00.000Z',
};

const queryBaseState: TextBasedPrivateState = {
  layers: {
    a: {
      columns: [
        {
          columnId: 'a',
          fieldName: 'Test 1',
          meta: {
            type: 'number',
          },
        },
        {
          columnId: 'b',
          fieldName: 'Test 2',
          meta: {
            type: 'number',
          },
        },
      ],
      query: { esql: 'FROM foo' },
      index: '1',
    },
  },
  indexPatternRefs: [
    { id: '1', title: 'foo' },
    { id: '2', title: 'my-fake-restricted-pattern' },
    { id: '3', title: 'my-compatible-pattern' },
  ],
};

describe('Textbased Data Source', () => {
  let baseState: TextBasedPrivateState;
  let TextBasedDatasource: Datasource<TextBasedPrivateState, TextBasedPersistedState>;

  beforeEach(() => {
    TextBasedDatasource = getTextBasedDatasource({
      storage: {} as IStorageWrapper,
      core: coreMock.createStart(),
      data: dataPluginMock.createStartContract(),
      dataViews: dataViewPluginMocks.createStartContract(),
      expressions: expressionsPluginMock.createStartContract(),
    });

    baseState = {
      layers: {
        a: {
          columns: [
            {
              columnId: 'col1',
              fieldName: 'Test 1',
              meta: {
                type: 'number',
              },
            },
          ],
          index: 'foo',
          query: { esql: 'FROM foo' },
        },
      },
    } as unknown as TextBasedPrivateState;
  });

  describe('#isEqual', () => {
    const mockState = {
      layers: {
        a: {
          columns: [
            {
              columnId: 'a',
              fieldName: 'Foo',
              meta: {
                type: 'number',
              },
            },
            {
              columnId: 'b',
              fieldName: 'Foo',
              meta: {
                type: 'number',
              },
            },
          ],
          index: 'foo',
        },
      },
    } as unknown as TextBasedPrivateState;

    it('should return true comparing same state', () => {
      const isEqual = TextBasedDatasource.isEqual(mockState, [], { ...mockState }, []);

      expect(isEqual).toBe(true);
    });

    it('should ignore undefined initialContext property', () => {
      const isEqual = TextBasedDatasource.isEqual(
        mockState,
        [],
        {
          ...mockState,
          initialContext: undefined,
        },
        []
      );

      expect(isEqual).toBe(true);
    });
  });

  describe('uniqueLabels', () => {
    it('appends a suffix to duplicates', () => {
      const map = TextBasedDatasource.uniqueLabels(
        {
          layers: {
            a: {
              columns: [
                {
                  columnId: 'a',
                  fieldName: 'Foo',
                  meta: {
                    type: 'number',
                  },
                },
                {
                  columnId: 'b',
                  fieldName: 'Foo',
                  meta: {
                    type: 'number',
                  },
                },
              ],
              index: 'foo',
            },
          },
        } as unknown as TextBasedPrivateState,
        {}
      );

      expect(map).toMatchInlineSnapshot(`
        Object {
          "a": "Foo",
          "b": "Foo [1]",
        }
      `);
    });

    it('uses label when customLabel is true', () => {
      const map = TextBasedDatasource.uniqueLabels(
        {
          layers: {
            a: {
              columns: [
                {
                  columnId: 'a',
                  fieldName: 'bucket_0_0',
                  label: 'Avg',
                  customLabel: true,
                  meta: {
                    type: 'number',
                  },
                },
                {
                  columnId: 'b',
                  fieldName: 'bucket_1_1',
                  label: 'Sum',
                  customLabel: true,
                  meta: {
                    type: 'number',
                  },
                },
              ],
              index: 'foo',
            },
          },
        } as unknown as TextBasedPrivateState,
        {}
      );

      expect(map).toMatchInlineSnapshot(`
        Object {
          "a": "Avg",
          "b": "Sum",
        }
      `);
    });

    it('uses fieldName when customLabel is false even if label differs', () => {
      const map = TextBasedDatasource.uniqueLabels(
        {
          layers: {
            a: {
              columns: [
                {
                  columnId: 'a',
                  fieldName: 'AVG(bytes)',
                  label: 'count',
                  customLabel: false,
                  meta: {
                    type: 'number',
                  },
                },
              ],
              index: 'foo',
            },
          },
        } as unknown as TextBasedPrivateState,
        {}
      );

      expect(map).toMatchInlineSnapshot(`
        Object {
          "a": "AVG(bytes)",
        }
      `);
    });

    it('falls back to fieldName when label is not present', () => {
      const map = TextBasedDatasource.uniqueLabels(
        {
          layers: {
            a: {
              columns: [
                {
                  columnId: 'a',
                  fieldName: 'bucket_0_0',
                  meta: {
                    type: 'number',
                  },
                },
                {
                  columnId: 'b',
                  fieldName: 'bucket_1_1',
                  label: 'Sum',
                  customLabel: true,
                  meta: {
                    type: 'number',
                  },
                },
              ],
              index: 'foo',
            },
          },
        } as unknown as TextBasedPrivateState,
        {}
      );

      expect(map).toMatchInlineSnapshot(`
        Object {
          "a": "bucket_0_0",
          "b": "Sum",
        }
      `);
    });
  });

  describe('#getPersistedState', () => {
    it('should persist from saved state', async () => {
      expect(TextBasedDatasource.getPersistableState(baseState)).toEqual({
        state: {
          layers: baseState.layers,
        },
        references: [
          { name: 'textBasedLanguages-datasource-layer-a', type: 'index-pattern', id: 'foo' },
        ],
      });
    });
  });

  describe('#getSelectedFields', () => {
    it('should return the fields used per layer', async () => {
      expect(TextBasedDatasource?.getSelectedFields?.(baseState)).toEqual(['Test 1']);
    });

    it('should return empty array for empty layers', async () => {
      const state = {
        ...baseState,
        layers: {},
      };
      expect(TextBasedDatasource?.getSelectedFields?.(state)).toEqual([]);
    });
  });

  describe('#getDropProps', () => {
    it('should return undefined if source is not present', () => {
      const props = {
        target: {
          layerId: 'a',
          groupId: 'groupId',
          columnId: 'col1',
          filterOperations: jest.fn(),
        },
        state: baseState,
        indexPatterns,
      };
      expect(TextBasedDatasource.getDropProps(props)).toBeUndefined();
    });

    it('should return undefined if target group not allows non numeric fields', () => {
      const newState = {
        ...baseState,
        layers: {
          a: {
            columns: [],
            query: { esql: 'FROM foo' },
            index: 'foo',
          },
        },
      } as unknown as TextBasedPrivateState;
      const props = {
        target: {
          layerId: 'a',
          groupId: 'groupId',
          columnId: 'col1',
          filterOperations: jest.fn(),
          isMetricDimension: true,
        },
        source: {
          id: 'col1',
          field: 'Test 1',
          humanData: {
            label: 'Test 1',
          },
        },
        state: newState,
        indexPatterns,
      };
      expect(TextBasedDatasource.getDropProps(props)).toBeUndefined();
    });
  });

  describe('#syncColumns', () => {
    it('keeps breakdown fields in BY when creating a trendline query from ES|QL without STATS', () => {
      // The outcome of this is a bit of a useless config, but it's a real world
      // edge case you can end up with like this:
      // - If you start with just `FROM kibana_sample_data_logs` the panel will
      //   be a table and some fields as metrics, among them `@timestamp`.
      // - If you then switch from table to metric, you'll end up with
      //   metric `bytes` and `@timestamp` as the breakdown field.
      // - In earlier iterations of the trendline feature, then enabling the
      //   trendline would crash the panel because the query and generated
      //   columns were not in sync.
      //
      // This test ensures that the trendline query is generated correctly and
      // that the breakdown field is preserved in the BY clause.

      const state = {
        layers: {
          main: {
            columns: [
              {
                columnId: 'metric-accessor',
                fieldName: 'bytes',
                meta: { type: 'number' },
              },
              {
                columnId: 'breakdown-accessor',
                fieldName: '@timestamp',
                meta: { type: 'date' },
              },
            ],
            query: { esql: 'FROM kibana_sample_data_logs' },
            index: 'logs',
          },
          trendline: {
            columns: [],
            query: { esql: 'FROM kibana_sample_data_logs' },
            index: 'logs',
            timeField: '@timestamp',
          },
        },
      } as unknown as TextBasedPrivateState;

      const newState = TextBasedDatasource.syncColumns({
        state,
        links: [
          {
            from: {
              layerId: 'main',
              columnId: 'metric-accessor',
              groupId: LENS_METRIC_GROUP_ID.METRIC,
            },
            to: {
              layerId: 'trendline',
              columnId: 'trendline-metric-accessor',
              groupId: LENS_METRIC_GROUP_ID.TREND_METRIC,
            },
          },
          {
            from: {
              layerId: 'main',
              columnId: 'breakdown-accessor',
              groupId: LENS_METRIC_GROUP_ID.BREAKDOWN_BY,
            },
            to: {
              layerId: 'trendline',
              columnId: 'trendline-breakdown-accessor',
              groupId: LENS_METRIC_GROUP_ID.TREND_BREAKDOWN_BY,
            },
          },
        ],
        getDimensionGroups: jest.fn(),
        indexPatterns: {},
      });

      expect(newState.layers.trendline.query?.esql).toBe(
        'FROM kibana_sample_data_logs | STATS AVG(bytes) BY BUCKET(@timestamp, 100, ?_tstart, ?_tend)'
      );
      expect(
        newState.layers.trendline.columns.find(
          (column) => column.columnId === 'trendline-metric-accessor'
        )?.fieldName
      ).toBe('AVG(bytes)');
      expect(
        newState.layers.trendline.columns.some(
          (column) => column.columnId === 'trendline-breakdown-accessor'
        )
      ).toBe(false);
    });

    it('uses a dynamic TBUCKET alias for the trendline time column', () => {
      const query = 'TS metrics-* | STATS avg_cpu = AVG(cpu) BY `Over time` = TBUCKET(1 hour)';
      const state = {
        layers: {
          main: {
            columns: [
              {
                columnId: 'metric-accessor',
                fieldName: 'avg_cpu',
                meta: { type: 'number' },
              },
            ],
            query: { esql: query },
            index: 'metrics',
          },
          trendline: {
            columns: [
              {
                columnId: 'trendline-time-accessor',
                fieldName: 'BUCKET(@timestamp, 100, ?_tstart, ?_tend)',
                meta: { type: 'date' },
              },
            ],
            query: { esql: query },
            index: 'metrics',
            timeField: '@timestamp',
          },
        },
      } as unknown as TextBasedPrivateState;

      const newState = TextBasedDatasource.syncColumns({
        state,
        links: [
          {
            from: {
              layerId: 'main',
              columnId: 'metric-accessor',
              groupId: LENS_METRIC_GROUP_ID.METRIC,
            },
            to: {
              layerId: 'trendline',
              columnId: 'trendline-metric-accessor',
              groupId: LENS_METRIC_GROUP_ID.TREND_METRIC,
            },
          },
        ],
        getDimensionGroups: jest.fn(),
        indexPatterns: {},
      });

      expect(newState.layers.trendline.query?.esql).toBe(query);
      expect(
        newState.layers.trendline.columns.find(
          (column) => column.columnId === 'trendline-time-accessor'
        )?.fieldName
      ).toBe('Over time');
    });

    it('clears a working trendline when a changed filter also loses time identity', () => {
      const query =
        'FROM kibana_sample_data_logs | STATS avg_bytes = AVG(bytes) BY b = BUCKET(@timestamp, 1 hour)';
      const state: TextBasedPrivateState = {
        indexPatternRefs: [],
        layers: {
          main: {
            columns: [{ columnId: 'metric', fieldName: 'avg_bytes', meta: { type: 'number' } }],
            query: { esql: query },
            index: 'logs',
            timeField: '@timestamp',
          },
          trendline: {
            columns: [{ columnId: 'time', fieldName: 'b', meta: { type: 'date' } }],
            query: { esql: query },
            index: 'logs',
            timeField: '@timestamp',
          },
        },
      };
      const sync = (nextState: TextBasedPrivateState) =>
        TextBasedDatasource.syncColumns({
          state: nextState,
          links: [
            {
              from: { layerId: 'main', columnId: 'metric', groupId: LENS_METRIC_GROUP_ID.METRIC },
              to: {
                layerId: 'trendline',
                columnId: 'trend_metric',
                groupId: LENS_METRIC_GROUP_ID.TREND_METRIC,
              },
            },
          ],
          getDimensionGroups: jest.fn(),
          indexPatterns: {},
        });
      const working = sync(state);
      expect(working.layers.trendline.columns).not.toHaveLength(0);
      const changedQuery =
        query.replace('| STATS', '| WHERE bytes > 1000 | STATS') + ' | EVAL b = "asdf"';
      const result = sync({
        ...working,
        layers: {
          ...working.layers,
          main: { ...working.layers.main, query: { esql: changedQuery } },
        },
      });
      expect(result.layers.main.query?.esql).toBe(changedQuery);
      expect(result.layers.trendline.query).toBeUndefined();
      expect(result.layers.trendline.columns).toEqual([]);
      expect(
        TextBasedDatasource.toExpression(result, 'trendline', {}, dateRange, new Date())
      ).toBeNull();
    });

    it('rebuilds the trendline query from the main layer time field after an index switch', () => {
      const state = {
        layers: {
          main: {
            columns: [
              {
                columnId: 'metric-accessor',
                fieldName: 'avg_bytes',
                meta: { type: 'number' },
              },
            ],
            query: { esql: 'FROM logs-* | STATS avg_bytes = AVG(bytes)' },
            index: 'logs',
            timeField: '@timestamp',
          },
          trendline: {
            columns: [
              {
                columnId: 'trendline-time-accessor',
                fieldName: 'BUCKET(order_date, 75, ?_tstart, ?_tend)',
                meta: { type: 'date' },
              },
              {
                columnId: 'trendline-metric-accessor',
                fieldName: 'avg_bytes',
                meta: { type: 'number' },
              },
            ],
            query: {
              esql: 'FROM ecommerce | STATS avg_bytes = AVG(bytes) BY BUCKET(order_date, 75, ?_tstart, ?_tend)',
            },
            index: 'ecommerce',
            timeField: 'order_date',
          },
        },
      } as unknown as TextBasedPrivateState;

      const newState = TextBasedDatasource.syncColumns({
        state,
        links: [
          {
            from: {
              layerId: 'main',
              columnId: 'metric-accessor',
              groupId: LENS_METRIC_GROUP_ID.METRIC,
            },
            to: {
              layerId: 'trendline',
              columnId: 'trendline-metric-accessor',
              groupId: LENS_METRIC_GROUP_ID.TREND_METRIC,
            },
          },
        ],
        getDimensionGroups: jest.fn(),
        indexPatterns: {},
      });

      expect(newState.layers.trendline.timeField).toBe('@timestamp');
      expect(newState.layers.trendline.index).toBe('logs');
      expect(newState.layers.trendline.query?.esql).toContain('BUCKET(@timestamp');
      expect(newState.layers.trendline.query?.esql).not.toContain('order_date');
      expect(
        newState.layers.trendline.columns.find(
          (column) => column.columnId === 'trendline-time-accessor'
        )?.fieldName
      ).toContain('@timestamp');
    });
  });

  describe('#initializeDimension', () => {
    it('does not initialize query reference dimensions with static thresholds', () => {
      const state: TextBasedPrivateState = {
        indexPatternRefs: [],
        layers: { reference: { columns: [], query: { esql: 'FROM logs' } } },
      };
      const { initializeDimension } = TextBasedDatasource;
      if (!initializeDimension) throw new Error('Expected dimension initialization');
      const nextState = initializeDimension(
        state,
        'reference',
        {},
        {
          columnId: 'threshold',
          groupId: 'yReferenceLineLeft',
          visualizationGroups: [],
          staticValue: 42,
        }
      );
      expect(nextState).toBe(state);
      expect(nextState.layers.reference.columns).toEqual([]);
      expect(nextState.layers.reference.query).toEqual(state.layers.reference.query);
    });

    it('initializes the trendline time dimension from a TBUCKET alias', () => {
      const query = 'TS metrics-* | STATS avg_cpu = AVG(cpu) BY custom_time = TBUCKET(100)';
      const state = {
        layers: {
          trendline: {
            columns: [],
            query: { esql: query },
            index: 'metrics',
            timeField: '@timestamp',
          },
        },
      } as unknown as TextBasedPrivateState;

      const { initializeDimension } = TextBasedDatasource;
      if (!initializeDimension) {
        throw new Error('Expected text-based datasource to initialize dimensions');
      }

      const newState = initializeDimension(
        state,
        'trendline',
        {},
        {
          columnId: 'trendline-time-accessor',
          groupId: LENS_METRIC_GROUP_ID.TREND_TIME,
          visualizationGroups: [],
          autoTimeField: true,
        }
      );

      expect(newState.layers.trendline.query?.esql).toBe(query);
      expect(newState.layers.trendline.columns).toEqual([
        {
          columnId: 'trendline-time-accessor',
          fieldName: 'custom_time',
          meta: { type: 'date' },
        },
      ]);
    });
  });

  describe('#insertLayer', () => {
    it('should insert an empty layer into the previous state', () => {
      expect(TextBasedDatasource.insertLayer(baseState, 'newLayer')).toEqual({
        ...baseState,
        layers: {
          ...baseState.layers,
          newLayer: {
            index: 'foo',
            query: { esql: 'FROM foo' },
            columns: [],
          },
        },
      });
    });
  });

  describe('#removeLayer', () => {
    it('should remove a layer', () => {
      expect(TextBasedDatasource.removeLayer(baseState, 'a')).toEqual({
        removedLayerIds: ['a'],
        newState: {
          ...baseState,
          layers: {},
        },
      });
    });

    it('should not accumulate orphaned layers on repeated add/remove cycles', () => {
      // Simulate toggling a trendline on/off/on: each cycle adds a new layer
      // and removes the previous one. Removed layers must be fully deleted.
      const stateAfterFirstAdd: TextBasedPrivateState = {
        ...baseState,
        layers: {
          ...baseState.layers,
          trendline1: {
            columns: [{ columnId: 't1', fieldName: 'metric', meta: { type: 'number' } }],
            query: { esql: 'FROM foo' },
            index: 'foo',
          },
        },
      };

      // Remove the trendline layer
      const { newState: stateAfterRemove } = TextBasedDatasource.removeLayer(
        stateAfterFirstAdd,
        'trendline1'
      );

      // The removed layer should be completely gone, not just emptied
      expect(stateAfterRemove.layers).not.toHaveProperty('trendline1');
      expect(Object.keys(stateAfterRemove.layers)).toEqual(['a']);

      // Add a second trendline layer
      const stateAfterSecondAdd: TextBasedPrivateState = {
        ...stateAfterRemove,
        layers: {
          ...stateAfterRemove.layers,
          trendline2: {
            columns: [{ columnId: 't2', fieldName: 'metric', meta: { type: 'number' } }],
            query: { esql: 'FROM foo' },
            index: 'foo',
          },
        },
      };

      // Only the primary layer and the new trendline should exist
      expect(Object.keys(stateAfterSecondAdd.layers)).toEqual(['a', 'trendline2']);
    });
  });

  describe('#createEmptyLayer', () => {
    it('creates state with empty layers', () => {
      expect(TextBasedDatasource.createEmptyLayer('index-pattern-id')).toEqual({
        layers: {},
        indexPatternRefs: [],
      });
    });
  });

  describe('#getLayers', () => {
    it('should list the current layers', () => {
      expect(
        TextBasedDatasource.getLayers({
          layers: {
            a: {
              columns: [
                {
                  columnId: 'a',
                  fieldName: 'Test 1',
                  meta: {
                    type: 'number',
                  },
                },
                {
                  columnId: 'b',
                  fieldName: 'Test 2',
                  meta: {
                    type: 'number',
                  },
                },
              ],
              query: { esql: 'FROM foo' },
              index: 'foo',
            },
          },
        } as unknown as TextBasedPrivateState)
      ).toEqual(['a']);
    });
  });

  describe('#getDatasourceSuggestionsForVisualizeField', () => {
    (generateId as jest.Mock).mockReturnValue(`newid`);
    it('should create the correct layers', () => {
      const textBasedQueryColumns = [
        {
          id: 'bytes',
          name: 'bytes',
          meta: {
            type: 'number',
          },
        },
        {
          id: 'dest',
          name: 'dest',
          meta: {
            type: 'string',
          },
        },
      ];
      const state = {
        layers: {},
        initialContext: {
          textBasedColumns: textBasedQueryColumns,
          query: { esql: 'FROM "foo"' },
          dataViewSpec: {
            title: 'foo',
            id: '1',
            name: 'Foo',
          },
        },
      } as unknown as TextBasedPrivateState;
      const suggestions = TextBasedDatasource.getDatasourceSuggestionsForVisualizeField(
        state,
        '1',
        '',
        indexPatterns
      );
      expect(suggestions[0].state).toEqual({
        ...state,
        initialContext: undefined,
        indexPatternRefs: [
          {
            id: '1',
            timeField: undefined,
            title: 'foo',
          },
        ],
        layers: {
          newid: {
            columns: [
              {
                columnId: 'bytes',
                fieldName: 'bytes',
                customLabel: false,
                label: 'bytes',
                inMetricDimension: true,
                meta: {
                  type: 'number',
                },
              },
              {
                columnId: 'dest',
                fieldName: 'dest',
                customLabel: false,
                label: 'dest',
                meta: {
                  type: 'string',
                },
              },
            ],
            index: '1',
            query: {
              esql: 'FROM "foo"',
            },
          },
        },
      });

      expect(suggestions[0].table).toEqual({
        changeType: 'initial',
        columns: [
          {
            columnId: 'bytes',
            operation: {
              dataType: 'number',
              isBucketed: false,
              scale: 'ratio',
              label: 'bytes',
            },
          },
          {
            columnId: 'dest',
            operation: {
              dataType: 'string',
              isBucketed: true,
              scale: 'ordinal',
              label: 'dest',
            },
          },
        ],
        isMultiRow: false,
        layerId: 'newid',
        notAssignedMetrics: false,
      });
    });

    it('should not return suggestions if no query is given', () => {
      const state = {
        layers: {},
        initialContext: {
          textBasedColumns: [
            {
              id: 'bytes',
              name: 'bytes',
              meta: {
                type: 'number',
              },
            },
            {
              id: 'dest',
              name: 'dest',
              meta: {
                type: 'string',
              },
            },
          ],
          dataViewSpec: {
            title: 'foo',
            id: '1',
            name: 'Foo',
          },
        },
      } as unknown as TextBasedPrivateState;
      const suggestions = TextBasedDatasource.getDatasourceSuggestionsForVisualizeField(
        state,
        '1',
        '',
        indexPatterns
      );
      expect(suggestions).toEqual([]);
    });

    it('should return the correct suggestions if non numeric columns are given', () => {
      const textBasedQueryColumns = [
        {
          id: '@timestamp',
          name: '@timestamp',
          customLabel: false,
          label: '@timestamp',
          meta: {
            type: 'date',
          },
        },
        {
          id: 'dest',
          name: 'dest',
          customLabel: false,
          label: 'dest',
          meta: {
            type: 'string',
          },
        },
      ];
      const state = {
        layers: {},
        initialContext: {
          textBasedColumns: textBasedQueryColumns,
          query: { esql: 'from foo' },
          dataViewSpec: {
            title: 'foo',
            id: '1',
            name: 'Foo',
          },
        },
      } as unknown as TextBasedPrivateState;
      const suggestions = TextBasedDatasource.getDatasourceSuggestionsForVisualizeField(
        state,
        '1',
        '',
        indexPatterns
      );
      expect(suggestions[0].state).toEqual({
        ...state,
        initialContext: undefined,
        indexPatternRefs: [
          {
            id: '1',
            timeField: undefined,
            title: 'foo',
          },
        ],
        layers: {
          newid: {
            columns: [
              {
                columnId: '@timestamp',
                fieldName: '@timestamp',
                customLabel: false,
                label: '@timestamp',
                inMetricDimension: true,
                meta: {
                  type: 'date',
                },
              },
              {
                columnId: 'dest',
                fieldName: 'dest',
                customLabel: false,
                label: 'dest',
                inMetricDimension: true,
                meta: {
                  type: 'string',
                },
              },
            ],
            index: '1',
            query: {
              esql: 'from foo',
            },
          },
        },
      });

      expect(suggestions[0].table).toEqual({
        changeType: 'initial',
        columns: [
          {
            columnId: '@timestamp',
            operation: {
              dataType: 'date',
              isBucketed: true,
              scale: 'interval',
              label: '@timestamp',
            },
          },
          {
            columnId: 'dest',
            operation: {
              dataType: 'string',
              isBucketed: true,
              scale: 'ordinal',
              label: 'dest',
            },
          },
        ],
        isMultiRow: false,
        layerId: 'newid',
        notAssignedMetrics: true,
      });
    });
  });

  describe('#getUserMessages', () => {
    it('should use the results of getUserMessages directly when single layer', () => {
      const state = {
        layers: {
          a: {
            columns: [
              {
                columnId: 'a',
                fieldName: 'Test 1',
                meta: {
                  type: 'number',
                },
              },
              {
                columnId: 'b',
                fieldName: 'Test 2',
                meta: {
                  type: 'number',
                },
              },
            ],
            errors: [new Error('error 1'), new Error('error 2')],
            query: { esql: 'FROM foo' },
            index: 'foo',
          },
        },
      } as unknown as TextBasedPrivateState;
      expect(
        TextBasedDatasource.getUserMessages(state, {
          frame: { dataViews: indexPatterns } as unknown as FramePublicAPI,
          setState: () => {},
        })
      ).toMatchInlineSnapshot(`
        Array [
          Object {
            "displayLocations": Array [
              Object {
                "id": "visualization",
              },
              Object {
                "id": "textBasedLanguagesQueryInput",
              },
            ],
            "fixableInEditor": true,
            "longMessage": "error 1",
            "severity": "error",
            "shortMessage": "error 1",
            "uniqueId": "text_based_lang_error",
          },
          Object {
            "displayLocations": Array [
              Object {
                "id": "visualization",
              },
              Object {
                "id": "textBasedLanguagesQueryInput",
              },
            ],
            "fixableInEditor": true,
            "longMessage": "error 2",
            "severity": "error",
            "shortMessage": "error 2",
            "uniqueId": "text_based_lang_error",
          },
        ]
      `);
    });
  });

  describe('#isTimeBased', () => {
    it('should return true if timeField is set on the layer', () => {
      const state = {
        layers: {
          a: {
            columns: [
              {
                columnId: 'a',
                fieldName: 'Test 1',
                meta: {
                  type: 'number',
                },
              },
              {
                columnId: 'b',
                fieldName: 'Test 2',
                meta: {
                  type: 'number',
                },
              },
            ],
            query: { esql: 'FROM foo' },
            index: '1',
            timeField: '@timestamp',
          },
        },
      } as unknown as TextBasedPrivateState;
      expect(
        TextBasedDatasource.isTimeBased(state, {
          ...indexPatterns,
        })
      ).toEqual(true);
    });
    it('should return false if timeField is not set on the layer', () => {
      const state = {
        layers: {
          a: {
            columns: [
              {
                columnId: 'a',
                fieldName: 'Test 1',
                meta: {
                  type: 'number',
                },
              },
              {
                columnId: 'b',
                fieldName: 'Test 2',
                meta: {
                  type: 'number',
                },
              },
            ],
            query: { esql: 'FROM foo' },
            index: '1',
          },
        },
      } as unknown as TextBasedPrivateState;
      expect(
        TextBasedDatasource.isTimeBased(state, {
          ...indexPatterns,
        })
      ).toEqual(false);
    });
  });

  describe('#initialize', () => {
    it('should set indexPatternRefs from indexPatterns without copying timeField onto layers', () => {
      const state = {
        layers: {
          a: {
            columns: [{ columnId: 'col1', fieldName: 'bytes', meta: { type: 'number' } }],
            query: { esql: 'FROM foo' },
            index: '1',
          },
        },
      } as unknown as TextBasedPersistedState;

      const result = TextBasedDatasource.initialize(state, [], undefined, undefined, indexPatterns);

      expect(result.indexPatternRefs).toEqual([{ id: '1', title: 'foo', timeField: 'timestamp' }]);
      expect(result.layers.a.timeField).toBeUndefined();
    });
  });

  describe('#toExpression', () => {
    it('should generate an empty expression when no columns are selected', async () => {
      const state = TextBasedDatasource.initialize();
      expect(
        TextBasedDatasource.toExpression(state, 'first', indexPatterns, dateRange, new Date())
      ).toEqual(null);
    });

    it('should set ignoreGlobalFilters in the esql expression when the layer has it enabled', () => {
      const stateWithIgnoreFilters = {
        ...queryBaseState,
        layers: {
          a: {
            ...queryBaseState.layers.a,
            ignoreGlobalFilters: true,
          },
        },
      } as unknown as TextBasedPrivateState;

      const expression = TextBasedDatasource.toExpression(
        stateWithIgnoreFilters,
        'a',
        indexPatterns,
        dateRange,
        new Date()
      );

      expect(expression).toHaveProperty(
        'chain.2.arguments',
        expect.objectContaining({ ignoreGlobalFilters: [true] })
      );
    });

    it('should generate an expression for an SQL query', async () => {
      expect(
        TextBasedDatasource.toExpression(queryBaseState, 'a', indexPatterns, dateRange, new Date())
      ).toMatchInlineSnapshot(`
        Object {
          "chain": Array [
            Object {
              "arguments": Object {},
              "function": "kibana",
              "type": "function",
            },
            Object {
              "arguments": Object {},
              "function": "kibana_context",
              "type": "function",
            },
            Object {
              "arguments": Object {
                "descriptionForInspector": Array [
                  "This request queries Elasticsearch to fetch the data for the visualization.",
                ],
                "ignoreGlobalFilters": Array [
                  false,
                ],
                "locale": Array [
                  "en",
                ],
                "query": Array [
                  "FROM foo",
                ],
                "titleForInspector": Array [
                  "Visualization",
                ],
              },
              "function": "esql",
              "type": "function",
            },
            Object {
              "arguments": Object {
                "idMap": Array [
                  "{\\"Test 1\\":[{\\"id\\":\\"a\\",\\"label\\":\\"Test 1\\",\\"dataType\\":\\"number\\"}],\\"Test 2\\":[{\\"id\\":\\"b\\",\\"label\\":\\"Test 2\\",\\"dataType\\":\\"number\\"}]}",
                ],
                "isTextBased": Array [
                  true,
                ],
              },
              "function": "lens_map_to_columns",
              "type": "function",
            },
            Object {
              "arguments": Object {},
              "function": "lens_date_histogram_textbased",
              "type": "function",
            },
          ],
          "type": "expression",
        }
      `);
    });
  });

  describe('#getPublicAPI', () => {
    let publicAPI: DatasourcePublicAPI;

    beforeEach(async () => {
      publicAPI = TextBasedDatasource.getPublicAPI({
        state: baseState,
        layerId: 'a',
        indexPatterns,
      });
    });

    describe('getTableSpec', () => {
      it('should include col1', () => {
        expect(publicAPI.getTableSpec()).toEqual([expect.objectContaining({ columnId: 'col1' })]);
      });

      it('should include fields prop for each column', () => {
        expect(publicAPI.getTableSpec()).toEqual([expect.objectContaining({ fields: ['Test 1'] })]);
      });

      it('should collect all fields ', () => {
        const state = {
          layers: {
            a: {
              columns: [
                {
                  columnId: 'col1',
                  fieldName: 'Test 1',
                  meta: {
                    type: 'number',
                  },
                },
                {
                  columnId: 'col2',
                  fieldName: 'Test 2',
                  meta: {
                    type: 'number',
                  },
                },
              ],
              index: 'foo',
            },
          },
        } as unknown as TextBasedPrivateState;

        publicAPI = TextBasedDatasource.getPublicAPI({
          state,
          layerId: 'a',
          indexPatterns,
        });
        expect(publicAPI.getTableSpec()).toEqual([
          { columnId: 'col1', fields: ['Test 1'] },
          { columnId: 'col2', fields: ['Test 2'] },
        ]);
      });

      it('should return non-metric columns before metric columns', () => {
        const state = {
          layers: {
            a: {
              columns: [
                {
                  columnId: 'metric1',
                  fieldName: 'bytes',
                  meta: { type: 'number' },
                  inMetricDimension: true,
                },
                {
                  columnId: 'row1',
                  fieldName: 'agent',
                  meta: { type: 'string' },
                },
                {
                  columnId: 'metric2',
                  fieldName: 'memory',
                  meta: { type: 'number' },
                  inMetricDimension: true,
                },
                {
                  columnId: 'row2',
                  fieldName: 'host',
                  meta: { type: 'string' },
                },
              ],
              index: 'foo',
            },
          },
        } as unknown as TextBasedPrivateState;

        publicAPI = TextBasedDatasource.getPublicAPI({
          state,
          layerId: 'a',
          indexPatterns,
        });
        expect(publicAPI.getTableSpec()).toEqual([
          { columnId: 'row1', fields: ['agent'] },
          { columnId: 'row2', fields: ['host'] },
          { columnId: 'metric1', fields: ['bytes'] },
          { columnId: 'metric2', fields: ['memory'] },
        ]);
      });

      it('should return only the columns that exist on the query', () => {
        publicAPI = TextBasedDatasource.getPublicAPI({
          state: baseState,
          layerId: 'a',
          indexPatterns,
        });
        expect(publicAPI.getTableSpec()).toEqual([
          {
            columnId: 'col1',
            fields: ['Test 1'],
          },
        ]);
      });
    });

    describe('getOperationForColumnId', () => {
      it('should get an operation for col1', () => {
        expect(publicAPI.getOperationForColumnId('col1')).toEqual({
          label: 'Test 1',
          dataType: 'number',
          isBucketed: false,
          hasTimeShift: false,
          hasReducedTimeRange: false,
          scale: 'ratio',
        });
      });

      it('should get an operation for col2', () => {
        const state = {
          layers: {
            a: {
              columns: [
                {
                  columnId: 'col1',
                  fieldName: 'Test 1',
                  meta: {
                    type: 'number',
                  },
                },
                {
                  columnId: 'col2',
                  fieldName: 'Test 2',
                  meta: {
                    type: 'date',
                  },
                },
              ],
              index: 'foo',
            },
          },
        } as unknown as TextBasedPrivateState;

        publicAPI = TextBasedDatasource.getPublicAPI({
          state,
          layerId: 'a',
          indexPatterns,
        });
        expect(publicAPI.getOperationForColumnId('col2')).toEqual({
          label: 'Test 2',
          dataType: 'date',
          isBucketed: true,
          hasTimeShift: false,
          hasReducedTimeRange: false,
          scale: 'interval',
        });
      });

      it('should return null for non-existant columns', () => {
        expect(publicAPI.getOperationForColumnId('col2')).toBe(null);
      });

      it('should overlay type from activeData by columnId if present', () => {
        const state = {
          layers: {
            a: {
              columns: [
                {
                  columnId: 'heatmap_value_accessor_x',
                  fieldName: '@timestamp',
                  meta: {
                    type: 'string',
                  },
                },
              ],
              index: 'foo',
            },
          },
        } as unknown as TextBasedPrivateState;

        publicAPI = TextBasedDatasource.getPublicAPI({
          state,
          layerId: 'a',
          indexPatterns,
          activeDataTable: {
            type: 'datatable',
            columns: [
              {
                id: 'heatmap_value_accessor_x',
                name: '@timestamp',
                meta: { type: 'date' },
              },
            ],
            rows: [],
          },
        });
        expect(publicAPI.getOperationForColumnId('heatmap_value_accessor_x')).toEqual({
          label: '@timestamp',
          dataType: 'date',
          isBucketed: true,
          hasTimeShift: false,
          hasReducedTimeRange: false,
          scale: 'interval',
        });
      });

      it('should derive isBucketed and scale from the overlayed type, not persisted meta (number -> date)', () => {
        // API Format Path can persist a metric-role guess of `number` while the query returns `date`.
        // dataType, isBucketed and scale must all follow the overlayed Query Result Type.
        const state = {
          layers: {
            a: {
              columns: [
                {
                  columnId: 'col1',
                  fieldName: '@timestamp',
                  meta: { type: 'number' },
                },
              ],
              index: 'foo',
            },
          },
        } as unknown as TextBasedPrivateState;

        publicAPI = TextBasedDatasource.getPublicAPI({
          state,
          layerId: 'a',
          indexPatterns,
          activeDataTable: {
            type: 'datatable',
            columns: [{ id: 'col1', name: '@timestamp', meta: { type: 'date' } }],
            rows: [],
          },
        });

        expect(publicAPI.getOperationForColumnId('col1')).toEqual({
          label: '@timestamp',
          dataType: 'date',
          isBucketed: true,
          hasTimeShift: false,
          hasReducedTimeRange: false,
          scale: 'interval',
        });
      });

      it('should derive isBucketed and scale from the overlayed type, not persisted meta (string -> number)', () => {
        // Persisted non-metric role guess of `string`, but the query returns `number`:
        // the column must be treated as a metric (isBucketed: false, scale: ratio).
        const state = {
          layers: {
            a: {
              columns: [
                {
                  columnId: 'col1',
                  fieldName: 'bytes',
                  meta: { type: 'string' },
                },
              ],
              index: 'foo',
            },
          },
        } as unknown as TextBasedPrivateState;

        publicAPI = TextBasedDatasource.getPublicAPI({
          state,
          layerId: 'a',
          indexPatterns,
          activeDataTable: {
            type: 'datatable',
            columns: [{ id: 'col1', name: 'bytes', meta: { type: 'number' } }],
            rows: [],
          },
        });

        expect(publicAPI.getOperationForColumnId('col1')).toEqual({
          label: 'bytes',
          dataType: 'number',
          isBucketed: false,
          hasTimeShift: false,
          hasReducedTimeRange: false,
          scale: 'ratio',
        });
      });
    });

    describe('getSourceId', () => {
      it('should basically return the datasource internal id', () => {
        expect(publicAPI.getSourceId()).toEqual('foo');
      });
    });
  });
  describe('#getDatasourceSuggestionsFromCurrentState', () => {
    test('should return unchanged suggestion only for one numeric column', () => {
      const suggestions = TextBasedDatasource.getDatasourceSuggestionsFromCurrentState(baseState);
      expect(suggestions.length).toEqual(1);
      expect(suggestions[0].table.changeType).toEqual('unchanged');
    });
    test('should return unchanged suggestion and reduced suggestion for one bucketed and one numeric column', () => {
      baseState.layers.a.columns.push({
        columnId: 'c',
        fieldName: 'Test 3',
        meta: {
          type: 'string',
        },
      });
      const suggestions = TextBasedDatasource.getDatasourceSuggestionsFromCurrentState(baseState);
      expect(suggestions.length).toEqual(2);
      expect(suggestions.map((s) => s.table.changeType)).toEqual(['unchanged', 'reduced']);
    });
    test('should return unchanged suggestion and 2 reduced suggestions for two numeric columns (converting one to bucket)', () => {
      const suggestions =
        TextBasedDatasource.getDatasourceSuggestionsFromCurrentState(queryBaseState);

      expect(suggestions.length).toEqual(3);
      expect(suggestions.map((s) => s.table.changeType)).toEqual([
        'unchanged',
        'reduced',
        'reduced',
      ]);
    });
    test('should return unchanges suggestion and 3 reduced suggestions for many columns', () => {
      baseState.layers.a.columns.push(
        {
          columnId: 'b',
          fieldName: 'Test 3',
          meta: {
            type: 'string',
          },
        },
        {
          columnId: 'c',
          fieldName: 'Test 4',
          meta: {
            type: 'string',
          },
        },
        {
          columnId: 'd',
          fieldName: 'Test 5',
          meta: {
            type: 'string',
          },
        },
        {
          columnId: 'e',
          fieldName: 'Test 6',
          meta: {
            type: 'string',
          },
        },
        {
          columnId: 'f',
          fieldName: 'Test 7',
          meta: {
            type: 'string',
          },
        }
      );
      const suggestions = TextBasedDatasource.getDatasourceSuggestionsFromCurrentState(baseState);
      expect(suggestions.length).toEqual(4);
      expect(suggestions.map((s) => s.table.changeType)).toEqual([
        'unchanged',
        'reduced',
        'reduced',
        'reduced',
      ]);
    });

    test('overlays the suggestion table dataType from activeData by columnId without mutating persisted meta', () => {
      // After e.g. Datatable -> Bar, a timestamp can be persisted with a stale type `string` when new api is in use.
      // The suggestion table must reflect the Query Result Type from `activeData` (`date`), while the persistable
      // `layer.columns` stay untouched.
      const state = {
        layers: {
          a: {
            columns: [
              {
                columnId: 'metric',
                fieldName: 'bytes',
                meta: { type: 'number' },
              },
              {
                columnId: 'bucket',
                fieldName: '@timestamp',
                meta: { type: 'string' },
              },
            ],
            query: { esql: 'FROM activeData_overlay_test' },
            index: 'foo',
          },
        },
      } as unknown as TextBasedPrivateState;

      const activeData = {
        a: {
          type: 'datatable',
          columns: [
            { id: 'metric', name: 'bytes', meta: { type: 'number' } },
            { id: 'bucket', name: '@timestamp', meta: { type: 'date' } },
          ],
          rows: [],
        },
      } as unknown as Record<string, Datatable>;

      const suggestions = TextBasedDatasource.getDatasourceSuggestionsFromCurrentState(
        state,
        indexPatterns,
        undefined,
        activeData
      );

      const unchanged = suggestions.find((s) => s.table.changeType === 'unchanged');
      const bucketColumn = unchanged?.table.columns.find((c) => c.columnId === 'bucket');
      expect(bucketColumn?.operation.dataType).toEqual('date');
      expect(bucketColumn?.operation.isBucketed).toBe(true);

      const persistedBucket = unchanged?.state.layers.a.columns.find(
        (c) => c.columnId === 'bucket'
      );
      expect(persistedBucket?.meta?.type).toEqual('string');
    });

    test('treats numeric ES|QL bucket columns as interval buckets', () => {
      const state = {
        layers: {
          a: {
            columns: [
              { columnId: 'count', fieldName: 'count', meta: { type: 'number' } },
              { columnId: 'b', fieldName: 'b', meta: { type: 'number' } },
            ],
            query: { esql: 'FROM numeric_bucket_test' },
            index: 'foo',
          },
        },
      } as unknown as TextBasedPrivateState;

      const activeData = {
        a: {
          type: 'datatable',
          columns: [
            { id: 'count', name: 'count', meta: { type: 'number' } },
            {
              id: 'b',
              name: 'b',
              meta: { type: 'number', esMeta: { bucket: { interval: 1000 } } },
            },
          ],
          rows: [],
        },
      } as unknown as Record<string, Datatable>;

      const suggestions = TextBasedDatasource.getDatasourceSuggestionsFromCurrentState(
        state,
        indexPatterns,
        undefined,
        activeData
      );

      const unchanged = suggestions.find((s) => s.table.changeType === 'unchanged');
      expect(unchanged?.table.columns).toEqual([
        {
          columnId: 'count',
          operation: expect.objectContaining({
            dataType: 'number',
            isBucketed: false,
            scale: 'ratio',
          }),
        },
        {
          columnId: 'b',
          operation: expect.objectContaining({
            dataType: 'number',
            isBucketed: true,
            scale: 'interval',
          }),
        },
      ]);

      const metricOnly = suggestions.find(
        (s) => s.table.changeType === 'reduced' && s.table.columns.length === 1
      );
      expect(metricOnly?.table.columns.map((c) => c.columnId)).toEqual(['count']);
    });
  });

  describe('#getDatasourceInfo', () => {
    const state = {
      layers: {
        a: {
          index: 'foo',
          query: { esql: 'FROM foo' },
          columns: [
            { columnId: 'col1', fieldName: 'bytes', meta: { type: 'number' } },
            { columnId: 'col2', fieldName: 'source', meta: { type: 'string' } },
          ],
        },
      },
    } as unknown as TextBasedPrivateState;

    it('describes the columns of the ES|QL layers without creating a DataView', async () => {
      const dataViews = dataViewPluginMocks.createStartContract();

      const info = await TextBasedDatasource.getDatasourceInfo(state, [], dataViews);

      expect(dataViews.create).not.toHaveBeenCalled();
      expect(info).toHaveLength(1);
      expect(info[0].layerId).toBe('a');
      expect(info[0].dataView).toBeUndefined();
      expect(info[0].columns).toHaveLength(2);
    });

    it('identifies the columns by their columnId', async () => {
      const info = await TextBasedDatasource.getDatasourceInfo(state);

      expect(info[0].columns.map(({ id }) => id)).toEqual(['col1', 'col2']);
      expect(info[0].columns.map(({ role }) => role)).toEqual(['metric', 'split']);
    });

    it('does not need the data views service', async () => {
      const info = await TextBasedDatasource.getDatasourceInfo(state);

      expect(info).toHaveLength(1);
    });
  });

  describe('#getRenderEventCounters', () => {
    it('should return correct counter for esql query', () => {
      const state = {
        layers: {
          a: {
            columns: [
              {
                columnId: 'col1',
                fieldName: 'Test 1',
                meta: {
                  type: 'number',
                },
              },
            ],
            query: { esql: 'FROM foo' },
            index: 'foo',
          },
        },
      } as unknown as TextBasedPrivateState;

      const counters =
        TextBasedDatasource.getRenderEventCounters &&
        TextBasedDatasource.getRenderEventCounters(state);

      expect(counters).toEqual(['esql_chart']);
    });
  });
});
