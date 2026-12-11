/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { BarSeriesProps, SettingsProps } from '@elastic/charts';
import { I18nProvider } from '@kbn/i18n-react';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { ErrorHistogram } from './error_histogram';

const mockSettings: SettingsProps[] = [];
const mockSeries: BarSeriesProps[] = [];

// jsdom draws no canvas, so the test reads what the chart is given.
jest.mock('@elastic/charts', () => {
  const actual = jest.requireActual('@elastic/charts');
  return {
    ...actual,
    Settings: (props: SettingsProps) => {
      mockSettings.push(props);
      return null;
    },
    BarSeries: (props: BarSeriesProps) => {
      mockSeries.push(props);
      return null;
    },
  };
});

jest.mock('../../../hooks/use_kibana_services');

const Wrapper = ({ children }: { children: React.ReactNode }) => {
  return (
    <I18nProvider>
      <EuiProvider>{children}</EuiProvider>
    </I18nProvider>
  );
};

beforeEach(() => {
  mockSettings.length = 0;
  mockSeries.length = 0;
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('ErrorHistogram', () => {
  const HOUR = 60 * 60 * 1000;
  const START = Date.parse('2021-01-18T12:00:00.000Z');

  it('draws a bar per bucket, from the start of the range, over the whole range', () => {
    render(
      <ErrorHistogram
        histogram={[0, 3, 0, 1]}
        range={{ start: '2021-01-18T12:00:00.000Z', end: '2021-01-18T13:00:00.000Z' }}
        errorType="TypeError"
      />,
      { wrapper: Wrapper }
    );

    expect(screen.getByTestId('digitalExperienceErrorHistogram')).toBeInTheDocument();
    expect(mockSeries[0]?.data).toEqual([
      { timestamp: START, count: 0 },
      { timestamp: START + HOUR / 4, count: 3 },
      { timestamp: START + HOUR / 2, count: 0 },
      { timestamp: START + (3 * HOUR) / 4, count: 1 },
    ]);
    expect(mockSettings[0]?.xDomain).toEqual({
      min: START,
      max: START + HOUR,
      minInterval: HOUR / 4,
    });
  });

  it('is named for assistive technology by the error type', () => {
    render(
      <ErrorHistogram
        histogram={[1]}
        range={{ start: '2021-01-18T12:00:00.000Z', end: '2021-01-18T13:00:00.000Z' }}
        errorType="RangeError"
      />,
      { wrapper: Wrapper }
    );

    expect(mockSettings[0]?.ariaLabel).toBe('Occurrences of RangeError over time');
  });
});
