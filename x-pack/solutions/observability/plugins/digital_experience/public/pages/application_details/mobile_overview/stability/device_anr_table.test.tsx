/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { MobileDeviceAnrRate } from '../../../../../common/types/mobile';
import { createFormatters, useFormatters } from '../../../../hooks/use_formatters';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { DeviceAnrTable } from './device_anr_table';

jest.mock('../../../../hooks/use_formatters', () => ({
  ...jest.requireActual('../../../../hooks/use_formatters'),
  useFormatters: jest.fn(),
}));

const DEVICES: MobileDeviceAnrRate[] = [
  { model: 'Galaxy A14', users: 1200, anrUsers: 156, rate: 0.13 },
  { model: 'Pixel 8', users: 900, anrUsers: 4, rate: 0.0044 },
  { model: 'Pixel 4a', users: 12, anrUsers: 1, rate: null },
];

const renderTable = () =>
  render(<DeviceAnrTable devices={DEVICES} />, {
    wrapper: ({ children }) => (
      <I18nProvider>
        <EuiProvider>{children}</EuiProvider>
      </I18nProvider>
    ),
  });

const rateOf = (model: string) =>
  within(screen.getByRole('row', { name: new RegExp(model) })).getByTestId(
    'digitalExperienceMobileDeviceAnrRate'
  );

beforeEach(() => {
  jest.mocked(useFormatters).mockReturnValue(createFormatters(createUiSettingsMock()));
});

describe('DeviceAnrTable', () => {
  it('lists each device model with its users and ANR rate, in the order given', () => {
    renderTable();

    expect(
      screen.getAllByTestId('digitalExperienceMobileDeviceModel').map((cell) => cell.textContent)
    ).toEqual(['Galaxy A14', 'Pixel 8', 'Pixel 4a']);
    expect(screen.getByRole('row', { name: /Galaxy A14/ })).toHaveTextContent('1,200');
    expect(rateOf('Pixel 8')).toHaveTextContent('0.44%');
  });

  it("says when a rate is above Google Play's threshold for a single phone model", async () => {
    renderTable();

    expect(rateOf('Galaxy A14')).toHaveTextContent('13.00%');
    fireEvent.mouseOver(within(rateOf('Galaxy A14')).getByText('13.00%'));
    await waitFor(() =>
      expect(screen.getByRole('tooltip')).toHaveTextContent(
        "Above Google Play's bad behavior threshold"
      )
    );
  });

  it('holds the rate of a device model with too few users back', () => {
    renderTable();

    expect(rateOf('Pixel 4a')).toHaveTextContent('Not enough data');
  });

  it('pages more than 5 device models, 5 at a time', () => {
    const devices = Array.from({ length: 7 }, (_, index) => ({
      model: `Model ${index}`,
      users: 100 - index,
      anrUsers: 1,
      rate: 0.01,
    }));
    render(<DeviceAnrTable devices={devices} />, {
      wrapper: ({ children }) => (
        <I18nProvider>
          <EuiProvider>{children}</EuiProvider>
        </I18nProvider>
      ),
    });

    expect(screen.getAllByTestId('digitalExperienceMobileDeviceModel')).toHaveLength(5);
    expect(screen.getByTestId('pagination-button-1')).toBeInTheDocument();
  });

  it("doesn't page 5 device models or fewer", () => {
    renderTable();

    expect(screen.queryByTestId('pagination-button-0')).toBeNull();
  });
});
