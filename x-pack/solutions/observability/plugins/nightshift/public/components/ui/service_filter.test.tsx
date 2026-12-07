/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { ServiceFilter } from './service_filter';
import { useFetchInvestigationServices } from '../../data/investigations/use_fetch_investigation_services';

jest.mock('../../data/investigations/use_fetch_investigation_services');

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );

beforeEach(() => {
  (useFetchInvestigationServices as jest.Mock).mockReturnValue({
    services: [
      { service: 'checkout', count: 2 },
      { service: 'shipping', count: 6 },
    ],
    isLoading: false,
  });
});

describe('ServiceFilter', () => {
  it('lists services with their counts, busiest first', () => {
    wrap(<ServiceFilter selected={[]} onChange={jest.fn()} testSubject="services" />);
    fireEvent.click(screen.getByTestId('servicesButton'));

    const labels = screen.getAllByRole('option').map((option) => option.textContent);
    expect(labels[0]).toMatch(/^shipping.*6$/);
    expect(labels[1]).toMatch(/^checkout.*2$/);
  });

  it('keeps a selected service listed and adds to the selection', () => {
    const onChange = jest.fn();
    wrap(<ServiceFilter selected={['cart']} onChange={onChange} testSubject="services" />);
    fireEvent.click(screen.getByTestId('servicesButton'));

    expect(screen.getByTestId('servicesOption-cart')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('servicesOption-shipping'));
    expect(onChange).toHaveBeenLastCalledWith(['shipping', 'cart']);
  });
});
