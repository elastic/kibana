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

const optionTexts = () => screen.getAllByRole('option').map((option) => option.textContent ?? '');

beforeEach(() => {
  (useFetchInvestigationServices as jest.Mock).mockReturnValue({
    services: [
      { service: 'checkout', count: 2 },
      { service: 'shipping', count: 6 },
      { service: 'orphan', count: 1 },
    ],
    isLoading: false,
  });
});

describe('ServiceFilter', () => {
  it('lists service names with their counts, busiest first, with no headings or marks', () => {
    wrap(<ServiceFilter selected={[]} onChange={jest.fn()} testSubject="services" />);
    fireEvent.click(screen.getByTestId('services'));

    expect(optionTexts().map((text) => text.split('.')[0] + text.slice(-1))).toEqual([
      'shipping6',
      'checkout2',
      'orphan1',
    ]);
    const panel = screen.getByTestId('servicesPanel');
    expect(panel.textContent).not.toMatch(/Confirmed|Suggested/);
    expect(panel.querySelector('[role="img"]')).toBeNull();
  });

  it('is still multi-select: it adds to the selection and keeps a selected service listed', () => {
    const onChange = jest.fn();
    wrap(<ServiceFilter selected={['unseen']} onChange={onChange} testSubject="services" />);
    fireEvent.click(screen.getByTestId('services'));

    expect(screen.getByTestId('servicesOption-unseen')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('servicesOption-shipping'));
    expect(onChange).toHaveBeenLastCalledWith(expect.arrayContaining(['shipping', 'unseen']));
    expect(onChange.mock.calls[0][0]).toHaveLength(2);
  });

  it('searches by name', () => {
    wrap(<ServiceFilter selected={[]} onChange={jest.fn()} testSubject="services" />);
    fireEvent.click(screen.getByTestId('services'));
    fireEvent.change(screen.getByTestId('servicesSearch'), { target: { value: 'check' } });

    const rows = optionTexts().join('|');
    expect(rows).toMatch(/checkout/);
    expect(rows).not.toMatch(/shipping/);
  });
});
