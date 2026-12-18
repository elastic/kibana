/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import {
  setupResizeObserverMock,
  cleanResizeObserverMock,
  setupCanvasMock,
  cleanCanvasMock,
  renderChart,
} from '@kbn/chart-test-jest-helpers';

import type {
  GeometryValue,
  XYChartSeriesIdentifier,
  PointStyle,
  AreaSeriesStyle,
  LineSeriesStyle,
  PartialTheme,
  AreaSeriesProps,
  BarSeriesProps,
  LineSeriesProps,
} from '@elastic/charts';
import {
  AreaSeries,
  Axis,
  BarSeries,
  ColorVariant,
  Fit,
  GroupBy,
  HorizontalAlignment,
  LayoutDirection,
  LineAnnotation,
  LineSeries,
  Position,
  RectAnnotation,
  ScaleType,
  Settings,
  SmallMultiples,
  VerticalAlignment,
  Tooltip,
  LegendValue,
} from '@elastic/charts';
import type { Datatable, DatatableColumn, DatatableRow } from '@kbn/expressions-plugin/common';
import { Endzones } from '@kbn/charts-plugin/public';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { ESQL_TABLE_TYPE, getAggsFormats } from '@kbn/data-plugin/common';
import { eventAnnotationServiceMock } from '@kbn/event-annotation-plugin/public/mocks';
import type { EventAnnotationOutput } from '@kbn/event-annotation-plugin/common';
import { BehaviorSubject } from 'rxjs';
import type { DataLayerConfig, XYOverlay } from '../../common';
import { LayerTypes } from '../../common/constants';
import { XyEndzones } from './x_domain';
import { getOverlaySpecId } from './overlay_points';
import {
  chartsActiveCursorService,
  chartsThemeService,
  dateHistogramData,
  dateHistogramLayer,
  paletteService,
  sampleArgsWithReferenceLine,
} from '../test_utils';
import {
  mockPaletteOutput,
  sampleArgs,
  createArgsWithLayers,
  createSampleDatatableWithRows,
  sampleLayer,
} from '../../common/test_utils';
import type { XYChartRenderProps } from './xy_chart';
import { XYChart } from './xy_chart';
import type {
  ExtendedDataLayerConfig,
  XYProps,
  AnnotationLayerConfigResult,
  PointVisibility,
} from '../../common/types';
import { DataLayers } from './data_layers';
import { SplitChart } from './split_chart';
import { LegendSize } from '@kbn/chart-expressions-common';
import type { LayerCellValueActions } from '../types';
import { EuiThemeProvider } from '@elastic/eui';
import { getResolvedAnnotationColor } from '@kbn/event-annotation-common';
import { getFieldFormatsRegistry } from '@kbn/field-formats-plugin/public/mocks';
import type { CoreSetup } from '@kbn/core/public';
import type { SerializedFieldFormat } from '@kbn/field-formats-plugin/common';
import { NULL_LABEL } from '@kbn/field-formats-common';

jest.mock('@elastic/charts', () => {
  const actual = jest.requireActual<typeof import('@elastic/charts')>('@elastic/charts');
  return {
    ...actual,
    AreaSeries: jest.fn((props: React.ComponentProps<typeof actual.AreaSeries>) => (
      <actual.AreaSeries {...props} />
    )),
    Axis: jest.fn((props: React.ComponentProps<typeof actual.Axis>) => <actual.Axis {...props} />),
    BarSeries: jest.fn((props: React.ComponentProps<typeof actual.BarSeries>) => (
      <actual.BarSeries {...props} />
    )),
    GroupBy: jest.fn((props: React.ComponentProps<typeof actual.GroupBy>) => (
      <actual.GroupBy {...props} />
    )),
    LineAnnotation: jest.fn((props: React.ComponentProps<typeof actual.LineAnnotation>) => (
      <actual.LineAnnotation {...props} />
    )),
    LineSeries: jest.fn((props: React.ComponentProps<typeof actual.LineSeries>) => (
      <actual.LineSeries {...props} />
    )),
    RectAnnotation: jest.fn((props: React.ComponentProps<typeof actual.RectAnnotation>) => (
      <actual.RectAnnotation {...props} />
    )),
    Settings: jest.fn((props: React.ComponentProps<typeof actual.Settings>) => (
      <actual.Settings {...props} />
    )),
    SmallMultiples: jest.fn((props: React.ComponentProps<typeof actual.SmallMultiples>) => (
      <actual.SmallMultiples {...props} />
    )),
    Tooltip: jest.fn((props: React.ComponentProps<typeof actual.Tooltip>) => (
      <actual.Tooltip {...props} />
    )),
  };
});

jest.mock('@kbn/charts-plugin/public', () => {
  const actual = jest.requireActual<typeof import('@kbn/charts-plugin/public')>(
    '@kbn/charts-plugin/public'
  );
  return {
    ...actual,
    Endzones: jest.fn((props: React.ComponentProps<typeof actual.Endzones>) => (
      <actual.Endzones {...props} />
    )),
  };
});

jest.mock('./x_domain', () => {
  const actual = jest.requireActual<typeof import('./x_domain')>('./x_domain');
  return {
    ...actual,
    XyEndzones: jest.fn((props: React.ComponentProps<typeof actual.XyEndzones>) => (
      <actual.XyEndzones {...props} />
    )),
  };
});

jest.mock('./data_layers', () => {
  const actual = jest.requireActual<typeof import('./data_layers')>('./data_layers');
  return {
    ...actual,
    DataLayers: jest.fn((props: React.ComponentProps<typeof actual.DataLayers>) => (
      <actual.DataLayers {...props} />
    )),
  };
});

jest.mock('./split_chart', () => {
  const actual = jest.requireActual<typeof import('./split_chart')>('./split_chart');
  return {
    ...actual,
    SplitChart: jest.fn((props: React.ComponentProps<typeof actual.SplitChart>) => (
      <actual.SplitChart {...props} />
    )),
  };
});

// Sized chart layout is enabled only for these renders, so other tests keep their unsized render.
const renderChartWithDebugState = async (props: XYChartRenderProps) => {
  setupCanvasMock();
  setupResizeObserverMock();
  jest.useFakeTimers();
  try {
    const { debugState } = await renderChart(props, XYChart, true);
    return debugState;
  } finally {
    cleanup();
    window._echDebugStateFlag = false;
    jest.useRealTimers();
    cleanResizeObserverMock();
    cleanCanvasMock();
  }
};

const getLastProps = <Props,>(component: React.ComponentType<Props>) =>
  jest.mocked(component).mock.lastCall?.[0];

// Props of the given spec from the latest XYChart render pass, which starts with Settings.
const getRenderedProps = <Props,>(component: React.ComponentType<Props>) => {
  const lastPassStart = jest.mocked(Settings).mock.invocationCallOrder.at(-1) ?? 0;
  const { calls, invocationCallOrder } = jest.mocked(component).mock;
  return calls
    .filter((_, index) => invocationCallOrder[index] > lastPassStart)
    .map(([props]) => props);
};

// DataLayers spreads the same series props onto every series type.
type SeriesSpec = LineSeriesProps & BarSeriesProps & AreaSeriesProps;

const onClickValue = jest.fn();
const onClickMultiValue = jest.fn();
const layerCellValueActions: LayerCellValueActions = [];
const onSelectRange = jest.fn();
const onAnnotationClick = jest.fn();

