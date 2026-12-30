/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  filterOperationsAxis,
  getHeatmapVisualization,
  isCellValueSupported,
} from './visualization';
import { createMockDatasource, createMockFramePublicAPI } from '../../mocks';
import {
  CHART_SHAPES,
  FUNCTION_NAME,
  GROUP_ID,
  HEATMAP_GRID_FUNCTION,
  LEGEND_FUNCTION,
} from './constants';
import { LayerTypes } from '@kbn/expression-xy-plugin/public';
import { Position } from '@elastic/charts';
import type { Ast } from '@kbn/interpreter';
import { LegendSize } from '@kbn/chart-expressions-common';
import type { HeatmapVisualizationState } from './types';
import type {
  DatasourceLayers,
  FramePublicAPI,
  OperationDescriptor,
  UserMessage,
} from '@kbn/lens-common';
import { chartPluginMock } from '@kbn/charts-plugin/public/mocks';
import { themeServiceMock } from '@kbn/core/public/mocks';

function exampleState(): HeatmapVisualizationState {
  return {
    layerId: 'test-layer',
    layerType: LayerTypes.DATA,
    legend: {
      isVisible: true,
      position: Position.Right,
      type: LEGEND_FUNCTION,
      maxLines: 1,
      shouldTruncate: true,
    },
    gridConfig: {
      type: HEATMAP_GRID_FUNCTION,
      isCellLabelVisible: false,
      isYAxisLabelVisible: true,
      isXAxisLabelVisible: true,
      isYAxisTitleVisible: true,
      isXAxisTitleVisible: true,
    },
    shape: CHART_SHAPES.HEATMAP,
  };
}

const paletteService = chartPluginMock.createPaletteRegistry();
const theme = themeServiceMock.createStartContract();

