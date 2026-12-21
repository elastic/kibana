/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { SeriesIdentifier, TooltipAction } from '@elastic/charts';
import { Partition, Settings, TooltipType, Tooltip } from '@elastic/charts';
import { chartPluginMock } from '@kbn/charts-plugin/public/mocks';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { fieldFormatsServiceMock } from '@kbn/field-formats-plugin/public/mocks';
import type { Datatable } from '@kbn/expressions-plugin/public';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import {
  setupResizeObserverMock,
  cleanResizeObserverMock,
  setupCanvasMock,
  cleanCanvasMock,
  renderChart,
} from '@kbn/chart-test-jest-helpers';
import type { PartitionVisComponentProps } from './partition_vis_component';
import PartitionVisComponent from './partition_vis_component';
import {
  createMockDonutParams,
  createMockPieParams,
  createMockTreemapMosaicParams,
  createMockVisData,
  createMockWaffleParams,
} from '../mocks';
import { ChartTypes } from '../../common/types';
import { LegendSize } from '@kbn/chart-expressions-common';
import { cloneDeep } from 'lodash';

jest.mock('@elastic/charts', () => {
  const actual = jest.requireActual<typeof import('@elastic/charts')>('@elastic/charts');
  return {
    ...actual,
    Tooltip: jest.fn((props: React.ComponentProps<typeof actual.Tooltip>) => (
      <actual.Tooltip {...props} />
    )),
    Settings: jest.fn((props: React.ComponentProps<typeof actual.Settings>) => (
      <actual.Settings {...props} />
    )),
    Partition: jest.fn((props: React.ComponentProps<typeof actual.Partition>) => (
      <actual.Partition {...props} />
    )),
  };
});

const getLastProps = <Props,>(component: React.ComponentType<Props>) =>
  jest.mocked(component).mock.lastCall?.[0];

// Sized chart layout is enabled only for these renders, so other tests keep their unsized render.
const renderPartitions = async (props: PartitionVisComponentProps) => {
  setupCanvasMock();
  setupResizeObserverMock();
  jest.useFakeTimers();
  try {
    const { debugState } = await renderChart(props, PartitionVisComponent, true);
    return debugState?.partition?.[0]?.partitions ?? [];
  } finally {
    cleanup();
    window._echDebugStateFlag = false;
    jest.useRealTimers();
    cleanResizeObserverMock();
    cleanCanvasMock();
  }
};

const getPartitionNames = (
  partitions: Awaited<ReturnType<typeof renderPartitions>>,
  depth: number
) => [
  ...new Set(partitions.filter((partition) => partition.depth === depth).map(({ name }) => name)),
];

const getDonutHoleSize = () => {
  const theme = getLastProps(Settings)?.theme;
  const themes = Array.isArray(theme) ? theme : [theme];
  return themes.findLast((partialTheme) => partialTheme?.partition?.emptySizeRatio !== undefined)
    ?.partition?.emptySizeRatio;
};

const chartsThemeService = chartPluginMock.createSetupContract().theme;
const palettesRegistry = chartPluginMock.createPaletteRegistry();
const visParams = createMockPieParams();
const visData = createMockVisData();

const mockState = new Map();
const uiState = {
  get: jest
    .fn()
    .mockImplementation((key, fallback) => (mockState.has(key) ? mockState.get(key) : fallback)),
  set: jest.fn().mockImplementation((key, value) => mockState.set(key, value)),
  emit: jest.fn(),
  setSilent: jest.fn(),
} as any;

