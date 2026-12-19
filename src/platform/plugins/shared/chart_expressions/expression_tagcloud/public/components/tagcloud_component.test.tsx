/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { screen } from '@testing-library/react';
import type { WordcloudSpec } from '@elastic/charts';
import { Wordcloud, Settings, Chart } from '@elastic/charts';
import { chartPluginMock } from '@kbn/charts-plugin/public/mocks';
import type { Datatable } from '@kbn/expressions-plugin/public';
import { renderWithEuiTheme } from '@kbn/test-jest-helpers';
import type { TagCloudChartProps } from './tagcloud_component';
import TagCloudChart from './tagcloud_component';
import type { TagCloudRendererParams } from '../../common/types';
import { ScaleOptions, Orientation } from '../../common/constants';

jest.mock('@elastic/charts', () => {
  const actual = jest.requireActual<typeof import('@elastic/charts')>('@elastic/charts');
  return {
    ...actual,
    Chart: jest.fn((props: React.ComponentProps<typeof actual.Chart>) => (
      <actual.Chart {...props} />
    )),
    Settings: jest.fn((props: React.ComponentProps<typeof actual.Settings>) => (
      <actual.Settings {...props} />
    )),
    Wordcloud: jest.fn((props: React.ComponentProps<typeof actual.Wordcloud>) => (
      <actual.Wordcloud {...props} />
    )),
  };
});

const getLastProps = <Props,>(component: React.ComponentType<Props>) =>
  jest.mocked(component).mock.lastCall?.[0];

jest.mock('../format_service', () => ({
  getFormatService: jest.fn(() => {
    return {
      deserialize: jest.fn(),
    };
  }),
}));

const palettesRegistry = chartPluginMock.createPaletteRegistry();
const geoDestId = 'geo.dest';
const countId = 'Count';
const visData: Datatable = {
  type: 'datatable',
  columns: [
    {
      id: geoDestId,
      name: `${geoDestId}: Descending`,
      meta: { type: 'string' },
    },
    {
      id: countId,
      name: 'Count',
      meta: { type: 'number' },
    },
  ],
  rows: [
    { [geoDestId]: 'CN', [countId]: 26 },
    { [geoDestId]: 'IN', [countId]: 17 },
    { [geoDestId]: 'US', [countId]: 6 },
    { [geoDestId]: 'DE', [countId]: 4 },
    { [geoDestId]: 'BR', [countId]: 3 },
  ],
};

const visParams: TagCloudRendererParams = {
  bucket: { type: 'vis_dimension', accessor: 0, format: { params: {} } },
  metric: { type: 'vis_dimension', accessor: 1, format: { params: {} } },
  scale: ScaleOptions.LINEAR,
  orientation: Orientation.SINGLE,
  palette: {
    type: 'palette',
    name: 'default',
  },
  minFontSize: 12,
  maxFontSize: 70,
  showLabel: true,
  isPreview: false,
};

const formattedData: WordcloudSpec['data'] = [
  {
    color: 'black',
    text: 'CN',
    weight: 1,
  },
  {
    color: 'black',
    text: 'IN',
    weight: 0.6086956521739131,
  },
  {
    color: 'black',
    text: 'US',
    weight: 0.13043478260869565,
  },
  {
    color: 'black',
    text: 'DE',
    weight: 0.043478260869565216,
  },
  {
    color: 'black',
    text: 'BR',
    weight: 0,
  },
];

describe('TagCloudChart', function () {
  let wrapperPropsWithIndexes: TagCloudChartProps;
  let wrapperPropsWithColumnNames: TagCloudChartProps;

  beforeEach(() => {
    jest.mocked(Wordcloud).mockClear();
  });

  beforeAll(() => {
    wrapperPropsWithIndexes = {
      visData,
      visParams,
      palettesRegistry,
      fireEvent: jest.fn(),
      renderComplete: jest.fn(),
      syncColors: false,
      visType: 'tagcloud',
      isDarkMode: false,
    };

    wrapperPropsWithColumnNames = {
      visData,
      visParams: {
        ...visParams,
        bucket: {
          type: 'vis_dimension',
          accessor: {
            id: geoDestId,
            name: geoDestId,
            meta: { type: 'string' },
          },
          format: { id: 'string', params: {} },
        },
        metric: {
          type: 'vis_dimension',
          accessor: {
            id: countId,
            name: countId,
            meta: { type: 'number' },
          },
          format: { id: 'number', params: {} },
        },
      },
      palettesRegistry,
      fireEvent: jest.fn(),
      renderComplete: jest.fn(),
      syncColors: false,
      visType: 'tagcloud',
      isDarkMode: false,
    };
  });

  it('renders the Wordcloud component with', async () => {
    renderWithEuiTheme(<TagCloudChart {...wrapperPropsWithIndexes} />);
    expect(Wordcloud).toHaveBeenCalled();
  });

  it('renders the label correctly', async () => {
    renderWithEuiTheme(<TagCloudChart {...wrapperPropsWithIndexes} />);
    expect(screen.getByTestId('tagCloudLabel')).toHaveTextContent('geo.dest: Descending - Count');
  });

  it('not renders the label if showLabel setting is off', async () => {
    const newVisParams = { ...visParams, showLabel: false };
    const newProps = { ...wrapperPropsWithIndexes, visParams: newVisParams };
    renderWithEuiTheme(<TagCloudChart {...newProps} />);
    expect(screen.queryByTestId('tagCloudLabel')).not.toBeInTheDocument();
  });

  it('receives the data in the correct format for bucket and metric accessors of type number', () => {
    renderWithEuiTheme(<TagCloudChart {...wrapperPropsWithIndexes} />);
    expect(getLastProps(Wordcloud)?.data).toStrictEqual(formattedData);
  });

  it('receives the data in the correct format for bucket and metric accessors of type DatatableColumn', () => {
    renderWithEuiTheme(<TagCloudChart {...wrapperPropsWithColumnNames} />);
    expect(getLastProps(Wordcloud)?.data).toStrictEqual(formattedData);
  });

  it('sets the angles correctly', async () => {
    const newVisParams: TagCloudRendererParams = {
      ...visParams,
      orientation: Orientation.RIGHT_ANGLED,
    };
    const newProps = { ...wrapperPropsWithIndexes, visParams: newVisParams };
    renderWithEuiTheme(<TagCloudChart {...newProps} />);
    expect(getLastProps(Wordcloud)?.endAngle).toBe(90);
    expect(getLastProps(Wordcloud)?.angleCount).toBe(2);
  });

  it('calls filter callback', () => {
    renderWithEuiTheme(<TagCloudChart {...wrapperPropsWithIndexes} />);
    getLastProps(Settings)?.onElementClick?.([
      [
        {
          text: 'BR',
          weight: 0.17391304347826086,
          color: '#d36086',
        },
        {
          specId: 'tagCloud',
          key: 'tagCloud',
        },
      ],
    ]);
    expect(wrapperPropsWithIndexes.fireEvent).toHaveBeenCalled();
  });

  test('should apply overrides at the right level', async () => {
    renderWithEuiTheme(
      <TagCloudChart
        {...wrapperPropsWithIndexes}
        overrides={{ settings: { rotation: -90 }, chart: { title: 'Hello' } }}
      />
    );
    expect(getLastProps(Chart)?.title).toBe('Hello');
    expect(getLastProps(Settings)?.rotation).toBe(-90);
  });
});