describe('heatmap', () => {
  let frame: ReturnType<typeof createMockFramePublicAPI>;

  beforeEach(() => {
    frame = createMockFramePublicAPI();
  });

  describe('#intialize', () => {
    test('returns a default state', () => {
      expect(getHeatmapVisualization({ paletteService, theme }).initialize(() => 'l1')).toEqual({
        layerId: 'l1',
        layerType: LayerTypes.DATA,
        shape: CHART_SHAPES.HEATMAP,
        legend: {
          isVisible: true,
          position: Position.Right,
          type: LEGEND_FUNCTION,
          maxLines: 1,
        },
        gridConfig: {
          type: HEATMAP_GRID_FUNCTION,
          isCellLabelVisible: false,
          isYAxisLabelVisible: true,
          isXAxisLabelVisible: true,
          isYAxisTitleVisible: true,
          isXAxisTitleVisible: true,
        },
      });
    });

    test('returns persisted state', () => {
      expect(
        getHeatmapVisualization({ paletteService, theme }).initialize(
          () => 'test-layer',
          exampleState()
        )
      ).toEqual(exampleState());
    });
  });

  describe('#getConfiguration', () => {
    beforeEach(() => {
      const mockDatasource = createMockDatasource();

      mockDatasource.publicAPIMock.getOperationForColumnId.mockReturnValue({
        dataType: 'string',
        label: 'MyOperation',
      } as OperationDescriptor);

      frame.datasourceLayers = {
        first: mockDatasource.publicAPIMock,
      };
    });

    afterEach(() => {
      // some tests manipulate it, so restore a pristine version
      frame = createMockFramePublicAPI();
    });

    test('resolves configuration from complete state and available data', () => {
      const state: HeatmapVisualizationState = {
        ...exampleState(),
        layerId: 'first',
        xAccessor: 'x-accessor',
        yAccessor: 'y-accessor',
        valueAccessor: 'v-accessor',
      };

      frame.activeData = { first: { type: 'datatable', columns: [], rows: [] } };

      expect(
        getHeatmapVisualization({
          paletteService,
          theme,
        }).getConfiguration({ state, frame, layerId: 'first' })
      ).toEqual({
        groups: [
          {
            layerId: 'first',
            groupId: GROUP_ID.X,
            groupLabel: 'Horizontal axis',
            accessors: [{ columnId: 'x-accessor' }],
            filterOperations: filterOperationsAxis,
            supportsMoreColumns: false,
            requiredMinDimensionCount: 1,
            dataTestSubj: 'lnsHeatmap_xDimensionPanel',
          },
          {
            layerId: 'first',
            groupId: GROUP_ID.Y,
            groupLabel: 'Vertical axis',
            accessors: [{ columnId: 'y-accessor' }],
            filterOperations: filterOperationsAxis,
            isBreakdownDimension: true,
            supportsMoreColumns: false,
            requiredMinDimensionCount: 0,
            dataTestSubj: 'lnsHeatmap_yDimensionPanel',
          },
          {
            layerId: 'first',
            paramEditorCustomProps: {
              headingLabel: 'Value',
            },
            groupId: GROUP_ID.CELL,
            groupLabel: 'Cell value',
            isMetricDimension: true,
            accessors: [
              {
                columnId: 'v-accessor',
                triggerIconType: 'colorBy',
                palette: ['blue', 'yellow'],
              },
            ],
            filterOperations: isCellValueSupported,
            supportsMoreColumns: false,
            requiredMinDimensionCount: 1,
            dataTestSubj: 'lnsHeatmap_cellPanel',
            enableDimensionEditor: true,
          },
        ],
      });
    });

    test('resolves configuration from partial state', () => {
      const state: HeatmapVisualizationState = {
        ...exampleState(),
        layerId: 'first',
        xAccessor: 'x-accessor',
      };

      expect(
        getHeatmapVisualization({
          paletteService,
          theme,
        }).getConfiguration({ state, frame, layerId: 'first' })
      ).toEqual({
        groups: [
          {
            layerId: 'first',
            groupId: GROUP_ID.X,
            groupLabel: 'Horizontal axis',
            accessors: [{ columnId: 'x-accessor' }],
            filterOperations: filterOperationsAxis,
            supportsMoreColumns: false,
            requiredMinDimensionCount: 1,
            dataTestSubj: 'lnsHeatmap_xDimensionPanel',
          },
          {
            layerId: 'first',
            groupId: GROUP_ID.Y,
            groupLabel: 'Vertical axis',
            accessors: [],
            filterOperations: filterOperationsAxis,
            supportsMoreColumns: true,
            isBreakdownDimension: true,
            requiredMinDimensionCount: 0,
            dataTestSubj: 'lnsHeatmap_yDimensionPanel',
          },
          {
            layerId: 'first',
            paramEditorCustomProps: {
              headingLabel: 'Value',
            },
            groupId: GROUP_ID.CELL,
            groupLabel: 'Cell value',
            isMetricDimension: true,
            accessors: [],
            filterOperations: isCellValueSupported,
            supportsMoreColumns: true,
            requiredMinDimensionCount: 1,
            dataTestSubj: 'lnsHeatmap_cellPanel',
            enableDimensionEditor: true,
          },
        ],
      });
    });

    test("resolves configuration when there's no access to active data in frame", () => {
      const state: HeatmapVisualizationState = {
        ...exampleState(),
        layerId: 'first',
        xAccessor: 'x-accessor',
        yAccessor: 'y-accessor',
        valueAccessor: 'v-accessor',
      };

      frame.activeData = undefined;

      expect(
        getHeatmapVisualization({
          paletteService,
          theme,
        }).getConfiguration({ state, frame, layerId: 'first' })
      ).toEqual({
        groups: [
          {
            layerId: 'first',
            groupId: GROUP_ID.X,
            groupLabel: 'Horizontal axis',
            accessors: [{ columnId: 'x-accessor' }],
            filterOperations: filterOperationsAxis,
            supportsMoreColumns: false,
            requiredMinDimensionCount: 1,
            dataTestSubj: 'lnsHeatmap_xDimensionPanel',
          },
          {
            layerId: 'first',
            groupId: GROUP_ID.Y,
            groupLabel: 'Vertical axis',
            accessors: [{ columnId: 'y-accessor' }],
            filterOperations: filterOperationsAxis,
            supportsMoreColumns: false,
            isBreakdownDimension: true,
            requiredMinDimensionCount: 0,
            dataTestSubj: 'lnsHeatmap_yDimensionPanel',
          },
          {
            layerId: 'first',
            paramEditorCustomProps: {
              headingLabel: 'Value',
            },
            groupId: GROUP_ID.CELL,
            groupLabel: 'Cell value',
            isMetricDimension: true,
            accessors: [
              {
                columnId: 'v-accessor',
                triggerIconType: 'none',
              },
            ],
            filterOperations: isCellValueSupported,
            supportsMoreColumns: false,
            requiredMinDimensionCount: 1,
            dataTestSubj: 'lnsHeatmap_cellPanel',
            enableDimensionEditor: true,
          },
        ],
      });
    });
  });

  describe('#setDimension', () => {
    test('set dimension correctly', () => {
      const prevState: HeatmapVisualizationState = {
        ...exampleState(),
        xAccessor: 'x-accessor',
        yAccessor: 'y-accessor',
      };
      expect(
        getHeatmapVisualization({
          paletteService,
          theme,
        }).setDimension({
          prevState,
          layerId: 'first',
          columnId: 'new-x-accessor',
          groupId: 'x',
          frame,
        })
      ).toEqual({
        ...prevState,
        xAccessor: 'new-x-accessor',
      });
    });
  });

  describe('#removeDimension', () => {
    test('removes dimension correctly', () => {
      const prevState: HeatmapVisualizationState = {
        ...exampleState(),
        xAccessor: 'x-accessor',
        yAccessor: 'y-accessor',
      };
      expect(
        getHeatmapVisualization({
          paletteService,
          theme,
        }).removeDimension({
          prevState,
          layerId: 'first',
          columnId: 'x-accessor',
          frame,
        })
      ).toEqual({
        ...exampleState(),
        yAccessor: 'y-accessor',
      });
    });

    test.each([
      ['yAccessor', 'yTitle', 'xTitle'],
      ['xAccessor', 'xTitle', 'yTitle'],
    ] as const)(
      'clears the custom axis title when the %s is removed, keeping the other axis title',
      (accessor, removedTitle, keptTitle) => {
        const base = exampleState();
        const prevState: HeatmapVisualizationState = {
          ...base,
          [accessor]: 'column-id',
          gridConfig: { ...base.gridConfig, xTitle: 'Custom X', yTitle: 'Custom Y' },
        };

        const result = getHeatmapVisualization({
          paletteService,
          theme,
        }).removeDimension({ prevState, layerId: 'first', columnId: 'column-id', frame });

        expect(result.gridConfig[removedTitle]).toBeUndefined();
        expect(result.gridConfig[keptTitle]).toBe(keptTitle === 'xTitle' ? 'Custom X' : 'Custom Y');
        expect(result[accessor]).toBeUndefined();
      }
    );

    test('does not touch the axis titles when a non-axis dimension is removed', () => {
      const base = exampleState();
      const prevState: HeatmapVisualizationState = {
        ...base,
        valueAccessor: 'value-accessor',
        gridConfig: { ...base.gridConfig, xTitle: 'Custom X', yTitle: 'Custom Y' },
      };

      const result = getHeatmapVisualization({ paletteService, theme }).removeDimension({
        prevState,
        layerId: 'first',
        columnId: 'value-accessor',
        frame,
      });

      expect(result.gridConfig).toEqual(prevState.gridConfig);
    });
  });

  describe('#getSupportedLayers', () => {
    it('should return a single layer type', () => {
      expect(
        getHeatmapVisualization({
          paletteService,
          theme,
        }).getSupportedLayers()
      ).toHaveLength(1);
    });
  });

  describe('#getLayerType', () => {
    it('should return the type only if the layer is in the state', () => {
      const state: HeatmapVisualizationState = {
        ...exampleState(),
        xAccessor: 'x-accessor',
        valueAccessor: 'value-accessor',
      };
      const instance = getHeatmapVisualization({
        paletteService,
        theme,
      });
      expect(instance.getLayerType('test-layer', state)).toEqual(LayerTypes.DATA);
      expect(instance.getLayerType('foo', state)).toBeUndefined();
    });
  });

  describe('#toExpression', () => {
    let datasourceLayers: DatasourceLayers;

    beforeEach(() => {
      const mockDatasource = createMockDatasource();

      mockDatasource.publicAPIMock.getOperationForColumnId.mockReturnValue({
        dataType: 'string',
        label: 'MyOperation',
      } as OperationDescriptor);

      datasourceLayers = {
        first: mockDatasource.publicAPIMock,
      };
    });

    test('creates an expression based on state and attributes', () => {
      const state: HeatmapVisualizationState = {
        ...exampleState(),
        layerId: 'first',
        xAccessor: 'x-accessor',
        valueAccessor: 'value-accessor',
      };

      expect(
        getHeatmapVisualization({
          paletteService,
          theme,
        }).toExpression(state, datasourceLayers)
      ).toEqual({
        type: 'expression',
        chain: [
          {
            type: 'function',
            function: FUNCTION_NAME,
            arguments: {
              xAccessor: ['x-accessor'],
              yAccessor: [''],
              valueAccessor: ['value-accessor'],
              palette: [
                {
                  type: 'expression',
                  chain: [
                    {
                      arguments: {
                        name: ['mocked'],
                      },
                      type: 'function',
                      function: 'system_palette',
                    },
                  ],
                },
              ],
              lastRangeIsRightOpen: [true],
              legend: [
                {
                  type: 'expression',
                  chain: [
                    {
                      type: 'function',
                      function: LEGEND_FUNCTION,
                      arguments: {
                        isVisible: [true],
                        legendSize: ['auto'],
                        maxLines: [1],
                        position: ['right'],
                        shouldTruncate: [true],
                      },
                    },
                  ],
                },
              ],
              gridConfig: [
                {
                  type: 'expression',
                  chain: [
                    {
                      type: 'function',
                      function: HEATMAP_GRID_FUNCTION,
                      arguments: {
                        // cells
                        isCellLabelVisible: [false],
                        // Y-axis
                        isYAxisLabelVisible: [true],
                        isYAxisTitleVisible: [true],
                        // X-axis
                        isXAxisLabelVisible: [true],
                        isXAxisTitleVisible: [true],
                        xScaleType: ['ordinal'],
                      },
                    },
                  ],
                },
              ],
            },
          },
        ],
      });
    });

    test.each([
      [undefined, 'auto'],
      [LegendSize.MEDIUM, 'medium'],
      [LegendSize.LARGE, 'large'],
    ])('uses the %s legend size as %s in the expression', (legendSize, expected) => {
      const state: HeatmapVisualizationState = {
        ...exampleState(),
        layerId: 'first',
        xAccessor: 'x-accessor',
        valueAccessor: 'value-accessor',
        legend: { ...exampleState().legend, legendSize },
      };

      const expression = getHeatmapVisualization({ paletteService, theme }).toExpression(
        state,
        datasourceLayers
      ) as Ast;

      expect(
        (expression.chain[0].arguments.legend[0] as Ast).chain[0].arguments.legendSize
      ).toEqual([expected]);
    });

    test('ignores xSortPredicate for a time-based horizontal axis', () => {
      const mockDatasource = createMockDatasource();
      mockDatasource.publicAPIMock.getTableSpec.mockReturnValue([
        { columnId: 'x-accessor', fields: [] },
        { columnId: 'value-accessor', fields: [] },
      ]);

      const timeSeriesXAxisOperation: OperationDescriptor = {
        label: 'Date histogram',
        dataType: 'date',
        scale: 'interval',
        isBucketed: true,
        hasTimeShift: false,
        hasReducedTimeRange: false,
      };
      const valueOperation: OperationDescriptor = {
        label: 'Metric',
        dataType: 'number',
        scale: 'ratio',
        isBucketed: false,
        hasTimeShift: false,
        hasReducedTimeRange: false,
      };

      mockDatasource.publicAPIMock.getOperationForColumnId.mockImplementation((columnId: string) =>
        columnId === 'x-accessor' ? timeSeriesXAxisOperation : valueOperation
      );

      datasourceLayers = { first: mockDatasource.publicAPIMock };

      const state: HeatmapVisualizationState = {
        ...exampleState(),
        layerId: 'first',
        xAccessor: 'x-accessor',
        valueAccessor: 'value-accessor',
        gridConfig: {
          ...exampleState().gridConfig,
          xSortPredicate: 'asc',
        },
      };

      const { xSortPredicate: _omit, ...gridConfigWithoutSort } = state.gridConfig;
      const stateWithoutSortPredicate: HeatmapVisualizationState = {
        ...state,
        gridConfig: gridConfigWithoutSort,
      };

      const heatmapVis = getHeatmapVisualization({ paletteService, theme });
      const expressionWithSort = heatmapVis.toExpression(state, datasourceLayers);
      const expressionWithoutSort = heatmapVis.toExpression(
        stateWithoutSortPredicate,
        datasourceLayers
      );

      expect(expressionWithSort).not.toBeNull();
      expect(expressionWithSort).toEqual(expressionWithoutSort);
    });

    test('returns null with a missing value accessor', () => {
      const state: HeatmapVisualizationState = {
        ...exampleState(),
        layerId: 'first',
        xAccessor: 'x-accessor',
      };
      const attributes = {
        title: 'Test',
      };

      expect(
        getHeatmapVisualization({
          paletteService,
          theme,
        }).toExpression(state, datasourceLayers, attributes)
      ).toEqual(null);
    });

    test('includes xScaleType in expression when x-axis is time-based', () => {
      const mockDatasource = createMockDatasource();

      // Mock date operation for x-axis
      mockDatasource.publicAPIMock.getOperationForColumnId.mockImplementation((columnId) => {
        if (columnId === 'x-accessor') {
          return {
            dataType: 'date',
            label: 'Timestamp',
            isBucketed: true,
          } as OperationDescriptor;
        }
        return {
          dataType: 'number',
          label: 'Value',
        } as OperationDescriptor;
      });

      const dateBasedDatasourceLayers: DatasourceLayers = {
        first: mockDatasource.publicAPIMock,
      };

      const state: HeatmapVisualizationState = {
        ...exampleState(),
        layerId: 'first',
        xAccessor: 'x-accessor',
        valueAccessor: 'value-accessor',
      };

      const expression = getHeatmapVisualization({
        paletteService,
        theme,
      }).toExpression(state, dateBasedDatasourceLayers);

      expect(expression).not.toBeNull();
      if (expression && typeof expression !== 'string') {
        expect(expression.chain[0].arguments.gridConfig).toBeDefined();

        const gridConfig = expression.chain[0].arguments.gridConfig?.[0];
        if (gridConfig && typeof gridConfig === 'object' && 'chain' in gridConfig) {
          expect(gridConfig.chain[0].arguments.xScaleType).toEqual(['time']);
        }
      }
    });
  });

  describe('#toPreviewExpression', () => {
    let datasourceLayers: DatasourceLayers;

    beforeEach(() => {
      const mockDatasource = createMockDatasource();

      mockDatasource.publicAPIMock.getOperationForColumnId.mockReturnValue({
        dataType: 'string',
        label: 'MyOperation',
      } as OperationDescriptor);

      datasourceLayers = {
        first: mockDatasource.publicAPIMock,
      };
    });

    test('creates a preview expression based on state and attributes', () => {
      const state: HeatmapVisualizationState = {
        ...exampleState(),
        layerId: 'first',
        xAccessor: 'x-accessor',
        valueAccessor: 'value-accessor',
      };

      expect(
        getHeatmapVisualization({
          paletteService,
          theme,
        }).toPreviewExpression!(state, datasourceLayers)
      ).toEqual({
        type: 'expression',
        chain: [
          {
            type: 'function',
            function: FUNCTION_NAME,
            arguments: {
              xAccessor: ['x-accessor'],
              yAccessor: [''],
              valueAccessor: ['value-accessor'],
              palette: [
                {
                  type: 'expression',
                  chain: [
                    {
                      arguments: {
                        name: ['mocked'],
                      },
                      type: 'function',
                      function: 'system_palette',
                    },
                  ],
                },
              ],
              legend: [
                {
                  type: 'expression',
                  chain: [
                    {
                      type: 'function',
                      function: LEGEND_FUNCTION,
                      arguments: {
                        isVisible: [false],
                        position: ['right'],
                      },
                    },
                  ],
                },
              ],
              gridConfig: [
                {
                  type: 'expression',
                  chain: [
                    {
                      type: 'function',
                      function: HEATMAP_GRID_FUNCTION,
                      arguments: {
                        // grid
                        strokeWidth: [1],
                        // cells
                        isCellLabelVisible: [false],
                        // Y-axis
                        isYAxisLabelVisible: [false],
                        isYAxisTitleVisible: [false],
                        // X-axis
                        isXAxisLabelVisible: [false],
                        isXAxisTitleVisible: [false],
                        xScaleType: ['ordinal'],
                      },
                    },
                  ],
                },
              ],
            },
          },
        ],
      });
    });
  });

  describe('#getUserMessages', () => {
    test('should not return an error when chart has empty configuration', () => {
      const mockState = {
        shape: CHART_SHAPES.HEATMAP,
      } as HeatmapVisualizationState;
      expect(
        getHeatmapVisualization({
          paletteService,
          theme,
        }).getUserMessages!(mockState, {
          frame: {} as FramePublicAPI,
        })
      ).toHaveLength(0);
    });

    test('should return an error when the X accessor is missing', () => {
      const mockState = {
        shape: CHART_SHAPES.HEATMAP,
        valueAccessor: 'v-accessor',
      } as HeatmapVisualizationState;
      expect(
        getHeatmapVisualization({
          paletteService,
          theme,
        }).getUserMessages!(mockState, {
          frame: {} as FramePublicAPI,
        })
      ).toMatchInlineSnapshot(`
        Array [
          Object {
            "displayLocations": Array [
              Object {
                "id": "visualization",
              },
            ],
            "fixableInEditor": true,
            "longMessage": "Configuration for the horizontal axis is missing.",
            "severity": "error",
            "shortMessage": "Missing Horizontal axis.",
            "uniqueId": "heatmap_x_missing_axis",
          },
        ]
      `);
    });

    describe('warnings', () => {
      beforeEach(() => {
        const mockDatasource = createMockDatasource();

        mockDatasource.publicAPIMock.getOperationForColumnId.mockReturnValue({
          dataType: 'string',
          label: 'MyOperation',
        } as OperationDescriptor);

        frame.datasourceLayers = {
          first: mockDatasource.publicAPIMock,
        };
      });

      const onlyWarnings = (messages: UserMessage[]) =>
        messages.filter(({ severity }) => severity === 'warning');

      test('should not return warning messages when the layer it not configured', () => {
        const mockState = {
          shape: CHART_SHAPES.HEATMAP,
          valueAccessor: 'v-accessor',
        } as HeatmapVisualizationState;
        expect(
          onlyWarnings(
            getHeatmapVisualization({
              paletteService,
              theme,
            }).getUserMessages!(mockState, { frame })
          )
        ).toHaveLength(0);
      });

      test('should not return warning messages when the data table is empty', () => {
        frame.activeData = {
          first: {
            type: 'datatable',
            rows: [],
            columns: [],
          },
        };
        const mockState = {
          shape: CHART_SHAPES.HEATMAP,
          valueAccessor: 'v-accessor',
          layerId: 'first',
        } as HeatmapVisualizationState;
        expect(
          onlyWarnings(
            getHeatmapVisualization({
              paletteService,
              theme,
            }).getUserMessages!(mockState, { frame })
          )
        ).toHaveLength(0);
      });

      test('should return a warning message when cell value data contains arrays', () => {
        frame.activeData = {
          first: {
            type: 'datatable',
            rows: [
              {
                'v-accessor': [1, 2, 3],
              },
            ],
            columns: [],
          },
        };

        const mockState = {
          shape: CHART_SHAPES.HEATMAP,
          valueAccessor: 'v-accessor',
          layerId: 'first',
        } as HeatmapVisualizationState;
        expect(
          onlyWarnings(
            getHeatmapVisualization({
              paletteService,
              theme,
            }).getUserMessages!(mockState, { frame })
          )
        ).toHaveLength(1);
      });
    });
  });
});