describe('PartitionVisComponent', function () {
  let wrapperProps: PartitionVisComponentProps;

  beforeAll(async () => {
    wrapperProps = {
      chartsThemeService,
      palettesRegistry,
      visParams,
      visData,
      visType: ChartTypes.PIE,
      uiState,
      syncColors: false,
      fireEvent: jest.fn(),
      hasCompatibleActions: jest.fn(),
      renderComplete: jest.fn(),
      interactive: true,
      columnCellValueActions: [],
      services: {
        data: dataPluginMock.createStartContract(),
        fieldFormats: fieldFormatsServiceMock.createStartContract(),
      },
      hasOpenedOnAggBasedEditor: false,
    };

    // Load the lazy LegendToggle once so later renders do not suspend.
    renderWithKibanaRenderContext(<PartitionVisComponent {...wrapperProps} />);
    await screen.findByTestId('vislibToggleLegend');
    cleanup();
  });

  afterEach(() => {
    mockState.clear();
    jest.clearAllMocks();
  });

  it('should render correct structure for pie', async function () {
    const partitions = await renderPartitions(wrapperProps);
    expect(getPartitionNames(partitions, 1)).toEqual([
      'JetBeats',
      'ES-Air',
      'Kibana Airlines',
      'Logstash Airways',
    ]);
    expect(getPartitionNames(partitions, 2)).toEqual([0, 1]);
    expect(getDonutHoleSize()).toEqual(0);
  });

  it('should render correct structure for multi-metric pie', async function () {
    const localParams = cloneDeep(wrapperProps.visParams);

    localParams.dimensions.metrics = [...localParams.dimensions.metrics, 'col-3-1'];

    localParams.metricsToLabels = { 'col-3-1': 'metric1 label', 'col-1-1': 'metric2 label' };

    const partitions = await renderPartitions({ ...wrapperProps, visParams: localParams });
    expect(getPartitionNames(partitions, 3)).toEqual(['metric2 label', 'metric1 label']);
  });

  it('should render correct structure for donut', async function () {
    const donutVisParams = createMockDonutParams();
    const partitions = await renderPartitions({
      ...wrapperProps,
      visType: ChartTypes.DONUT,
      visParams: donutVisParams,
    });
    expect(getPartitionNames(partitions, 1)).toEqual([
      'JetBeats',
      'ES-Air',
      'Kibana Airlines',
      'Logstash Airways',
    ]);
    expect(getPartitionNames(partitions, 2)).toEqual([0, 1]);
    expect(getDonutHoleSize()).toEqual(0.3);
  });

  it('should render correct structure for treemap', function () {
    const treemapVisParams = createMockTreemapMosaicParams();
    renderWithKibanaRenderContext(
      <PartitionVisComponent
        {...{
          ...wrapperProps,
          visType: ChartTypes.TREEMAP,
          visParams: treemapVisParams,
        }}
      />
    );
    const partitionProps = getLastProps(Partition);
    expect(partitionProps?.id).toEqual('treemap');
    expect(partitionProps?.layout).toEqual('treemap');
    expect(partitionProps?.layers).toHaveLength(2);
  });

  it('should render correct structure for mosaic', function () {
    const mosaicVisParams = createMockTreemapMosaicParams();
    renderWithKibanaRenderContext(
      <PartitionVisComponent
        {...{
          ...wrapperProps,
          visType: ChartTypes.MOSAIC,
          visParams: mosaicVisParams,
        }}
      />
    );
    const partitionProps = getLastProps(Partition);
    expect(partitionProps?.id).toEqual('mosaic');
    expect(partitionProps?.layout).toEqual('mosaic');
    expect(partitionProps?.layers).toHaveLength(2);
  });

  it('should render correct structure for waffle', async function () {
    const waffleVisParams = createMockWaffleParams();
    const partitions = await renderPartitions({
      ...wrapperProps,
      visType: ChartTypes.WAFFLE,
      visParams: waffleVisParams,
    });
    expect(getPartitionNames(partitions, 1)).toEqual([
      'Logstash Airways',
      'JetBeats',
      'ES-Air',
      'Kibana Airlines',
    ]);
    expect(getPartitionNames(partitions, 2)).toEqual([]);
  });

  it('renders the legend toggle component', async () => {
    renderWithKibanaRenderContext(<PartitionVisComponent {...wrapperProps} />);
    expect(await screen.findByTestId('vislibToggleLegend')).toBeInTheDocument();
  });

  it('should render legend actions when it is interactive', async () => {
    renderWithKibanaRenderContext(<PartitionVisComponent {...wrapperProps} interactive={true} />);
    expect(getLastProps(Settings)?.legendAction).toBeDefined();
  });

  it('should not render legend actions when it is not interactive', async () => {
    renderWithKibanaRenderContext(<PartitionVisComponent {...wrapperProps} interactive={false} />);
    expect(getLastProps(Settings)?.legendAction).toBeUndefined();
  });

  it('should hide LegendToggle when not interactive', () => {
    renderWithKibanaRenderContext(<PartitionVisComponent {...wrapperProps} interactive={false} />);
    expect(screen.queryByTestId('vislibToggleLegend')).not.toBeInTheDocument();
  });

  it('should show LegendToggle when interactive', () => {
    renderWithKibanaRenderContext(<PartitionVisComponent {...wrapperProps} interactive={true} />);
    expect(screen.getByTestId('vislibToggleLegend')).toBeInTheDocument();
  });

  it('should not set legendColorPicker when not interactive even with uiState', () => {
    renderWithKibanaRenderContext(
      <PartitionVisComponent {...wrapperProps} interactive={false} uiState={uiState} />
    );
    expect(getLastProps(Settings)?.legendColorPicker).toBeUndefined();
  });

  it('should set legendColorPicker when interactive and uiState is provided', () => {
    renderWithKibanaRenderContext(
      <PartitionVisComponent {...wrapperProps} interactive={true} uiState={uiState} />
    );
    expect(getLastProps(Settings)?.legendColorPicker).toBeDefined();
  });

  it('hides the legend if the legend toggle is clicked', async () => {
    renderWithKibanaRenderContext(<PartitionVisComponent {...wrapperProps} />);
    fireEvent.click(await screen.findByTestId('vislibToggleLegend'));
    expect(getLastProps(Settings)?.showLegend).toEqual(false);
  });

  it('defaults on showing the legend for the inner cicle', () => {
    renderWithKibanaRenderContext(<PartitionVisComponent {...wrapperProps} />);
    expect(getLastProps(Settings)?.legendMaxDepth).toBe(1);
  });

  it('shows the nested legend when the user requests it', () => {
    const newParams = { ...visParams, nestedLegend: true };
    const newProps = { ...wrapperProps, visParams: newParams };
    renderWithKibanaRenderContext(<PartitionVisComponent {...newProps} />);
    expect(getLastProps(Settings)?.legendMaxDepth).toBeUndefined();
  });

  it('sets correct legend sizes', () => {
    const { rerender } = renderWithKibanaRenderContext(
      <PartitionVisComponent
        {...wrapperProps}
        visParams={{
          ...visParams,
          legendSize: LegendSize.SMALL,
        }}
      />
    );
    expect(getLastProps(Settings)?.legendSize).toEqual(80);

    rerender(
      <PartitionVisComponent
        {...wrapperProps}
        visParams={{
          ...visParams,
          legendSize: LegendSize.AUTO,
        }}
      />
    );
    expect(getLastProps(Settings)?.legendSize).toBeUndefined();

    rerender(
      <PartitionVisComponent
        {...wrapperProps}
        visParams={{
          ...visParams,
          legendSize: undefined,
        }}
      />
    );
    expect(getLastProps(Settings)?.legendSize).toEqual(130);
  });

  it('defaults on displaying the tooltip', () => {
    renderWithKibanaRenderContext(<PartitionVisComponent {...wrapperProps} />);
    expect(getLastProps(Tooltip)?.type).toBe(TooltipType.Follow);
  });

  it('doesnt show the tooltip when the user requests it', () => {
    const newParams = { ...visParams, addTooltip: false };
    const newProps = { ...wrapperProps, visParams: newParams };
    renderWithKibanaRenderContext(<PartitionVisComponent {...newProps} />);
    expect(getLastProps(Tooltip)?.type).toBe(TooltipType.None);
  });

  it('calls filter callback', () => {
    renderWithKibanaRenderContext(<PartitionVisComponent {...wrapperProps} />);
    getLastProps(Settings)?.onElementClick?.([
      [
        [
          {
            groupByRollup: 6,
            value: 6,
            depth: 1,
            path: [],
            sortIndex: 1,
            smAccessorValue: 'Logstash Airways',
          },
        ],
        {} as SeriesIdentifier,
      ],
    ]);
    expect(wrapperProps.fireEvent).toHaveBeenCalled();
  });

  it('renders the no results component if all the values are zero', () => {
    const newVisData = {
      type: 'datatable',
      columns: [
        {
          id: 'col-0-2',
          name: 'filters',
        },
        {
          id: 'col-1-1',
          name: 'Count',
        },
      ],
      rows: [
        {
          'col-0-2': 'Carrier : "JetBeats" ',
          'col-1-1': 0,
        },
        {
          'col-0-2': 'Carrier : "ES-Air" ',
          'col-1-1': 0,
        },
      ],
    } as unknown as Datatable;
    const newProps = { ...wrapperProps, visData: newVisData };
    renderWithKibanaRenderContext(<PartitionVisComponent {...newProps} />);
    expect(screen.getByTestId('partitionVisEmptyValues')).toHaveTextContent('No results found');
  });

  it('renders the no results component if there are negative values', () => {
    const newVisData = {
      type: 'datatable',
      columns: [
        {
          id: 'col-0-2',
          name: 'filters',
        },
        {
          id: 'col-1-1',
          name: 'Count',
        },
      ],
      rows: [
        {
          'col-0-2': 'Carrier : "JetBeats" ',
          'col-1-1': -10,
        },
        {
          'col-0-2': 'Carrier : "ES-Air" ',
          'col-1-1': -10,
        },
      ],
    } as unknown as Datatable;
    const newProps = { ...wrapperProps, visData: newVisData };
    renderWithKibanaRenderContext(<PartitionVisComponent {...newProps} />);
    expect(screen.getByTestId('partitionVisNegativeValues')).toHaveTextContent(
      "Pie chart can't render with negative values."
    );
  });

  describe('overrides', () => {
    it('should apply overrides to the settings component', () => {
      renderWithKibanaRenderContext(
        <PartitionVisComponent
          {...wrapperProps}
          overrides={{ settings: { onBrushEnd: 'ignore', ariaUseDefaultSummary: true } }}
        />
      );

      const settingsProps = getLastProps(Settings);
      expect(settingsProps?.onBrushEnd).toBeUndefined();
      expect(settingsProps?.ariaUseDefaultSummary).toEqual(true);
    });
  });

  describe('tooltip', () => {
    it('should not have actions if chart is not interactive', () => {
      renderWithKibanaRenderContext(
        <PartitionVisComponent {...wrapperProps} interactive={false} />
      );
      const actions = getLastProps(Tooltip)?.actions;
      expect(actions).toBeUndefined();
    });
    it('should not have actions if chart has only metrics', () => {
      const noBucketParams = {
        ...wrapperProps,
        visParams: {
          ...wrapperProps.visParams,
          dimensions: { ...wrapperProps.visParams.dimensions, buckets: [] },
        },
      };

      renderWithKibanaRenderContext(<PartitionVisComponent {...noBucketParams} />);
      const actions = getLastProps(Tooltip)?.actions;
      expect(actions).toBeUndefined();
    });
    it('should have tooltip actions when the chart is fully configured and interactive', () => {
      renderWithKibanaRenderContext(<PartitionVisComponent {...wrapperProps} />);
      const actions = getLastProps(Tooltip)?.actions;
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
    it('selecting correct actions calls a callback with correct filter data', () => {
      renderWithKibanaRenderContext(<PartitionVisComponent {...wrapperProps} />);
      const actions = getLastProps(Tooltip)?.actions as TooltipAction[];
      actions[0].onSelect!(
        [
          {
            label: 'JetBeats',
            color: '#79aad9',
            isHighlighted: false,
            isVisible: true,
            seriesIdentifier: {
              specId: 'donut',
              key: 'JetBeats',
            },
            value: 655,
            formattedValue: '655',
            valueAccessor: 1,
          },
        ],
        []
      );
      expect(wrapperProps.fireEvent).toHaveBeenCalledWith({
        name: 'multiFilter',
        data: { data: [{ cells: [{ column: 0, row: 2 }], table: wrapperProps.visData }] },
      });
    });
  });
});