describe('XYChart component', () => {
  let formatFactorySpy: jest.Mock;
  let convertSpy: jest.Mock;
  let defaultProps: Omit<XYChartRenderProps, 'args'>;

  const dataWithoutFormats: Datatable = {
    type: 'datatable',
    columns: [
      { id: 'a', name: 'a', meta: { type: 'number' } },
      { id: 'b', name: 'b', meta: { type: 'number' } },
      { id: 'c', name: 'c', meta: { type: 'string' } },
      { id: 'd', name: 'd', meta: { type: 'string' } },
    ],
    rows: [
      { a: 1, b: 2, c: 'I', d: 'Row 1' },
      { a: 1, b: 5, c: 'J', d: 'Row 2' },
    ],
  };

  const dataWithFormats: Datatable = {
    type: 'datatable',
    columns: [
      { id: 'a', name: 'a', meta: { type: 'number' } },
      { id: 'b', name: 'b', meta: { type: 'number' } },
      { id: 'c', name: 'c', meta: { type: 'string' } },
      { id: 'd', name: 'd', meta: { type: 'string', params: { id: 'custom' } } },
    ],
    rows: [
      { a: 1, b: 2, c: 'I', d: 'Row 1' },
      { a: 1, b: 5, c: 'J', d: 'Row 2' },
    ],
  };

  const getRenderedComponent = (args: XYProps) => {
    return renderWithI18n(<XYChart {...defaultProps} args={args} />);
  };

  const dataFromESQL: Datatable = {
    type: 'datatable',
    columns: [
      { id: 'a', name: 'a', meta: { type: 'number' } },
      { id: 'b', name: 'b', meta: { type: 'number' } },
      { id: 'c', name: 'c', meta: { type: 'string' } },
      { id: 'd', name: 'd', meta: { type: 'string' } },
    ],
    rows: [
      { a: 1, b: 2, c: 'I', d: 'Row 1' },
      { a: 1, b: 5, c: 'J', d: 'Row 2' },
    ],
    meta: {
      type: ESQL_TABLE_TYPE,
    },
  };

  beforeEach(() => {
    // use the current fieldFormatRegistry
    const fieldFormatsRegistry = getFieldFormatsRegistry({
      uiSettings: { get: jest.fn() },
    } as unknown as CoreSetup);

    // attach the required aggsFormats to allow formatting special charts in esaggs
    fieldFormatsRegistry.register(
      getAggsFormats((serializedFieldFormat) =>
        fieldFormatsRegistry.deserialize(serializedFieldFormat)
      )
    );

    formatFactorySpy = jest.fn((mapping?: SerializedFieldFormat) => {
      const fieldFormat = fieldFormatsRegistry.deserialize(mapping);
      const originalConvert = fieldFormat.convertToText?.bind(fieldFormat) ?? ((v: unknown) => v);
      convertSpy = jest.fn((value) => originalConvert(value));
      fieldFormat.convertToText = convertSpy as typeof fieldFormat.convertToText;
      return fieldFormat;
    });

    jest.clearAllMocks();

    defaultProps = {
      data: dataPluginMock.createStartContract(),
      formatFactory: formatFactorySpy,
      timeZone: 'UTC',
      renderMode: 'view',
      chartsThemeService,
      chartsActiveCursorService,
      paletteService,
      minInterval: 50,
      onClickValue,
      onClickMultiValue,
      layerCellValueActions,
      onSelectRange,
      onAnnotationClick,
      syncColors: false,
      syncTooltips: false,
      syncCursor: true,
      eventAnnotationService: eventAnnotationServiceMock,
      renderComplete: jest.fn(),
      timeFormat: 'MMM D, YYYY @ HH:mm:ss.SSS',
      setChartSize: jest.fn(),
      onCreateAlertRule: jest.fn(),
    };
  });

  test('it renders line', async () => {
    const { args } = sampleArgs();

    const debugState = await renderChartWithDebugState({
      ...defaultProps,
      args: {
        ...args,
        layers: [{ ...(args.layers[0] as DataLayerConfig), seriesType: 'line' }],
      },
    });
    expect(debugState?.lines?.map(({ name }) => name)).toEqual([
      'Foo - Label A',
      'Bar - Label A',
      'Foo - Label B',
      'Bar - Label B',
    ]);
  });

  describe('date range', () => {
    const { data, args } = sampleArgs();

    const timeSampleLayer: DataLayerConfig = {
      layerId: 'timeLayer',
      type: 'dataLayer',
      layerType: LayerTypes.DATA,
      seriesType: 'line',
      isPercentage: false,
      isHorizontal: false,
      isStacked: false,
      xAccessor: 'c',
      accessors: ['a', 'b'],
      showLines: true,
      splitAccessors: ['d'],
      columnToLabel: '{"a": "Label A", "b": "Label B", "d": "Label D"}',
      xScaleType: 'time',
      isHistogram: false,
      palette: mockPaletteOutput,
      table: {
        ...data,
        columns: data.columns.map((c) =>
          c.id !== 'c'
            ? c
            : {
                ...c,
                meta: {
                  type: 'date',
                  source: 'esaggs',
                  sourceParams: {
                    type: 'date_histogram',
                    params: { used_interval: '1d' },
                    appliedTimeRange: {
                      from: '2019-01-02T05:00:00.000Z',
                      to: '2019-01-03T05:00:00.000Z',
                    },
                  },
                },
              }
        ),
      },
    };

    const multiLayerArgs = createArgsWithLayers([
      timeSampleLayer,
      { ...timeSampleLayer, seriesType: 'bar', xScaleType: 'time' },
    ]);

    test('it uses the full date range', () => {
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: [
              {
                ...(args.layers[0] as DataLayerConfig),
                seriesType: 'line',
                xScaleType: 'time',
                table: timeSampleLayer.table,
              },
            ],
          }}
          minInterval={undefined}
        />
      );
      expect(getLastProps(Settings)?.xDomain).toMatchInlineSnapshot(`
        Object {
          "max": 1546491600000,
          "min": 1546405200000,
          "minInterval": undefined,
        }
      `);
    });

    test('it uses passed in minInterval', () => {
      const table1 = createSampleDatatableWithRows([
        { a: 1, b: 2, c: '2019-01-02T05:00:00.000Z', d: 'Foo' },
      ]);
      const table2 = createSampleDatatableWithRows([]);

      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...multiLayerArgs,
            layers: [
              { ...(multiLayerArgs.layers[0] as DataLayerConfig), table: table1 },
              { ...(multiLayerArgs.layers[1] as DataLayerConfig), table: table2 },
            ],
          }}
        />
      );

      // real auto interval is 30mins = 1800000
      expect(getLastProps(Settings)?.xDomain).toMatchInlineSnapshot(`
        Object {
          "max": NaN,
          "min": NaN,
          "minInterval": 50,
        }
      `);
    });

    describe('axis time', () => {
      const defaultTimeLayer: DataLayerConfig = {
        layerId: 'defaultTimeLayer',
        type: 'dataLayer',
        layerType: LayerTypes.DATA,
        showLines: true,
        seriesType: 'line',
        isHorizontal: false,
        isStacked: false,
        isPercentage: false,
        xAccessor: 'c',
        accessors: ['a', 'b'],
        splitAccessors: ['d'],
        columnToLabel: '{"a": "Label A", "b": "Label B", "d": "Label D"}',
        xScaleType: 'time',
        isHistogram: true,
        palette: mockPaletteOutput,
        table: data,
      };

      const newData = {
        ...data,
        dateRange: {
          fromDate: new Date('2019-01-02T05:00:00.000Z'),
          toDate: new Date('2019-01-03T05:00:00.000Z'),
        },
      };

      test('it should disable the new time axis for a line time layer when isHistogram is set to false', () => {
        renderWithI18n(
          <XYChart
            {...defaultProps}
            args={{
              ...multiLayerArgs,
              layers: multiLayerArgs.layers.map((layer) => ({
                ...layer,
                table: newData,
              })),
            }}
          />
        );

        const axisStyle = getRenderedProps(Axis)[0].timeAxisLayerCount;

        // This prop is no longer set, since v70 Elastic Charts takes care of this internally.
        expect(axisStyle).toBe(undefined);
      });
      test('it should enable the new time axis for a line time layer when isHistogram is set to true', () => {
        const timeLayerArgs = createArgsWithLayers([defaultTimeLayer]);

        renderWithI18n(
          <XYChart
            {...defaultProps}
            args={{
              ...timeLayerArgs,
              layers: timeLayerArgs.layers.map((layer) => ({
                ...layer,
                table: newData,
              })),
            }}
          />
        );

        const axisStyle = getRenderedProps(Axis)[0].timeAxisLayerCount;

        // This prop is no longer set, since v70 Elastic Charts takes care of this internally.
        expect(axisStyle).toBe(undefined);
      });
      test('it should disable the new time axis for a vertical bar with break down dimension', () => {
        const timeLayer: DataLayerConfig = {
          ...defaultTimeLayer,
          seriesType: 'bar',
        };
        const timeLayerArgs = createArgsWithLayers([timeLayer]);

        renderWithI18n(
          <XYChart
            {...defaultProps}
            args={{
              ...timeLayerArgs,
              layers: timeLayerArgs.layers.map((layer) => ({
                ...layer,
                table: newData,
              })),
            }}
          />
        );

        const axisStyle = getRenderedProps(Axis)[0].timeAxisLayerCount;

        // This prop is no longer set, since v70 Elastic Charts takes care of this internally.
        expect(axisStyle).toBe(undefined);
      });

      test('it should enable the new time axis for a stacked vertical bar with break down dimension', () => {
        const timeLayer: DataLayerConfig = {
          ...defaultTimeLayer,
          seriesType: 'bar',
          isStacked: true,
        };
        const timeLayerArgs = createArgsWithLayers([timeLayer]);

        renderWithI18n(
          <XYChart
            {...defaultProps}
            args={{
              ...timeLayerArgs,
              layers: timeLayerArgs.layers.map((layer) => ({
                ...layer,
                table: newData,
              })),
            }}
          />
        );

        const axisStyle = getRenderedProps(Axis)[0].timeAxisLayerCount;

        // This prop is no longer set, since v70 Elastic Charts takes care of this internally.
        expect(axisStyle).toBe(undefined);
      });
    });
    describe('endzones', () => {
      const table = createSampleDatatableWithRows([
        { a: 1, b: 2, c: new Date('2021-04-22').valueOf(), d: 'Foo' },
        { a: 1, b: 2, c: new Date('2021-04-23').valueOf(), d: 'Foo' },
        { a: 1, b: 2, c: new Date('2021-04-24').valueOf(), d: 'Foo' },
      ]);
      const newData = {
        ...table,
        type: 'datatable',

        columns: table.columns.map((c) =>
          c.id !== 'c'
            ? c
            : {
                ...c,
                meta: {
                  type: 'date',
                  source: 'esaggs',
                  sourceParams: {
                    type: 'date_histogram',
                    params: { used_interval: '1d' },
                    appliedTimeRange: {
                      from: '2021-04-22T12:00:00.000Z',
                      to: '2021-04-24T12:00:00.000Z',
                    },
                  },
                },
              }
        ),
      };
      const timeArgs: XYProps = {
        ...args,
        layers: [
          {
            ...args.layers[0],
            type: 'dataLayer',
            seriesType: 'line',
            xScaleType: 'time',
            isHistogram: true,
            splitAccessors: undefined,
            table: newData,
          } as DataLayerConfig,
        ],
      };

      test('it extends interval if data is exceeding it', () => {
        renderWithI18n(
          <XYChart {...defaultProps} minInterval={24 * 60 * 60 * 1000} args={timeArgs} />
        );

        expect(getLastProps(Settings)?.xDomain).toEqual({
          // shortened to 24th midnight (elastic-charts automatically adds one min interval)
          max: new Date('2021-04-25').valueOf(),
          // extended to 22nd midnight because of first bucket
          min: new Date('2021-04-22').valueOf(),
          minInterval: 24 * 60 * 60 * 1000,
        });
      });

      const defaultTimeArgs = {
        ...timeArgs,
        layers: timeArgs.layers.map((layer) => ({
          ...layer,
          table: data,
        })),
      };

      test('it renders endzone component bridging gap between domain and extended domain', () => {
        renderWithI18n(
          <XYChart {...defaultProps} minInterval={24 * 60 * 60 * 1000} args={timeArgs} />
        );

        expect(getLastProps(Endzones)).toEqual(
          expect.objectContaining({
            domainStart: new Date('2021-04-22T12:00:00.000Z').valueOf(),
            domainEnd: new Date('2021-04-24T12:00:00.000Z').valueOf(),
            domainMin: new Date('2021-04-22').valueOf(),
            domainMax: new Date('2021-04-25').valueOf(),
          })
        );
      });

      test('should pass enabled histogram mode and min interval to endzones component', () => {
        renderWithI18n(
          <XYChart {...defaultProps} minInterval={24 * 60 * 60 * 1000} args={timeArgs} />
        );

        expect(getLastProps(Endzones)).toEqual(
          expect.objectContaining({
            interval: 24 * 60 * 60 * 1000,
            isFullBin: false,
          })
        );
      });

      test('should pass disabled histogram mode and min interval to endzones component', () => {
        renderWithI18n(
          <XYChart
            {...defaultProps}
            minInterval={24 * 60 * 60 * 1000}
            args={{
              ...args,
              layers: [
                {
                  ...(args.layers[0] as DataLayerConfig),
                  seriesType: 'bar',
                  xScaleType: 'time',
                  isHistogram: true,
                  table: newData,
                } as DataLayerConfig,
              ],
            }}
          />
        );

        expect(getLastProps(Endzones)).toEqual(
          expect.objectContaining({
            interval: 24 * 60 * 60 * 1000,
            isFullBin: true,
          })
        );
      });

      test('it does not render endzones if disabled via settings', () => {
        renderWithI18n(
          <XYChart
            {...defaultProps}
            minInterval={24 * 60 * 60 * 1000}
            args={{ ...defaultTimeArgs, hideEndzones: true }}
          />
        );

        expect(XyEndzones).not.toHaveBeenCalled();
      });
    });
  });

  describe('x axis extents', () => {
    const { args } = sampleArgs();

    test('it passes custom x axis extents to elastic-charts settings spec', () => {
      {
        renderWithI18n(
          <XYChart
            {...defaultProps}
            args={{
              ...args,

              layers: [
                {
                  ...(args.layers[0] as DataLayerConfig),
                  isHistogram: true,
                  xScaleType: 'ordinal',
                },
              ],
              xAxisConfig: {
                type: 'xAxisConfig',

                extent: {
                  type: 'axisExtentConfig',
                  mode: 'custom',
                  lowerBound: 123,
                  upperBound: 456,
                },
              },
            }}
          />
        );
        expect(getLastProps(Settings)?.xDomain).toEqual({
          min: 123,
          max: 456,
          minInterval: 50,
        });
      }
    });
  });

  describe('y axis extents', () => {
    const { args } = sampleArgs();

    test('it passes custom y axis extents to elastic-charts axis spec', () => {
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            yAxisConfigs: [
              {
                type: 'yAxisConfig',
                position: 'left',
                extent: {
                  type: 'axisExtentConfig',
                  mode: 'custom',
                  lowerBound: 123,
                  upperBound: 456,
                },
              },
            ],
          }}
        />
      );
      expect(getRenderedProps(Axis).find(({ id }) => id === 'left')?.domain).toEqual({
        fit: false,
        min: 123,
        max: 456,
        includeDataFromIds: [],
      });
    });

    test('it passes fit to bounds y axis extents to elastic-charts axis spec', () => {
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            yAxisConfigs: [
              {
                type: 'yAxisConfig',
                position: 'left',
                extent: {
                  type: 'axisExtentConfig',
                  mode: 'dataBounds',
                },
              },
            ],
          }}
        />
      );
      expect(getRenderedProps(Axis).find(({ id }) => id === 'left')?.domain).toEqual({
        fit: true,
        min: NaN,
        max: NaN,
        includeDataFromIds: [],
      });
    });

    test('it does not allow fit for area chart', () => {
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            yAxisConfigs: [
              {
                type: 'yAxisConfig',
                position: 'left',
                extent: {
                  type: 'axisExtentConfig',
                  mode: 'dataBounds',
                },
              },
            ],
            layers: [
              {
                ...(args.layers[0] as DataLayerConfig),
                seriesType: 'area',
              },
            ],
          }}
        />
      );
      expect(getRenderedProps(Axis).find(({ id }) => id === 'left')?.domain).toEqual({
        fit: false,
        min: NaN,
        max: NaN,
        includeDataFromIds: [],
      });
    });

    test('it does not allow positive lower bound for bar', () => {
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            yAxisConfigs: [
              {
                type: 'yAxisConfig',
                position: 'left',
                extent: {
                  type: 'axisExtentConfig',
                  mode: 'custom',
                  lowerBound: 123,
                  upperBound: 456,
                },
              },
            ],
          }}
        />
      );
      expect(getRenderedProps(Axis).find(({ id }) => id === 'left')?.domain).toEqual({
        fit: false,
        min: 123,
        max: 456,
        includeDataFromIds: [],
      });
    });

    test('it does include referenceLine values when in full extent mode', () => {
      const { args: refArgs } = sampleArgsWithReferenceLine();

      renderWithI18n(<XYChart {...defaultProps} args={refArgs} />);
      expect(getRenderedProps(Axis).find(({ id }) => id === 'left')?.domain).toEqual({
        fit: false,
        min: NaN,
        max: NaN,
        includeDataFromIds: ['referenceLine-a-referenceLine-a-rect'],
      });
    });
  });

  test('it has xDomain undefined if the x is not a time scale or a histogram', () => {
    const { args } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [
            {
              ...(args.layers[0] as DataLayerConfig),
              seriesType: 'line',
              xScaleType: 'linear',
            },
          ],
        }}
      />
    );
    const xDomain = getLastProps(Settings)?.xDomain;
    expect(xDomain).toEqual(undefined);
  });

  test('it uses min interval if interval is passed in and visualization is histogram', () => {
    const { args } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        minInterval={101}
        args={{
          ...args,
          layers: [
            {
              ...(args.layers[0] as DataLayerConfig),
              seriesType: 'line',
              xScaleType: 'linear',
              isHistogram: true,
            },
          ],
        }}
      />
    );
    expect(getLastProps(Settings)?.xDomain).toEqual({
      minInterval: 101,
      min: NaN,
      max: NaN,
    });
  });

  test('disabled legend values by default', () => {
    const { args } = sampleArgs();
    renderWithI18n(<XYChart {...defaultProps} args={args} />);
    expect(getLastProps(Settings)?.legendValues).toEqual([]);
  });

  test('ignores legend extra for ordinal chart', () => {
    const { args } = sampleArgs();
    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          legend: { ...args.legend, legendStats: [LegendValue.CurrentAndLastValue] },
        }}
      />
    );
    expect(getLastProps(Settings)?.legendValues).toEqual([]);
  });

  test('shows legend extra for histogram chart', () => {
    const { args } = sampleArgs();
    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          legend: {
            ...args.legend,
            legendStats: [LegendValue.CurrentAndLastValue],
          },
          layers: [dateHistogramLayer],
        }}
      />
    );
    expect(getLastProps(Settings)?.legendValues).toEqual([LegendValue.CurrentAndLastValue]);
  });

  test('applies the mark size ratio', () => {
    const { args } = sampleArgs();
    const markSizeRatioArg = { markSizeRatio: 50 };
    renderWithI18n(<XYChart {...defaultProps} args={{ ...args, ...markSizeRatioArg }} />);
    expect(getLastProps(Settings)?.theme).toEqual(
      expect.arrayContaining([expect.objectContaining(markSizeRatioArg)])
    );
  });

  test('applies the mark size accessor', () => {
    const { args } = sampleArgs();
    const markSizeAccessorArg = { markSizeAccessor: 'b' };
    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{ ...args, layers: [{ ...args.layers[0], ...markSizeAccessorArg }] }}
      />
    );
    const [lineArea] = getRenderedProps<SeriesSpec>(LineSeries);
    expect(lineArea.markSizeAccessor).toEqual(markSizeAccessorArg.markSizeAccessor);
    const expectedSeriesStyle = expect.objectContaining({
      point: expect.objectContaining({
        visible: 'always',
        fill: ColorVariant.Series,
      }),
    });

    expect(lineArea.areaSeriesStyle).toEqual(expectedSeriesStyle);
    expect(lineArea.lineSeriesStyle).toEqual(expectedSeriesStyle);
  });

  test('applies the line width to the chart', () => {
    const { args } = sampleArgs();
    const lineWidthArg = { lineWidth: 10 };
    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{ ...args, layers: [{ ...args.layers[0], ...lineWidthArg }] }}
      />
    );
    const [lineArea] = getRenderedProps<SeriesSpec>(LineSeries);
    const expectedSeriesStyle = expect.objectContaining({
      line: expect.objectContaining({ strokeWidth: lineWidthArg.lineWidth }),
    });

    expect(lineArea.areaSeriesStyle).toEqual(expectedSeriesStyle);
    expect(lineArea.lineSeriesStyle).toEqual(expectedSeriesStyle);
  });

  describe('point visibility in line/area chart', () => {
    const getAreaLinePointStyles = ({
      pointVisibility,
      showPoints,
    }: {
      pointVisibility?: PointVisibility;
      showPoints?: boolean;
    }) => {
      const { args } = sampleArgs();
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            pointVisibility,
            layers: [{ ...(args.layers[0] as DataLayerConfig), showPoints }],
          }}
        />
      );
      const [lineArea] = getRenderedProps<SeriesSpec>(LineSeries);
      return {
        areaPointStyle: (lineArea.areaSeriesStyle as AreaSeriesStyle).point as PointStyle,
        linePointStyle: (lineArea.lineSeriesStyle as LineSeriesStyle).point as PointStyle,
      };
    };

    test(`should be 'auto' when pointVisibility is 'auto'`, () => {
      const { areaPointStyle, linePointStyle } = getAreaLinePointStyles({
        pointVisibility: 'auto',
      });

      expect(areaPointStyle.visible).toBe('auto');
      expect(linePointStyle.visible).toBe('auto');
    });

    test(`should be 'always' when pointVisibility is undefined and showPoints is 'true'`, () => {
      const { areaPointStyle, linePointStyle } = getAreaLinePointStyles({
        showPoints: true,
      });

      expect(areaPointStyle.visible).toBe('always');
      expect(linePointStyle.visible).toBe('always');
    });

    test(`should be 'never' when pointVisibility is undefined and showPoints is 'false'`, () => {
      const { areaPointStyle, linePointStyle } = getAreaLinePointStyles({
        showPoints: false,
      });

      expect(areaPointStyle.visible).toBe('never');
      expect(linePointStyle.visible).toBe('never');
    });
  });

  describe('area fill in area chart', () => {
    const getAreaStyle = ({
      areaFill,
      fillOpacity,
      isStacked = false,
    }: {
      areaFill?: 'solid' | 'gradient';
      fillOpacity?: number;
      isStacked?: boolean;
    }) => {
      const { args } = sampleArgs();
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            areaFill,
            fillOpacity,
            layers: [{ ...(args.layers[0] as DataLayerConfig), seriesType: 'area', isStacked }],
          }}
        />
      );
      const [areaSeries] = getRenderedProps(AreaSeries);
      return (areaSeries.areaSeriesStyle as AreaSeriesStyle).area;
    };

    test('applies gradient fill when areaFill is gradient', () => {
      const areaStyle = getAreaStyle({ areaFill: 'gradient', fillOpacity: 0.5 });

      expect(areaStyle?.gradient).toEqual(
        expect.objectContaining({
          type: 'linear',
          stops: expect.any(Array),
        })
      );
      expect(areaStyle?.opacity).toBe(0.5);
    });

    test('does not apply gradient when areaFill is solid', () => {
      const areaStyle = getAreaStyle({ areaFill: 'solid', fillOpacity: 0.5 });

      expect(areaStyle?.gradient).toBeUndefined();
      expect(areaStyle?.opacity).toBe(0.5);
    });

    test('applies fill opacity', () => {
      const areaStyle = getAreaStyle({ fillOpacity: 0.5 });
      expect(areaStyle?.gradient).toBeUndefined();
      expect(areaStyle?.opacity).toBe(0.5);
    });

    test('does not apply area styling when both areaFill and fillOpacity are omitted', () => {
      const areaStyle = getAreaStyle({});
      expect(areaStyle).toBeUndefined();
    });
  });

  test('applies point radius to the chart', () => {
    const pointsRadius = 10;
    const { args } = sampleArgs();
    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [{ ...(args.layers[0] as DataLayerConfig), pointsRadius }],
        }}
      />
    );
    const [lineArea] = getRenderedProps<SeriesSpec>(LineSeries);
    const expectedSeriesStyle = expect.objectContaining({
      point: expect.objectContaining({
        radius: pointsRadius,
      }),
    });
    expect(lineArea.areaSeriesStyle).toEqual(expectedSeriesStyle);
    expect(lineArea.lineSeriesStyle).toEqual(expectedSeriesStyle);
  });

  test('changes lines visibility at the chart', () => {
    const checkIfLinesVisibilityIsApplied = (showLines: boolean) => {
      const { args } = sampleArgs();
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: [{ ...(args.layers[0] as DataLayerConfig), showLines }],
          }}
        />
      );
      const [lineArea] = getRenderedProps<SeriesSpec>(LineSeries);
      const expectedSeriesStyle = expect.objectContaining({
        line: expect.objectContaining({
          visible: showLines,
        }),
      });
      expect(lineArea.areaSeriesStyle).toEqual(expectedSeriesStyle);
      expect(lineArea.lineSeriesStyle).toEqual(expectedSeriesStyle);
    };

    checkIfLinesVisibilityIsApplied(true);
    checkIfLinesVisibilityIsApplied(false);
  });

  test('it renders bar', async () => {
    const { args } = sampleArgs();
    const debugState = await renderChartWithDebugState({
      ...defaultProps,
      args: {
        ...args,
        layers: [{ ...(args.layers[0] as DataLayerConfig), seriesType: 'bar' }],
      },
    });
    expect(debugState?.bars?.map(({ name }) => name)).toEqual([
      'Foo - Label A',
      'Bar - Label A',
      'Foo - Label B',
      'Bar - Label B',
    ]);
  });

  test('it renders area', async () => {
    const { args } = sampleArgs();
    const debugState = await renderChartWithDebugState({
      ...defaultProps,
      args: {
        ...args,
        layers: [{ ...(args.layers[0] as DataLayerConfig), seriesType: 'area' }],
      },
    });
    expect(debugState?.areas?.map(({ name }) => name)).toEqual([
      'Foo - Label A',
      'Bar - Label A',
      'Foo - Label B',
      'Bar - Label B',
    ]);
  });

  test('it renders horizontal bar', async () => {
    const { args } = sampleArgs();
    const debugState = await renderChartWithDebugState({
      ...defaultProps,
      args: {
        ...args,
        layers: [{ ...(args.layers[0] as DataLayerConfig), isHorizontal: true, seriesType: 'bar' }],
      },
    });
    expect(debugState?.bars?.map(({ name }) => name)).toEqual([
      'Foo - Label A',
      'Bar - Label A',
      'Foo - Label B',
      'Bar - Label B',
    ]);
    expect(debugState?.axes?.x[0].position).toEqual(Position.Left);
  });

  describe('adds bar width safeguard on sparse categorical charts', () => {
    const getBarRectStyle = (rows: DatatableRow[], xScaleType: 'ordinal' | 'time' = 'ordinal') => {
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={createArgsWithLayers({
            ...sampleLayer,
            seriesType: 'bar',
            xAccessor: 'b',
            xScaleType,
            table: createSampleDatatableWithRows(rows),
          })}
        />
      );
      const [themeOverrides] = getLastProps(Settings)?.theme as PartialTheme[];
      return themeOverrides.barSeriesStyle?.rect;
    };

    test('caps bar width at 50% of the band for a single category', () => {
      const rect = getBarRectStyle([{ v: 1, b: 'A' }]);
      expect(rect?.widthPixel).toBe(400);
      expect(rect?.widthRatio).toBe(0.5);
    });

    test('caps bar width at 90% of the band for two categories', () => {
      const rect = getBarRectStyle([
        { v: 1, b: 'A' },
        { v: 2, b: 'B' },
      ]);
      expect(rect?.widthPixel).toBe(400);
      expect(rect?.widthRatio).toBe(0.9);
    });

    test('only caps the pixel width for three or more categories', () => {
      const rect = getBarRectStyle([
        { v: 1, b: 'A' },
        { v: 2, b: 'B' },
        { v: 3, b: 'C' },
      ]);
      expect(rect).toEqual({ widthPixel: 400 });
    });

    test('does not cap bar width on non-categorical x axes', () => {
      const rect = getBarRectStyle([{ v: 1, d: 1652034840000 }], 'time');
      expect(rect).toBeUndefined();
    });
  });

  test('it renders regular bar empty placeholder for no results', () => {
    const { data, args } = sampleArgs();
    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: args.layers.map((layer) => ({ ...layer, table: { ...data, rows: [] } })),
        }}
      />
    );

    expect(BarSeries).not.toHaveBeenCalled();
    expect(screen.getByTestId('emptyPlaceholder')).toBeInTheDocument();
  });

  test('it renders empty placeholder for no results with references layer', () => {
    const { data, args } = sampleArgsWithReferenceLine();
    const emptyDataLayers = args.layers.map((layer) => {
      if (layer.type === 'dataLayer') {
        return { ...layer, table: { ...data, rows: [] } };
      } else {
        return layer;
      }
    });
    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: emptyDataLayers,
        }}
      />
    );

    expect(BarSeries).not.toHaveBeenCalled();
    expect(screen.getByTestId('emptyPlaceholder')).toBeInTheDocument();
  });

  test('onBrushEnd returns correct context data for date histogram data', () => {
    const { args } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [dateHistogramLayer],
        }}
      />
    );
    getLastProps(Settings)?.onBrushEnd?.({ x: [1585757732783, 1585758880838] });

    expect(onSelectRange).toHaveBeenCalledWith({
      column: 0,
      table: dateHistogramData,
      range: [1585757732783, 1585758880838],
    });
  });

  test('onBrushEnd returns correct context data for number histogram data', () => {
    const { args } = sampleArgs();

    const numberHistogramData: Datatable = {
      type: 'datatable',
      rows: [
        {
          xAccessorId: 5,
          yAccessorId: 1,
        },
        {
          xAccessorId: 7,
          yAccessorId: 1,
        },
        {
          xAccessorId: 8,
          yAccessorId: 1,
        },
        {
          xAccessorId: 10,
          yAccessorId: 1,
        },
      ],
      columns: [
        {
          id: 'xAccessorId',
          name: 'bytes',
          meta: { type: 'number' },
        },
        {
          id: 'yAccessorId',
          name: 'Count of records',
          meta: { type: 'number' },
        },
      ],
    };

    const numberLayer: DataLayerConfig = {
      layerId: 'numberLayer',
      type: 'dataLayer',
      layerType: LayerTypes.DATA,
      simpleView: false,
      showLines: true,
      xAccessor: 'xAccessorId',
      xScaleType: 'linear',
      isHistogram: true,
      isHorizontal: false,
      isStacked: true,
      seriesType: 'bar',
      isPercentage: false,
      accessors: ['yAccessorId'],
      palette: mockPaletteOutput,
      table: numberHistogramData,
    };

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [numberLayer],
        }}
      />
    );

    getLastProps(Settings)?.onBrushEnd?.({ x: [5, 8] });

    expect(onSelectRange).toHaveBeenCalledWith({
      column: 0,
      table: numberHistogramData,
      range: [5, 8],
    });
  });

  test('onBrushEnd does not select a range for ES|QL number histogram data', () => {
    const { args } = sampleArgs();

    const esqlNumberHistogramData: Datatable = {
      type: 'datatable',
      meta: { type: ESQL_TABLE_TYPE },
      rows: [
        { xAccessorId: 0, yAccessorId: 1 },
        { xAccessorId: 1000, yAccessorId: 3 },
      ],
      columns: [
        {
          id: 'xAccessorId',
          name: 'b',
          meta: { type: 'number', esMeta: { bucket: { interval: 1000 } } },
        },
        {
          id: 'yAccessorId',
          name: 'count',
          meta: { type: 'number' },
        },
      ],
    };

    const esqlNumberLayer: DataLayerConfig = {
      layerId: 'esqlNumberLayer',
      type: 'dataLayer',
      layerType: LayerTypes.DATA,
      simpleView: false,
      showLines: true,
      xAccessor: 'xAccessorId',
      xScaleType: 'linear',
      isHistogram: true,
      isHorizontal: false,
      isStacked: true,
      seriesType: 'bar',
      isPercentage: false,
      accessors: ['yAccessorId'],
      palette: mockPaletteOutput,
      table: esqlNumberHistogramData,
    };

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [esqlNumberLayer],
        }}
      />
    );

    getLastProps(Settings)?.onBrushEnd?.({ x: [0, 2000] });

    expect(onSelectRange).not.toHaveBeenCalled();
  });

  test('onBrushEnd is not set on non-interactive mode', () => {
    const { args } = sampleArgs();

    renderWithI18n(<XYChart {...defaultProps} args={args} interactive={false} />);

    expect(getLastProps(Settings)?.onBrushEnd).toBeUndefined();
  });

  test('allowBrushingLastHistogramBin is true for date histogram data', () => {
    const { args } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [dateHistogramLayer],
        }}
      />
    );
    expect(getLastProps(Settings)?.allowBrushingLastHistogramBin).toEqual(true);
  });

  test('should not render tooltip header if no x axis', () => {
    const { args, data } = sampleArgs();
    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [
            {
              layerId: 'first',
              type: 'dataLayer',
              layerType: LayerTypes.DATA,
              seriesType: 'line',
              isHorizontal: false,
              isStacked: false,
              isPercentage: false,
              showLines: true,
              xAccessor: undefined,
              accessors: ['a', 'b'],
              columnToLabel: '{"a": "Label A", "b": "Label B", "d": "Label D"}',
              xScaleType: 'ordinal',
              isHistogram: false,
              palette: mockPaletteOutput,
              table: data,
            },
          ],
          detailedTooltip: false,
        }}
      />
    );
    const tooltip = getLastProps(Tooltip);
    const headerFormatter = tooltip?.headerFormatter;
    expect(headerFormatter).toBeUndefined();
  });

  test('onElementClick returns correct context data', () => {
    const geometry: GeometryValue = { x: 5, y: 1, accessor: 'y1', mark: null, datum: {} };
    const series = {
      key: 'spec{d}yAccessor{d}splitAccessors{b-2}',
      specId: 'd',
      yAccessor: 'd',
      splitAccessors: new Map().set('b', 2),
      seriesKeys: [2, 'd'],
    };

    const { args, data } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [
            {
              layerId: 'first',
              type: 'dataLayer',
              layerType: LayerTypes.DATA,
              isHistogram: true,
              seriesType: 'bar',
              isStacked: true,
              isHorizontal: false,
              isPercentage: false,
              showLines: true,
              xAccessor: 'b',
              xScaleType: 'time',
              splitAccessors: ['b'],
              accessors: ['d'],
              columnToLabel: '{"a": "Label A", "b": "Label B", "d": "Label D"}',
              palette: mockPaletteOutput,
              table: data,
            },
          ],
        }}
      />
    );

    getLastProps(Settings)?.onElementClick?.([[geometry, series as XYChartSeriesIdentifier]]);

    expect(onClickValue).toHaveBeenCalledWith({
      data: [
        {
          column: 1,
          row: 1,
          table: data,
          value: 5,
        },
        {
          column: 1,
          row: 0,
          table: data,
          value: 2,
        },
      ],
    });
  });

  test('onElementClick builds the filter from the regular series hit when a non-clickable overlay point is hit first', () => {
    const geometry: GeometryValue = { x: 5, y: 1, accessor: 'y1', mark: null, datum: {} };
    const series = {
      key: 'spec{d}yAccessor{d}splitAccessors{b-2}',
      specId: 'd',
      yAccessor: 'd',
      splitAccessors: new Map().set('b', 2),
      seriesKeys: [2, 'd'],
    };
    const overlay: XYOverlay = {
      type: 'points',
      id: 'test.overlay',
      layerId: 'first',
      title: 'Overlay',
      data: [{ x: 999, d: 1 }],
      xAccessor: 'x',
      yAccessor: 'd',
      clickable: false,
    };
    const overlayGeometry: GeometryValue = {
      x: 999,
      y: 1,
      accessor: 'y1',
      mark: null,
      datum: overlay.data[0],
    };
    const overlaySeries = {
      key: getOverlaySpecId(overlay),
      specId: getOverlaySpecId(overlay),
      yAccessor: 'd',
      splitAccessors: new Map(),
      seriesKeys: ['d'],
    };

    const { args, data } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        overlays$={new BehaviorSubject<readonly XYOverlay[]>([overlay])}
        args={{
          ...args,
          layers: [
            {
              layerId: 'first',
              type: 'dataLayer',
              layerType: LayerTypes.DATA,
              isHistogram: true,
              seriesType: 'bar',
              isStacked: true,
              isHorizontal: false,
              isPercentage: false,
              showLines: true,
              xAccessor: 'b',
              xScaleType: 'time',
              splitAccessors: ['b'],
              accessors: ['d'],
              columnToLabel: '{"a": "Label A", "b": "Label B", "d": "Label D"}',
              palette: mockPaletteOutput,
              table: data,
            },
          ],
        }}
      />
    );

    getLastProps(Settings)?.onElementClick?.([
      [overlayGeometry, overlaySeries as XYChartSeriesIdentifier],
      [geometry, series as XYChartSeriesIdentifier],
    ]);

    expect(onClickValue).toHaveBeenCalledWith({
      data: [
        { column: 1, row: 1, table: data, value: 5 },
        { column: 1, row: 0, table: data, value: 2 },
      ],
    });
  });

  test('onElementClick returns correct context data for date histogram', () => {
    const geometry: GeometryValue = {
      x: 1585758120000,
      y: 1,
      accessor: 'y1',
      mark: null,
      datum: {},
    };
    const series = {
      key: 'spec{d}yAccessor{d}splitAccessors{b-2}',
      specId: 'd',
      yAccessor: 'yAccessorId',
      splitAccessors: {},
      seriesKeys: ['yAccessorId'],
    };

    const { args } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [dateHistogramLayer],
        }}
      />
    );

    getLastProps(Settings)?.onElementClick?.([[geometry, series as XYChartSeriesIdentifier]]);

    expect(onClickValue).toHaveBeenCalledWith({
      data: [
        {
          column: 0,
          row: 0,
          table: dateHistogramData,
          value: 1585758120000,
        },
      ],
    });
  });

  test('onElementClick returns correct context data for numeric histogram', () => {
    const { args } = sampleArgs();

    const numberHistogramData: Datatable = {
      type: 'datatable',
      rows: [
        {
          xAccessorId: 5,
          yAccessorId: 1,
        },
        {
          xAccessorId: 7,
          yAccessorId: 1,
        },
        {
          xAccessorId: 8,
          yAccessorId: 1,
        },
        {
          xAccessorId: 10,
          yAccessorId: 1,
        },
      ],
      columns: [
        {
          id: 'xAccessorId',
          name: 'bytes',
          meta: { type: 'number' },
        },
        {
          id: 'yAccessorId',
          name: 'Count of records',
          meta: { type: 'number' },
        },
      ],
    };

    const numberLayer: DataLayerConfig = {
      layerId: 'numberLayer',
      type: 'dataLayer',
      layerType: LayerTypes.DATA,
      showLines: true,
      simpleView: false,
      xAccessor: 'xAccessorId',
      xScaleType: 'linear',
      isHistogram: true,
      isPercentage: false,
      seriesType: 'bar',
      isStacked: true,
      isHorizontal: false,
      accessors: ['yAccessorId'],
      palette: mockPaletteOutput,
      table: numberHistogramData,
    };

    const geometry: GeometryValue = {
      x: 5,
      y: 1,
      accessor: 'y1',
      mark: null,
      datum: {},
    };
    const series = {
      key: 'spec{d}yAccessor{d}splitAccessors{b-2}',
      specId: 'd',
      yAccessor: 'yAccessorId',
      splitAccessors: {},
      seriesKeys: ['yAccessorId'],
    };

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [numberLayer],
        }}
      />
    );

    getLastProps(Settings)?.onElementClick?.([[geometry, series as XYChartSeriesIdentifier]]);

    expect(onClickValue).toHaveBeenCalledWith({
      data: [
        {
          column: 0,
          row: 0,
          table: numberHistogramData,
          value: 5,
        },
      ],
      timeFieldName: undefined,
    });
  });

  test('returns correct original data for ordinal x axis with special formatter', () => {
    const geometry: GeometryValue = { x: 'BAR', y: 1, accessor: 'y1', mark: null, datum: {} };
    const series = {
      key: 'spec{d}yAccessor{d}splitAccessors{b-2}',
      specId: 'd',
      yAccessor: 'a',
      splitAccessors: {},
      seriesKeys: ['a'],
    };

    const { args, data } = sampleArgs();

    // apply a formatter to the `d` x Accessor column
    const columns: DatatableColumn[] = data.columns.map((c) => {
      if (c.id === 'd') {
        return {
          ...c,
          meta: {
            type: 'string',
            params: {
              id: 'terms',
              params: {
                id: 'string',
                params: {
                  transform: 'upper',
                },
              },
            },
          },
        };
      }
      return c;
    });

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [
            {
              layerId: 'first',
              type: 'dataLayer',
              layerType: LayerTypes.DATA,
              seriesType: 'line',
              isHorizontal: false,
              isStacked: false,
              isPercentage: false,
              showLines: true,
              xAccessor: 'd',
              accessors: ['a', 'b'],
              columnToLabel: '{"a": "Label A", "b": "Label B", "d": "Label D"}',
              xScaleType: 'ordinal',
              isHistogram: false,
              palette: mockPaletteOutput,
              table: { ...data, columns },
            },
          ],
        }}
      />
    );

    getLastProps(Settings)?.onElementClick?.([[geometry, series as XYChartSeriesIdentifier]]);

    expect(onClickValue).toHaveBeenCalledWith({
      data: [
        {
          column: 3,
          row: 1,
          table: { ...data, columns },
          value: 'Bar',
        },
      ],
    });
  });

  test('sets up correct yScaleType equal to binary_linear for bytes formatting', () => {
    const { args, data } = sampleArgs();

    const [firstCol, ...rest] = data.columns;
    const newData: Datatable = {
      ...data,
      columns: [
        {
          ...firstCol,
          meta: {
            type: 'number',
            params: { id: 'bytes', params: { pattern: '0,0.00b' } },
          },
        },
        ...rest,
      ],
    };

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [
            {
              layerId: 'first',
              type: 'dataLayer',
              layerType: LayerTypes.DATA,
              showLines: true,
              seriesType: 'line',
              isHorizontal: false,
              isStacked: false,
              isPercentage: false,
              xAccessor: 'd',
              accessors: ['a', 'b'],
              columnToLabel: '{"a": "Label A", "b": "Label B", "d": "Label D"}',
              xScaleType: 'ordinal',
              isHistogram: false,
              palette: mockPaletteOutput,
              table: newData,
            },
          ],
        }}
      />
    );

    expect(getRenderedProps(LineSeries)[0].yScaleType).toEqual('linear_binary');
  });

  test('allowBrushingLastHistogramBin should be fakse for ordinal data', () => {
    const { args, data } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [
            {
              layerId: 'first',
              type: 'dataLayer',
              layerType: LayerTypes.DATA,
              showLines: true,
              seriesType: 'line',
              isHorizontal: false,
              isStacked: false,
              isPercentage: false,
              xAccessor: 'd',
              accessors: ['a', 'b'],
              columnToLabel: '{"a": "Label A", "b": "Label B", "d": "Label D"}',
              xScaleType: 'ordinal',
              isHistogram: false,
              palette: mockPaletteOutput,
              table: data,
            },
          ],
        }}
      />
    );

    expect(getLastProps(Settings)?.allowBrushingLastHistogramBin).toEqual(false);
  });

  test('onElementClick is not triggering event on non-interactive mode', () => {
    const { args } = sampleArgs();

    renderWithI18n(<XYChart {...defaultProps} args={args} interactive={false} />);

    expect(getLastProps(Settings)?.onElementClick).toBeUndefined();
  });

  test('legendAction is not triggering event on non-interactive mode', () => {
    const { args } = sampleArgs();

    renderWithI18n(<XYChart {...defaultProps} args={args} interactive={false} />);

    expect(getLastProps(Settings)?.legendAction).toBeUndefined();
  });

  test('legendAction is triggering event on ES|QL charts when unified search is on KQL/Lucene mode', () => {
    const { args } = sampleArgs();

    const newArgs = {
      ...args,
      layers: args.layers.map((l) => ({
        ...l,
        table: dataFromESQL,
      })),
    };
    const dataMock = dataPluginMock.createStartContract();
    const newProps = {
      ...defaultProps,
      data: {
        ...dataMock,
        query: {
          ...dataMock.query,
          queryString: {
            ...dataMock.query.queryString,
            getQuery: () => ({
              language: 'kuery',
              query: 'field:value',
            }),
          },
        },
      },
    };
    renderWithI18n(<XYChart {...newProps} args={newArgs} interactive={true} />);

    expect(getLastProps(Settings)?.legendAction).toBeDefined();
  });

  test('legendAction is triggering event on ES|QL charts when unified search is on ES|QL mode', () => {
    const { args } = sampleArgs();

    const newArgs = {
      ...args,
      layers: args.layers.map((l) => ({
        ...l,
        table: dataFromESQL,
      })),
    };
    const dataMock = dataPluginMock.createStartContract();
    const newProps = {
      ...defaultProps,
      data: {
        ...dataMock,
        query: {
          ...dataMock.query,
          queryString: {
            ...dataMock.query.queryString,
            getQuery: () => ({
              esql: 'FROM "index-pattern" WHERE "field" = "value"',
            }),
          },
        },
      },
    };
    renderWithI18n(<XYChart {...newProps} args={newArgs} interactive={true} />);

    expect(getLastProps(Settings)?.legendAction).toBeDefined();
  });

  test('it renders stacked bar', () => {
    const { args } = sampleArgs();
    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [{ ...(args.layers[0] as DataLayerConfig), seriesType: 'bar', isStacked: true }],
        }}
      />
    );
    const barSeries = getRenderedProps(BarSeries);
    expect(barSeries).toHaveLength(2);
    expect(barSeries[0].stackAccessors).toHaveLength(1);
    expect(barSeries[1].stackAccessors).toHaveLength(1);
  });

  test('it renders stacked area', () => {
    const { args } = sampleArgs();
    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [{ ...(args.layers[0] as DataLayerConfig), seriesType: 'area', isStacked: true }],
        }}
      />
    );
    const areaSeries = getRenderedProps(AreaSeries);
    expect(areaSeries).toHaveLength(2);
    expect(areaSeries[0].stackAccessors).toHaveLength(1);
    expect(areaSeries[1].stackAccessors).toHaveLength(1);
  });

  test('it renders stacked horizontal bar', async () => {
    const { args } = sampleArgs();
    const debugState = await renderChartWithDebugState({
      ...defaultProps,
      args: {
        ...args,
        layers: [
          {
            ...(args.layers[0] as DataLayerConfig),
            seriesType: 'bar',
            isStacked: true,
            isHorizontal: true,
          },
        ],
      },
    });
    const barSeries = getRenderedProps(BarSeries);
    expect(barSeries).toHaveLength(2);
    expect(barSeries[0].stackAccessors).toHaveLength(1);
    expect(barSeries[1].stackAccessors).toHaveLength(1);
    expect(debugState?.axes?.x[0].position).toEqual(Position.Left);
  });

  test('it renders stacked bar empty placeholder for no results', () => {
    const { args } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [
            {
              ...(args.layers[0] as DataLayerConfig),
              table: {
                ...(args.layers[0] as DataLayerConfig).table,
                rows: [],
              },
              xAccessor: undefined,
              splitAccessors: ['e'],
              seriesType: 'bar',
              isStacked: true,
            },
          ],
        }}
      />
    );

    expect(DataLayers).not.toHaveBeenCalled();
    expect(screen.getByTestId('emptyPlaceholder')).toBeInTheDocument();
  });

  test('it passes time zone to the series', () => {
    const { args } = sampleArgs();
    renderWithI18n(<XYChart {...defaultProps} args={args} timeZone="CEST" />);

    const lineSeries = getRenderedProps(LineSeries);
    expect(lineSeries[0].timeZone).toEqual('CEST');
    expect(lineSeries[1].timeZone).toEqual('CEST');
  });

  test('it applies histogram mode to the series for single series', () => {
    const { args } = sampleArgs();
    const firstLayer: DataLayerConfig = {
      ...args.layers[0],
      accessors: ['b'],
      seriesType: 'bar',
      isHistogram: true,
    } as DataLayerConfig;
    delete firstLayer.splitAccessors;
    renderWithI18n(<XYChart {...defaultProps} args={{ ...args, layers: [firstLayer] }} />);
    expect(getRenderedProps(BarSeries)[0].enableHistogramMode).toEqual(true);
  });

  test('it does not apply histogram mode to more than one bar series for unstacked bar chart', () => {
    const { args } = sampleArgs();
    const firstLayer: DataLayerConfig = {
      ...args.layers[0],
      seriesType: 'bar',
      isHistogram: true,
    } as DataLayerConfig;
    delete firstLayer.splitAccessors;
    renderWithI18n(<XYChart {...defaultProps} args={{ ...args, layers: [firstLayer] }} />);

    const barSeries = getRenderedProps(BarSeries);
    expect(barSeries[0].enableHistogramMode).toEqual(false);
    expect(barSeries[1].enableHistogramMode).toEqual(false);
  });

  test('it applies histogram mode to more than one the series for unstacked line/area chart', () => {
    const { args } = sampleArgs();
    const firstLayer: DataLayerConfig = {
      ...args.layers[0],
      seriesType: 'line',
      isHistogram: true,
    } as DataLayerConfig;
    delete firstLayer.splitAccessors;
    const secondLayer: DataLayerConfig = {
      ...args.layers[0],
      seriesType: 'line',
      isHistogram: true,
    } as DataLayerConfig;
    delete secondLayer.splitAccessors;
    renderWithI18n(
      <XYChart {...defaultProps} args={{ ...args, layers: [firstLayer, secondLayer] }} />
    );

    const lineSeries = getRenderedProps<SeriesSpec>(LineSeries);
    expect(lineSeries[0].enableHistogramMode).toEqual(true);
    expect(lineSeries[1].enableHistogramMode).toEqual(true);
  });

  test('it applies histogram mode to the series for stacked series', () => {
    const { args } = sampleArgs();
    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [
            {
              ...(args.layers[0] as DataLayerConfig),
              seriesType: 'bar',
              isStacked: true,
              isHistogram: true,
            },
          ],
        }}
      />
    );

    const barSeries = getRenderedProps(BarSeries);
    expect(barSeries[0].enableHistogramMode).toEqual(true);
    expect(barSeries[1].enableHistogramMode).toEqual(true);
  });

  test('it does not apply histogram mode for splitted series', () => {
    const { args } = sampleArgs();
    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [
            { ...(args.layers[0] as DataLayerConfig), seriesType: 'bar', isHistogram: true },
          ],
        }}
      />
    );

    const barSeries = getRenderedProps(BarSeries);
    expect(barSeries[0].enableHistogramMode).toEqual(false);
    expect(barSeries[1].enableHistogramMode).toEqual(false);
  });

  describe('y axes', () => {
    const args = createArgsWithLayers();
    const layer = args.layers[0] as DataLayerConfig;

    test('single axis if possible', () => {
      const newArgs = {
        ...args,
        layers: args.layers.map((l) => ({
          ...layer,
          table: dataWithoutFormats,
        })),
      };
      getRenderedComponent(newArgs);
      const axes = getRenderedProps(Axis);
      expect(axes).toHaveLength(2);
    });

    test('multiple axes because of config', () => {
      const newArgs: XYProps = {
        ...args,
        layers: [
          {
            ...layer,
            accessors: ['a', 'b'],
            decorations: [
              {
                type: 'dataDecorationConfig',
                forAccessor: 'a',
                axisId: '1',
              },
              {
                type: 'dataDecorationConfig',
                forAccessor: 'b',
                axisId: '2',
              },
            ],
            table: dataWithoutFormats,
          },
        ],
        yAxisConfigs: [
          {
            type: 'yAxisConfig',
            id: '1',
            position: 'left',
          },
          {
            type: 'yAxisConfig',
            id: '2',
            position: 'right',
          },
        ],
      };

      getRenderedComponent(newArgs);
      const axes = getRenderedProps(Axis);
      expect(axes).toHaveLength(3);

      const lineSeries = getRenderedProps(LineSeries);
      expect(lineSeries[0].groupId).toEqual(axes[1].groupId);
      expect(lineSeries[1].groupId).toEqual(axes[2].groupId);
    });

    test('multiple axes because of incompatible formatters', () => {
      const newArgs: XYProps = {
        ...args,
        layers: [
          {
            ...layer,
            accessors: ['c', 'd'],
            table: dataWithFormats,
          },
        ],
      };

      getRenderedComponent(newArgs);
      const axes = getRenderedProps(Axis);
      expect(axes).toHaveLength(3);

      const lineSeries = getRenderedProps(LineSeries);
      expect(lineSeries[0].groupId).toEqual(axes[1].groupId);
      expect(lineSeries[1].groupId).toEqual(axes[2].groupId);
    });

    test('single axis despite different formatters if enforced', () => {
      const newArgs: XYProps = {
        ...args,
        layers: [
          {
            ...layer,
            accessors: ['c', 'd'],
            decorations: [
              {
                type: 'dataDecorationConfig',
                forAccessor: 'c',
                axisId: '1',
              },
              {
                type: 'dataDecorationConfig',
                forAccessor: 'd',
                axisId: '1',
              },
            ],
            table: dataWithoutFormats,
          },
        ],
        yAxisConfigs: [
          {
            type: 'yAxisConfig',
            id: '1',
            position: 'left',
          },
        ],
      };

      getRenderedComponent(newArgs);
      const axes = getRenderedProps(Axis);
      expect(axes).toHaveLength(2);
    });
  });

  describe('axis decimal precision', () => {
    test('applies y axis maximumFractionDigits from number formatter params', () => {
      const { data, args } = sampleArgs();
      const yAxisFormatData: Datatable = {
        ...data,
        columns: data.columns.map((column) =>
          column.id === 'a'
            ? {
                ...column,
                meta: {
                  ...column.meta,
                  params: {
                    id: 'number',
                    params: {
                      pattern: '0,0.00',
                      decimals: 2,
                    },
                  },
                },
              }
            : column
        ),
      };

      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: args.layers.map((layer) => ({
              ...layer,
              accessors: ['a'],
              splitAccessors: undefined,
              table: yAxisFormatData,
            })),
          }}
        />
      );

      const yAxis = getRenderedProps(Axis).find(({ id }) => id !== 'x');

      expect(yAxis?.maximumFractionDigits).toEqual(2);
    });

    test('does not set maximumFractionDigits when formatter does not include decimals', () => {
      const { args } = sampleArgs();
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: args.layers.map((layer) => ({
              ...layer,
              accessors: ['a'],
              splitAccessors: undefined,
            })),
          }}
        />
      );

      const yAxis = getRenderedProps(Axis).find(({ id }) => id !== 'x');

      expect(yAxis?.maximumFractionDigits).toBeUndefined();
    });
  });

  describe('y series coloring', () => {
    const args = createArgsWithLayers();
    const layer = args.layers[0] as DataLayerConfig;

    test('color is applied to chart for multiple series', () => {
      const newArgs: XYProps = {
        ...args,
        layers: [
          {
            ...layer,
            type: 'extendedDataLayer',
            accessors: ['a', 'b'],
            splitAccessors: undefined,
            decorations: [
              {
                type: 'dataDecorationConfig',
                forAccessor: 'a',
                color: '#550000',
              },
              {
                type: 'dataDecorationConfig',
                forAccessor: 'b',
                color: '#FFFF00',
              },
            ],
            table: dataWithoutFormats,
          } as ExtendedDataLayerConfig,
          {
            ...layer,
            type: 'extendedDataLayer',
            accessors: ['c'],
            splitAccessors: undefined,
            decorations: [
              {
                type: 'dataDecorationConfig',
                forAccessor: 'c',
                color: '#FEECDF',
              },
            ],
            table: dataWithoutFormats,
          } as ExtendedDataLayerConfig,
        ],
      };

      getRenderedComponent(newArgs);
      const lineSeries = getRenderedProps(LineSeries);
      expect(
        (lineSeries[0].color as Function)!({
          yAccessor: 'a',
          seriesKeys: ['a'],
        })
      ).toEqual('#550000');
      expect(
        (lineSeries[1].color as Function)!({
          yAccessor: 'b',
          seriesKeys: ['b'],
        })
      ).toEqual('#FFFF00');
      expect(
        (lineSeries[2].color as Function)!({
          yAccessor: 'c',
          seriesKeys: ['c'],
        })
      ).toEqual('#FEECDF');
    });
    test('color is not applied to chart when splitAccessors is defined or when decorations is not configured', () => {
      const newArgs: XYProps = {
        ...args,
        layers: [
          {
            ...layer,
            accessors: ['a'],
            decorations: [
              {
                type: 'dataDecorationConfig',
                forAccessor: 'a',
                color: '#550000',
              },
            ],
            table: dataWithoutFormats,
          },
          {
            ...layer,
            accessors: ['c'],
            table: dataWithoutFormats,
          },
        ],
      };

      getRenderedComponent(newArgs);

      const lineSeries = getRenderedProps(LineSeries);
      expect(
        (lineSeries[0].color as Function)!({
          yAccessor: 'a',
          seriesKeys: ['a'],
          splitAccessors: new Map(),
        })
      ).toEqual('blue');
      expect(
        (lineSeries[1].color as Function)!({
          yAccessor: 'c',
          seriesKeys: ['c'],
          splitAccessors: new Map(),
        })
      ).toEqual('blue');
    });
  });

  test('it set the scale of the x axis according to the args prop', () => {
    const { args } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [{ ...(args.layers[0] as DataLayerConfig), xScaleType: 'ordinal' }],
        }}
      />
    );

    const lineSeries = getRenderedProps(LineSeries);
    expect(lineSeries[0].xScaleType).toEqual(ScaleType.Ordinal);
    expect(lineSeries[1].xScaleType).toEqual(ScaleType.Ordinal);
  });

  test('it set the scale of the y axis according to the args prop', () => {
    const { args } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          yAxisConfigs: [
            {
              type: 'yAxisConfig',
              position: 'left',
              showLabels: true,
              scaleType: 'sqrt',
            },
          ],
        }}
      />
    );

    const lineSeries = getRenderedProps(LineSeries);
    expect(lineSeries[0].yScaleType).toEqual(ScaleType.Sqrt);
    expect(lineSeries[1].yScaleType).toEqual(ScaleType.Sqrt);
  });

  test('it gets the formatter for the x axis', () => {
    const { args } = sampleArgs();

    renderWithI18n(<XYChart {...defaultProps} args={{ ...args }} />);

    expect(formatFactorySpy).toHaveBeenCalledWith({ id: 'string' });
  });

  test('it gets the formatter for the y axis if there is only one accessor', () => {
    const { args } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [{ ...(args.layers[0] as DataLayerConfig), accessors: ['a'] }],
        }}
      />
    );
    expect(formatFactorySpy).toHaveBeenCalledWith({
      id: 'number',
      params: { pattern: '0,0.000' },
    });
  });

  test('it should pass the formatter function to the axis', () => {
    const localConvertSpy = jest.fn((x) => x);
    const getFormatSpy = jest.fn();
    getFormatSpy.mockReturnValue({
      convertToText: localConvertSpy,
      params: jest.fn(() => ({})),
    });

    const { args } = sampleArgs();

    renderWithI18n(<XYChart {...defaultProps} formatFactory={getFormatSpy} args={{ ...args }} />);

    expect(localConvertSpy).toHaveBeenCalledWith('Foo');
    expect(localConvertSpy).toHaveBeenCalledWith('Bar');
  });

  test('it should set the tickLabel visibility on the x axis if the tick labels is hidden', () => {
    const { args } = sampleArgs();

    args.yAxisConfigs = [
      {
        type: 'yAxisConfig',
        position: 'left',
        showLabels: true,
      },
      {
        type: 'yAxisConfig',
        position: 'right',
        showLabels: true,
      },
    ];

    args.xAxisConfig = {
      type: 'xAxisConfig',
      id: 'x',
      showLabels: false,
      position: 'bottom',
    };

    renderWithI18n(<XYChart {...defaultProps} args={{ ...args }} />);

    const axisStyle = getRenderedProps(Axis)[0].style;

    expect(axisStyle).toMatchObject({
      tickLabel: {
        visible: false,
      },
    });
  });

  test('it should set the tickLabel visibility on the y axis if the tick labels is hidden', () => {
    const { args } = sampleArgs();

    args.yAxisConfigs = [
      {
        type: 'yAxisConfig',
        position: 'left',
        showLabels: false,
      },
      {
        type: 'yAxisConfig',
        position: 'right',
        showLabels: false,
      },
    ];

    renderWithI18n(<XYChart {...defaultProps} args={{ ...args }} />);

    const axisStyle = getRenderedProps(Axis)[1].style;

    expect(axisStyle).toMatchObject({
      tickLabel: {
        visible: false,
      },
    });
  });

  test('it should set the tickLabel visibility on the x axis if the tick labels is shown', () => {
    const { args } = sampleArgs();

    args.yAxisConfigs = [
      {
        type: 'yAxisConfig',
        position: 'left',
        showLabels: true,
      },
      {
        type: 'yAxisConfig',
        position: 'right',
        showLabels: true,
      },
    ];

    args.xAxisConfig = {
      type: 'xAxisConfig',
      id: 'x',
      showLabels: true,
      position: 'bottom',
    };

    renderWithI18n(<XYChart {...defaultProps} args={{ ...args }} />);

    const axisStyle = getRenderedProps(Axis)[0].style;

    expect(axisStyle).toMatchObject({
      tickLabel: {
        visible: true,
      },
    });
  });

  test('it should set the tickLabel orientation on the x axis', () => {
    const { args } = sampleArgs();

    args.yAxisConfigs = [
      {
        type: 'yAxisConfig',
        position: 'left',
        labelsOrientation: 0,
      },
      {
        type: 'yAxisConfig',
        position: 'right',
        labelsOrientation: -90,
      },
    ];

    args.xAxisConfig = {
      type: 'xAxisConfig',
      id: 'x',
      showLabels: true,
      labelsOrientation: -45,
      position: 'bottom',
    };

    renderWithI18n(<XYChart {...defaultProps} args={{ ...args }} />);

    const axisStyle = getRenderedProps(Axis)[0].style;

    expect(axisStyle).toMatchObject({
      tickLabel: {
        rotation: -45,
      },
    });
  });

  test('it should set the tickLabel visibility on the y axis if the tick labels is shown', () => {
    const { args } = sampleArgs();

    args.yAxisConfigs = [
      {
        type: 'yAxisConfig',
        position: 'left',
        showLabels: true,
      },
      {
        type: 'yAxisConfig',
        position: 'right',
        showLabels: true,
      },
    ];

    args.xAxisConfig = {
      type: 'xAxisConfig',
      id: 'x',
      showLabels: true,
      position: 'bottom',
    };

    renderWithI18n(<XYChart {...defaultProps} args={{ ...args }} />);

    const axisStyle = getRenderedProps(Axis)[1].style;

    expect(axisStyle).toMatchObject({
      tickLabel: {
        visible: true,
      },
    });
  });

  test('it should set the tickLabel orientation on the y axis', () => {
    const { args } = sampleArgs();

    args.yAxisConfigs = [
      {
        type: 'yAxisConfig',
        position: 'left',
        labelsOrientation: -90,
      },
      {
        type: 'yAxisConfig',
        position: 'right',
        labelsOrientation: -90,
      },
    ];

    args.xAxisConfig = {
      type: 'xAxisConfig',
      id: 'x',
      showLabels: true,
      labelsOrientation: -45,
      position: 'bottom',
    };

    renderWithI18n(<XYChart {...defaultProps} args={{ ...args }} />);

    const axisStyle = getRenderedProps(Axis)[1].style;

    expect(axisStyle).toMatchObject({
      tickLabel: {
        rotation: -90,
      },
    });
  });

  test('should not remove null values', () => {
    const data1: Datatable = {
      type: 'datatable',
      columns: [
        { id: 'a', name: 'a', meta: { type: 'number' } },
        { id: 'b', name: 'b', meta: { type: 'number' } },
        { id: 'c', name: 'c', meta: { type: 'string' } },
      ],
      rows: [
        { a: undefined, b: 2, c: 'I', d: 'Row 1' },
        { a: 1, b: 5, c: 'J', d: 'Row 2' },
        { a: null, b: 2, c: 'I', d: 'Row 3' },
      ],
    };

    const data2: Datatable = {
      type: 'datatable',
      columns: [
        { id: 'a', name: 'a', meta: { type: 'number' } },
        { id: 'b', name: 'b', meta: { type: 'number' } },
        { id: 'c', name: 'c', meta: { type: 'string' } },
      ],
      rows: [],
    };

    const args: XYProps = {
      showTooltip: true,
      minBarHeight: 1,
      legend: { type: 'legendConfig', isVisible: false, position: Position.Top },
      valueLabels: 'hide',
      yAxisConfigs: [
        {
          type: 'yAxisConfig',
          position: 'left',
          labelsOrientation: 0,
          showGridLines: false,
          showLabels: true,
          title: '',
          extent: {
            mode: 'full',
            type: 'axisExtentConfig',
          },
        },
        {
          type: 'yAxisConfig',
          position: 'right',
          labelsOrientation: 0,
          showGridLines: false,
          showLabels: true,
          title: '',
          extent: {
            mode: 'full',
            type: 'axisExtentConfig',
          },
        },
      ],
      xAxisConfig: {
        type: 'xAxisConfig',
        id: 'x',
        title: '',
        showLabels: true,
        showGridLines: true,
        labelsOrientation: 0,
        position: 'bottom',
        extent: {
          mode: 'dataBounds',
          type: 'axisExtentConfig',
        },
      },
      markSizeRatio: 1,
      layers: [
        {
          layerId: 'first',
          type: 'dataLayer',
          layerType: LayerTypes.DATA,
          seriesType: 'line',
          isStacked: false,
          isHorizontal: false,
          showLines: true,
          xAccessor: 'a',
          accessors: ['b'],
          splitAccessors: ['c'],
          columnToLabel: '',
          xScaleType: 'ordinal',
          isHistogram: false,
          isPercentage: false,
          palette: mockPaletteOutput,
          table: data1,
        },
        {
          layerId: 'second',
          type: 'dataLayer',
          layerType: LayerTypes.DATA,
          seriesType: 'line',
          showLines: true,
          xAccessor: 'a',
          accessors: ['b'],
          splitAccessors: ['c'],
          columnToLabel: '',
          xScaleType: 'ordinal',
          isHistogram: false,
          isStacked: false,
          isHorizontal: false,
          isPercentage: false,
          palette: mockPaletteOutput,
          table: data2,
        },
      ],
    };

    renderWithI18n(<XYChart {...defaultProps} args={args} />);

    const series = getRenderedProps(LineSeries);

    // 2 series are rendered, undefined values is casted to a NULL_LABEL
    expect(series[0].data).toEqual([
      { a: NULL_LABEL, b: 2, c: 'I', d: 'Row 1' },
      { a: '1', b: 5, c: 'J', d: 'Row 2' },
      { a: NULL_LABEL, b: 2, c: 'I', d: 'Row 3' },
    ]);
  });

  test('it should not remove rows with falsy but non-undefined values', () => {
    const data: Datatable = {
      type: 'datatable',
      columns: [
        { id: 'a', name: 'a', meta: { type: 'number' } },
        { id: 'b', name: 'b', meta: { type: 'number' } },
        { id: 'c', name: 'c', meta: { type: 'number' } },
      ],
      rows: [
        { a: 0, b: 2, c: 5 },
        { a: 1, b: 0, c: 7 },
      ],
    };

    const args: XYProps = {
      legend: { type: 'legendConfig', isVisible: false, position: Position.Top },
      valueLabels: 'hide',
      minBarHeight: 1,
      yAxisConfigs: [
        {
          type: 'yAxisConfig',
          position: 'left',
          labelsOrientation: 0,
          showGridLines: false,
          showLabels: false,
          title: '',
          scaleType: 'linear',
          extent: {
            mode: 'full',
            type: 'axisExtentConfig',
          },
        },
        {
          type: 'yAxisConfig',
          position: 'right',
          labelsOrientation: 0,
          showGridLines: false,
          showLabels: false,
          scaleType: 'linear',
          title: '',
          extent: {
            mode: 'full',
            type: 'axisExtentConfig',
          },
        },
      ],
      xAxisConfig: {
        type: 'xAxisConfig',
        id: 'x',
        title: '',
        showLabels: true,
        showGridLines: true,
        labelsOrientation: 0,
        position: 'bottom',
        extent: {
          mode: 'dataBounds',
          type: 'axisExtentConfig',
        },
      },
      showTooltip: true,
      markSizeRatio: 1,
      layers: [
        {
          layerId: 'first',
          type: 'dataLayer',
          layerType: LayerTypes.DATA,
          showLines: true,
          seriesType: 'line',
          xAccessor: 'a',
          accessors: ['c'],
          splitAccessors: ['b'],
          columnToLabel: '',
          xScaleType: 'ordinal',
          isHistogram: false,
          isStacked: false,
          isHorizontal: false,
          isPercentage: false,
          palette: mockPaletteOutput,
          table: data,
        },
      ],
    };

    renderWithI18n(<XYChart {...defaultProps} args={args} />);

    const series = getRenderedProps(LineSeries);

    // accessors a and b (x and split) are formatted as text because the chart is
    // an ordinal chart
    expect(series[0].data).toEqual([
      { a: '0', b: '2', c: 5 },
      { a: '1', b: '0', c: 7 },
    ]);
  });

  test('it should show legend for split series, even with one row', () => {
    const data: Datatable = {
      type: 'datatable',
      columns: [
        { id: 'a', name: 'a', meta: { type: 'number' } },
        { id: 'b', name: 'b', meta: { type: 'number' } },
        { id: 'c', name: 'c', meta: { type: 'string' } },
      ],
      rows: [{ a: 1, b: 5, c: 'J' }],
    };

    const args: XYProps = {
      showTooltip: true,
      minBarHeight: 1,
      legend: { type: 'legendConfig', isVisible: true, position: Position.Top },
      valueLabels: 'hide',
      yAxisConfigs: [
        {
          type: 'yAxisConfig',
          position: 'left',
          labelsOrientation: 0,
          showGridLines: false,
          showLabels: false,
          title: '',
          scaleType: 'linear',
          extent: {
            mode: 'full',
            type: 'axisExtentConfig',
          },
        },
        {
          type: 'yAxisConfig',
          position: 'right',
          labelsOrientation: 0,
          showGridLines: false,
          showLabels: false,
          scaleType: 'linear',
          title: '',
          extent: {
            mode: 'full',
            type: 'axisExtentConfig',
          },
        },
      ],
      xAxisConfig: {
        type: 'xAxisConfig',
        id: 'x',
        showLabels: true,
        showGridLines: true,
        labelsOrientation: 0,
        title: '',
        position: 'bottom',
        extent: {
          mode: 'dataBounds',
          type: 'axisExtentConfig',
        },
      },
      markSizeRatio: 1,
      layers: [
        {
          layerId: 'first',
          type: 'dataLayer',
          layerType: LayerTypes.DATA,
          seriesType: 'line',
          showLines: true,
          xAccessor: 'a',
          accessors: ['c'],
          splitAccessors: ['b'],
          columnToLabel: '',
          xScaleType: 'ordinal',
          isHistogram: false,
          isStacked: false,
          isHorizontal: false,
          isPercentage: false,
          palette: mockPaletteOutput,
          table: data,
        },
      ],
    };

    renderWithI18n(<XYChart {...defaultProps} args={args} />);

    expect(getLastProps(Settings)?.showLegend).toEqual(true);
  });

  test('it should always show legend if showSingleSeries is set', () => {
    const { args } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [
            {
              ...(args.layers[0] as DataLayerConfig),
              accessors: ['a'],
              splitAccessors: undefined,
            },
          ],
          legend: { ...args.legend, isVisible: true, showSingleSeries: true },
        }}
      />
    );

    expect(getLastProps(Settings)?.showLegend).toEqual(true);
  });

  test('it should populate the correct legendPosition if isInside is set', () => {
    const { args } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          layers: [
            {
              ...(args.layers[0] as DataLayerConfig),
              accessors: ['a'],
              splitAccessors: undefined,
            },
          ],
          legend: { ...args.legend, isVisible: true, isInside: true },
        }}
      />
    );

    expect(getLastProps(Settings)?.legendPosition).toEqual({
      vAlign: VerticalAlignment.Top,
      hAlign: HorizontalAlignment.Right,
      direction: LayoutDirection.Vertical,
      floating: true,
      floatingColumns: 1,
    });
  });

  test('it not show legend if isVisible is set to false', () => {
    const { args } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          legend: { ...args.legend, isVisible: false },
        }}
      />
    );

    expect(getLastProps(Settings)?.showLegend).toEqual(false);
  });

  test('it should show legend on right side', () => {
    const { args } = sampleArgs();

    renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          legend: { ...args.legend, position: 'top' },
        }}
      />
    );

    expect(getLastProps(Settings)?.legendPosition).toEqual('top');
  });

  it('computes correct legend sizes', () => {
    const { args } = sampleArgs();

    const { rerender } = renderWithI18n(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          legend: { ...args.legend, legendSize: LegendSize.SMALL },
        }}
      />
    );
    expect(getLastProps(Settings)?.legendSize).toEqual(80);

    rerender(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          legend: { ...args.legend, legendSize: LegendSize.AUTO },
        }}
      />
    );
    expect(getLastProps(Settings)?.legendSize).toBeUndefined();

    rerender(
      <XYChart
        {...defaultProps}
        args={{
          ...args,
          legend: { ...args.legend, legendSize: undefined },
        }}
      />
    );
    expect(getLastProps(Settings)?.legendSize).toEqual(130);
  });

  test('it should apply the fitting function to all non-bar series', () => {
    const data: Datatable = createSampleDatatableWithRows([
      { a: 1, b: 2, c: 'I', d: 'Foo' },
      { a: 1, b: 5, c: 'J', d: 'Bar' },
    ]);

    const args: XYProps = createArgsWithLayers([
      { ...sampleLayer, accessors: ['a'], table: data },
      { ...sampleLayer, seriesType: 'bar', accessors: ['a'], table: data },
      { ...sampleLayer, seriesType: 'area', accessors: ['a'], table: data },
      { ...sampleLayer, seriesType: 'area', isStacked: true, accessors: ['a'], table: data },
    ]);

    renderWithI18n(<XYChart {...defaultProps} args={{ ...args, fittingFunction: 'Carry' }} />);
    expect(getRenderedProps(LineSeries)[0].fit).toEqual({ type: Fit.Carry });
    expect(getRenderedProps<SeriesSpec>(BarSeries)[0].fit).toEqual(undefined);
    expect(getRenderedProps(AreaSeries)[0].fit).toEqual({ type: Fit.Carry });
    expect(getRenderedProps(AreaSeries)[0].stackAccessors).toEqual([]);
    expect(getRenderedProps(AreaSeries)[1].fit).toEqual({ type: Fit.Carry });
    expect(getRenderedProps(AreaSeries)[1].stackAccessors).toEqual(['c']);
  });

  test('it should apply None fitting function if not specified', () => {
    const { args } = sampleArgs();

    (args.layers[0] as DataLayerConfig).accessors = ['a'];

    renderWithI18n(<XYChart {...defaultProps} args={{ ...args }} />);

    expect(getRenderedProps(LineSeries)[0].fit).toEqual({
      type: Fit.None,
    });
  });

  test('it should apply the xTitle if is specified', async () => {
    const { args } = sampleArgs();

    args.xAxisConfig = {
      type: 'xAxisConfig',
      id: 'x',
      showLabels: true,
      title: 'My custom x-axis title',
      position: 'bottom',
    };

    const debugState = await renderChartWithDebugState({ ...defaultProps, args: { ...args } });

    expect(debugState?.axes?.x[0].title).toEqual('My custom x-axis title');
  });

  test('it should hide the X axis title if the corresponding switch is off', () => {
    const { args } = sampleArgs();

    args.yAxisConfigs = [
      {
        type: 'yAxisConfig',
        position: 'left',
        showTitle: true,
      },
      {
        type: 'yAxisConfig',
        position: 'right',
        showTitle: true,
      },
    ];

    args.xAxisConfig = {
      type: 'xAxisConfig',
      id: 'x',
      showLabels: true,
      showTitle: false,
      title: 'My custom x-axis title',
      position: 'bottom',
    };

    renderWithI18n(<XYChart {...defaultProps} args={{ ...args }} />);

    const axisStyle = getRenderedProps(Axis)[0].style;

    expect(axisStyle).toMatchObject({
      axisTitle: {
        visible: false,
      },
    });
  });

  test('it should show the X axis gridlines if the setting is on', async () => {
    const { args } = sampleArgs();

    args.yAxisConfigs = [
      {
        type: 'yAxisConfig',
        position: 'left',
        showGridLines: false,
      },
      {
        type: 'yAxisConfig',
        position: 'right',
        showGridLines: false,
      },
    ];

    args.xAxisConfig = {
      type: 'xAxisConfig',
      id: 'x',
      showLabels: true,
      showGridLines: true,
      title: 'My custom x-axis title',
      position: 'bottom',
    };

    const debugState = await renderChartWithDebugState({ ...defaultProps, args: { ...args } });

    expect(debugState?.axes?.x[0].gridlines).not.toHaveLength(0);
  });

  test('it should format the boolean values correctly', () => {
    const data: Datatable = {
      type: 'datatable',
      columns: [
        {
          id: 'a',
          name: 'a',
          meta: { type: 'number', params: { id: 'number', params: { pattern: '0,0.000' } } },
        },
        {
          id: 'b',
          name: 'b',
          meta: { type: 'number', params: { id: 'number', params: { pattern: '000,0' } } },
        },
        {
          id: 'c',
          name: 'c',
          meta: {
            type: 'boolean',
            params: { id: 'boolean' },
          },
        },
      ],
      rows: [
        { a: 5, b: 2, c: 0 },
        { a: 19, b: 5, c: 1 },
      ],
    };

    const timeSampleLayer: DataLayerConfig = {
      layerId: 'timeLayer',
      type: 'dataLayer',
      layerType: LayerTypes.DATA,
      showLines: true,
      seriesType: 'line',
      isStacked: false,
      isHorizontal: false,
      xAccessor: 'c',
      accessors: ['a', 'b'],
      xScaleType: 'ordinal',
      isHistogram: false,
      isPercentage: false,
      palette: mockPaletteOutput,
      table: data,
    };

    const args = createArgsWithLayers([timeSampleLayer]);

    const getCustomFormatSpy = jest.fn();
    getCustomFormatSpy.mockReturnValue({
      convertToText: jest.fn((x) => Boolean(x)),
      params: jest.fn(() => ({})),
    });

    renderWithI18n(
      <XYChart {...defaultProps} formatFactory={getCustomFormatSpy} args={{ ...args }} />
    );

    expect(getRenderedProps(LineSeries)[1].data).toEqual([
      {
        a: 5,
        b: 2,
        c: false,
      },
      {
        a: 19,
        b: 5,
        c: true,
      },
    ]);
  });

  describe('annotations', () => {
    const customLineStaticAnnotation: EventAnnotationOutput = {
      id: 'event1',
      time: '2022-03-18T08:25:00.000Z',
      label: 'Event 1',
      icon: 'triangle',
      type: 'manual_point_event_annotation' as const,
      color: 'red',
      lineStyle: 'dashed',
      lineWidth: 3,
    };

    const defaultLineStaticAnnotation = {
      id: 'annotation',
      time: '2022-03-18T08:25:17.140Z',
      label: 'Annotation',
      type: 'manual_point_event_annotation' as const,
    };
    const defaultRangeStaticAnnotation = {
      id: 'range_annotation',
      time: '2022-03-18T08:25:17.140Z',
      endTime: '2022-03-31T08:25:17.140Z',
      label: 'Event range',
      type: 'manual_range_event_annotation' as const,
    };
    const configToRowHelper = (config: EventAnnotationOutput): DatatableRow => {
      return {
        ...config,
        timebucket: 1647591917100,
        type: config.type === 'manual_point_event_annotation' ? 'point' : 'range',
      };
    };
    const createLayerWithAnnotations = (
      annotations: EventAnnotationOutput[] = [defaultLineStaticAnnotation]
    ): AnnotationLayerConfigResult => ({
      layerId: 'annotations',
      type: 'annotationLayer',
      layerType: LayerTypes.ANNOTATIONS,
      annotations,
    });
    function sampleArgsWithAnnotations(annotationLayers = [createLayerWithAnnotations()]) {
      const { args } = sampleArgs();
      return {
        args: {
          ...args,
          layers: [dateHistogramLayer],
          annotations: {
            type: 'event_annotations_result' as const,
            layers: annotationLayers,
            datatable: {
              type: 'datatable' as const,
              columns: [],
              rows: annotationLayers.flatMap((l) => l.annotations.map(configToRowHelper)),
            },
          },
        },
      };
    }

    test('should render basic line annotation', () => {
      const { args } = sampleArgsWithAnnotations();
      renderWithI18n(<XYChart {...defaultProps} args={args} />);
      expect(getRenderedProps(LineAnnotation)).toMatchSnapshot();
    });
    test('should render basic range annotation', () => {
      const { args } = sampleArgsWithAnnotations([
        createLayerWithAnnotations([defaultLineStaticAnnotation, defaultRangeStaticAnnotation]),
      ]);
      renderWithI18n(<XYChart {...defaultProps} args={args} />);
      expect(getRenderedProps(RectAnnotation)).toMatchSnapshot();
    });
    test('should render simplified annotations when simpleView is true', () => {
      const { args } = sampleArgsWithAnnotations([
        createLayerWithAnnotations([defaultLineStaticAnnotation, defaultRangeStaticAnnotation]),
      ]);
      args.annotations.layers[0].simpleView = true;
      renderWithI18n(<XYChart {...defaultProps} args={args} />);
      expect(getRenderedProps(LineAnnotation)).toMatchSnapshot();
      expect(getRenderedProps(RectAnnotation)).toMatchSnapshot();
    });

    test('should render grouped line annotations preserving the shared styles', () => {
      const { args } = sampleArgsWithAnnotations([
        createLayerWithAnnotations([
          customLineStaticAnnotation,
          { ...customLineStaticAnnotation, time: '2022-03-18T08:25:00.020Z', label: 'Event 2' },
          {
            ...customLineStaticAnnotation,
            time: '2022-03-18T08:25:00.001Z',
            label: 'Event 3',
          },
        ]),
      ]);
      renderWithI18n(
        <EuiThemeProvider>
          <XYChart {...defaultProps} args={args} />
        </EuiThemeProvider>
      );
      const groupedAnnotations = getRenderedProps(LineAnnotation);
      const [groupedAnnotation] = groupedAnnotations;

      expect(groupedAnnotations.length).toEqual(1);
      // styles are passed because they are shared, dataValues is rounded to the interval
      expect(groupedAnnotation).toMatchSnapshot();
      // renders numeric icon for grouped annotations
      const marker = render(
        <EuiThemeProvider>
          <div>{groupedAnnotation.marker as React.ReactNode}</div>
        </EuiThemeProvider>
      );
      const numberIcons = within(marker.container).getAllByTestId('xyVisGroupedAnnotationIcon');
      expect(numberIcons.length).toEqual(1);
      expect(numberIcons[0]).toHaveTextContent('3');

      // checking tooltip
      const renderLinks = render(
        <EuiThemeProvider>
          <div>{(groupedAnnotation.customTooltip as Function)!()}</div>
        </EuiThemeProvider>
      );
      expect(renderLinks.container.textContent).toEqual(
        'Event 1Mar 18, 2022 @ 04:25:00.000Event 2Mar 18, 2022 @ 04:25:00.020Event 3Mar 18, 2022 @ 04:25:00.001'
      );
    });

    test('should render grouped line annotations with default styles', () => {
      const { args } = sampleArgsWithAnnotations([
        createLayerWithAnnotations([customLineStaticAnnotation]),
        createLayerWithAnnotations([
          {
            ...customLineStaticAnnotation,
            icon: 'triangle' as const,
            color: 'blue',
            lineStyle: 'dotted',
            lineWidth: 10,
            time: '2022-03-18T08:25:00.001Z',
            label: 'Event 2',
          },
        ]),
      ]);
      renderWithI18n(<XYChart {...defaultProps} args={args} />);
      const groupedAnnotations = getRenderedProps(LineAnnotation);
      const [groupedAnnotation] = groupedAnnotations;

      expect(groupedAnnotations.length).toEqual(1);
      // styles are default because they are different for both annotations
      expect(groupedAnnotation).toMatchSnapshot();
    });

    test('should render annotation defaults for dark mode', () => {
      const { args } = sampleArgsWithAnnotations([
        createLayerWithAnnotations([defaultLineStaticAnnotation, defaultRangeStaticAnnotation]),
      ]);
      renderWithI18n(
        <EuiThemeProvider colorMode="dark">
          <XYChart {...defaultProps} args={args} />
        </EuiThemeProvider>
      );

      expect(getRenderedProps(LineAnnotation)[0].style).toEqual({
        line: {
          dash: undefined,
          opacity: 1,
          stroke: getResolvedAnnotationColor({ color: undefined, isDarkMode: true }),
          strokeWidth: 1,
        },
      });
      expect(getRenderedProps(RectAnnotation).at(-1)?.style).toEqual({
        fill: getResolvedAnnotationColor({ color: undefined, isDarkMode: true, isRange: true }),
        opacity: 1,
      });
    });

    test('onAnnotationClick returns original annotation ids for line and range markers', () => {
      const { args } = sampleArgsWithAnnotations([
        createLayerWithAnnotations([defaultLineStaticAnnotation, defaultRangeStaticAnnotation]),
      ]);
      renderWithI18n(<XYChart {...defaultProps} args={args} />);
      const lineId = getRenderedProps(LineAnnotation)[0].id as string;
      const rangeId = getRenderedProps(RectAnnotation).at(-1)?.id as string;

      getLastProps(Settings)?.onAnnotationClick?.({
        lines: [{ id: lineId, datum: { dataValue: defaultLineStaticAnnotation.time } }],
        rects: [
          {
            id: rangeId,
            datum: { coordinates: { x0: 1, x1: 2, y0: null, y1: null } },
          },
        ],
      });

      expect(onAnnotationClick).toHaveBeenCalledWith({
        annotations: [
          {
            id: 'annotation',
            type: 'point',
            time: defaultLineStaticAnnotation.time,
            label: 'Annotation',
          },
          {
            id: 'range_annotation',
            type: 'range',
            time: defaultRangeStaticAnnotation.time,
            endTime: defaultRangeStaticAnnotation.endTime,
            label: 'Event range',
          },
        ],
      });
    });

    test('onAnnotationClick includes query extra fields', () => {
      const { args } = sampleArgsWithAnnotations();
      args.annotations.datatable.rows = [
        {
          ...configToRowHelper(defaultLineStaticAnnotation),
          'field:kibana.alert.uuid': 'alert-1',
        },
      ];
      renderWithI18n(<XYChart {...defaultProps} args={args} />);
      const lineId = getRenderedProps(LineAnnotation)[0].id as string;

      getLastProps(Settings)?.onAnnotationClick?.({
        lines: [{ id: lineId, datum: { dataValue: defaultLineStaticAnnotation.time } }],
        rects: [],
      });

      expect(onAnnotationClick).toHaveBeenCalledWith({
        annotations: [
          expect.objectContaining({
            id: 'annotation',
            extras: { 'kibana.alert.uuid': 'alert-1' },
          }),
        ],
      });
    });

    test('onAnnotationClick is not set on non-interactive mode', () => {
      const { args } = sampleArgsWithAnnotations();
      renderWithI18n(<XYChart {...defaultProps} interactive={false} args={args} />);
      expect(getLastProps(Settings)?.onAnnotationClick).toBeUndefined();
    });
  });

  describe('split chart', () => {
    const SPLIT_COLUMN = '__split_column__';
    const SPLIT_ROW = '__split_row__';

    it('should render split chart if splitRowAccessor is specified', () => {
      const { args } = sampleArgs();
      const splitRowAccessor = 'b';
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: [{ ...(args.layers[0] as DataLayerConfig), seriesType: 'bar' }],
            splitRowAccessor,
          }}
        />
      );
      const splitChart = getLastProps(SplitChart);

      expect(splitChart?.splitRowAccessor).toEqual(splitRowAccessor);

      const groupBy = getRenderedProps(GroupBy);
      const smallMultiples = getLastProps(SmallMultiples);

      expect(groupBy[0].id).toEqual(SPLIT_ROW);
      expect(smallMultiples?.splitVertically).toEqual(SPLIT_ROW);
    });

    it('should render split chart if splitColumnAccessor is specified', () => {
      const { args } = sampleArgs();
      const splitColumnAccessor = 'b';
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: [{ ...(args.layers[0] as DataLayerConfig), seriesType: 'bar' }],
            splitColumnAccessor,
          }}
        />
      );
      const splitChart = getLastProps(SplitChart);

      expect(splitChart?.splitColumnAccessor).toEqual(splitColumnAccessor);

      const groupBy = getRenderedProps(GroupBy);
      const smallMultiples = getLastProps(SmallMultiples);

      expect(groupBy[0].id).toEqual(SPLIT_COLUMN);
      expect(smallMultiples?.splitHorizontally).toEqual(SPLIT_COLUMN);
    });

    it('should render split chart if both, splitRowAccessor and splitColumnAccessor are specified', () => {
      const { args } = sampleArgs();
      const splitColumnAccessor = 'b';
      const splitRowAccessor = 'c';

      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: [{ ...(args.layers[0] as DataLayerConfig), seriesType: 'bar' }],
            splitColumnAccessor,
            splitRowAccessor,
          }}
        />
      );
      const splitChart = getLastProps(SplitChart);

      expect(splitChart?.splitRowAccessor).toEqual(splitRowAccessor);
      expect(splitChart?.splitColumnAccessor).toEqual(splitColumnAccessor);

      const groupBy = getRenderedProps(GroupBy);
      const smallMultiples = getLastProps(SmallMultiples);

      expect(groupBy[0].id).toEqual(SPLIT_COLUMN);
      expect(groupBy[1].id).toEqual(SPLIT_ROW);

      expect(smallMultiples?.splitVertically).toEqual(SPLIT_ROW);
      expect(smallMultiples?.splitHorizontally).toEqual(SPLIT_COLUMN);
    });
  });

  describe('detailed tooltip', () => {
    it('should render custom detailed tooltip', () => {
      const { args } = sampleArgs();
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: [{ ...(args.layers[0] as DataLayerConfig), seriesType: 'bar' }],
            detailedTooltip: true,
          }}
        />
      );
      const tooltip = getLastProps(Tooltip);
      const customTooltip = tooltip?.customTooltip;
      expect(customTooltip).not.toBeUndefined();
      const headerFormatter = tooltip?.headerFormatter;
      expect(headerFormatter).toBeUndefined();
    });

    it('should render default tooltip, if detailed tooltip is hidden', () => {
      const { args } = sampleArgs();
      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: [{ ...(args.layers[0] as DataLayerConfig), seriesType: 'bar' }],
            detailedTooltip: false,
          }}
        />
      );
      const tooltip = getLastProps(Tooltip);
      const customTooltip = tooltip?.customTooltip;
      expect(customTooltip).toBeUndefined();
      const headerFormatter = tooltip?.headerFormatter;
      expect(headerFormatter).not.toBeUndefined();
    });
  });

  describe('overrides', () => {
    it('should work for settings component', () => {
      const { args } = sampleArgs();

      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: [{ ...(args.layers[0] as DataLayerConfig), seriesType: 'line' }],
          }}
          overrides={{ settings: { onBrushEnd: 'ignore', ariaUseDefaultSummary: true } }}
        />
      );

      const settingsProps = getLastProps(Settings);
      expect(settingsProps?.onBrushEnd).toBeUndefined();
      expect(settingsProps?.ariaUseDefaultSummary).toEqual(true);
    });

    it('should work for all axes components', () => {
      const args = createArgsWithLayers();
      const layer = args.layers[0] as DataLayerConfig;

      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: [
              {
                ...layer,
                accessors: ['a', 'b'],
                decorations: [
                  {
                    type: 'dataDecorationConfig',
                    forAccessor: 'a',
                    axisId: '1',
                  },
                  {
                    type: 'dataDecorationConfig',
                    forAccessor: 'b',
                    axisId: '2',
                  },
                ],
                table: dataWithoutFormats,
              },
            ],
            yAxisConfigs: [
              {
                type: 'yAxisConfig',
                id: '1',
                position: 'left',
              },
              {
                type: 'yAxisConfig',
                id: '2',
                position: 'right',
              },
            ],
          }}
          overrides={{
            settings: { onBrushEnd: 'ignore', ariaUseDefaultSummary: true },
            axisX: { showOverlappingTicks: true },
            axisLeft: { showOverlappingTicks: true },
            axisRight: { showOverlappingTicks: true },
          }}
        />
      );

      const axes = getRenderedProps(Axis);
      expect(axes).toHaveLength(3);
      for (const axis of axes) {
        expect(axis.showOverlappingTicks).toEqual(true);
      }
    });
  });

  describe('tooltip actions', () => {
    test('should not have tooltip actions for the detailed tooltip', () => {
      const { args, data } = sampleArgs();

      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            detailedTooltip: true,
            layers: [
              {
                layerId: 'first',
                type: 'dataLayer',
                layerType: LayerTypes.DATA,
                isHistogram: true,
                seriesType: 'bar',
                isStacked: true,
                isHorizontal: false,
                isPercentage: false,
                showLines: true,
                xAccessor: 'b',
                xScaleType: 'time',
                splitAccessors: ['b'],
                accessors: ['d'],
                columnToLabel: '{"a": "Label A", "b": "Label B", "d": "Label D"}',
                palette: mockPaletteOutput,
                table: data,
              },
            ],
          }}
        />
      );

      const tooltip = getLastProps(Tooltip);
      const actions = tooltip?.actions;
      expect(actions).toBeUndefined();
    });
    test('should not have tooltip action when there is no split accessor nor x serie', () => {
      const { args, data } = sampleArgs();

      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: [
              {
                layerId: 'first',
                type: 'dataLayer',
                layerType: LayerTypes.DATA,
                isHistogram: true,
                seriesType: 'bar',
                isStacked: true,
                isHorizontal: false,
                isPercentage: false,
                showLines: true,
                xAccessor: undefined,
                xScaleType: 'time',
                splitAccessors: undefined,
                accessors: ['d'],
                columnToLabel: '{"a": "Label A", "b": "Label B", "d": "Label D"}',
                palette: mockPaletteOutput,
                table: data,
              },
            ],
          }}
        />
      );

      const tooltip = getLastProps(Tooltip);
      const actions = tooltip?.actions;
      expect(actions).toBeUndefined();
    });
    test('should not have only x series tooltip action when there is no split accessor', () => {
      const { args, data } = sampleArgs();

      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: [
              {
                layerId: 'first',
                type: 'dataLayer',
                layerType: LayerTypes.DATA,
                isHistogram: true,
                seriesType: 'bar',
                isStacked: true,
                isHorizontal: false,
                isPercentage: false,
                showLines: true,
                xAccessor: 'b',
                xScaleType: 'time',
                splitAccessors: undefined,
                accessors: ['d'],
                columnToLabel: '{"a": "Label A", "b": "Label B", "d": "Label D"}',
                palette: mockPaletteOutput,
                table: data,
              },
            ],
          }}
        />
      );

      const tooltip = getLastProps(Tooltip);
      const actions = tooltip?.actions;
      expect(actions?.length).toBe(1);
      expect(actions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            onSelect: expect.any(Function),
            disabled: expect.any(Function),
          }),
        ])
      );
    });
    test('should have tooltip actions for split accessor and x series', () => {
      const { args, data } = sampleArgs();

      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: [
              {
                layerId: 'first',
                type: 'dataLayer',
                layerType: LayerTypes.DATA,
                isHistogram: true,
                seriesType: 'bar',
                isStacked: true,
                isHorizontal: false,
                isPercentage: false,
                showLines: true,
                xAccessor: 'b',
                xScaleType: 'time',
                splitAccessors: ['d'],
                accessors: ['d'],
                columnToLabel: '{"a": "Label A", "b": "Label B", "d": "Label D"}',
                palette: mockPaletteOutput,
                table: data,
              },
            ],
          }}
        />
      );

      const tooltip = getLastProps(Tooltip);
      const actions = tooltip?.actions;
      expect(actions?.length).toBe(2);
      expect(actions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            onSelect: expect.any(Function),
            disabled: expect.any(Function),
          }),
        ])
      );
    });
    test('should have tooltip actions for split accessor', () => {
      const { args, data } = sampleArgs();

      renderWithI18n(
        <XYChart
          {...defaultProps}
          args={{
            ...args,
            layers: [
              {
                layerId: 'first',
                type: 'dataLayer',
                layerType: LayerTypes.DATA,
                isHistogram: true,
                seriesType: 'bar',
                isStacked: true,
                isHorizontal: false,
                isPercentage: false,
                showLines: true,
                xScaleType: 'time',
                splitAccessors: ['d'],
                accessors: ['d'],
                columnToLabel: '{"a": "Label A", "b": "Label B", "d": "Label D"}',
                palette: mockPaletteOutput,
                table: data,
              },
            ],
          }}
        />
      );

      const tooltip = getLastProps(Tooltip);
      const actions = tooltip?.actions;
      expect(actions?.length).toBe(1);
      expect(actions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            onSelect: expect.any(Function),
            disabled: expect.any(Function),
          }),
        ])
      );
    });
    test('should call onClickMultiValue with a correct data for multiple series selected', () => {});
    test('should call onClickMultiValue with a correct data for time selected', () => {});
  });
});
