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
import { useOwnershipServices } from '../../data/ownership/use_ownership_api';

jest.mock('../../data/investigations/use_fetch_investigation_services');
jest.mock('../../data/ownership/use_ownership_api');

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );

const records = [
  { name: 'shipping', status: 'confirmed' },
  { name: 'cart', status: 'suggested', seen_in_data: { last_seen: '2026-12-08T10:00:00Z' } },
  { name: 'checkout', status: 'suggested' },
  { name: 'gone', status: 'dismissed' },
];

const optionTexts = () => screen.getAllByRole('option').map((option) => option.textContent ?? '');

beforeEach(() => {
  (useOwnershipServices as jest.Mock).mockReturnValue({ data: { services: records } });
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
  it('lists Confirmed (confirmed and seen in data) first, then Suggested, busiest first, with badges', () => {
    wrap(<ServiceFilter selected={[]} onChange={jest.fn()} testSubject="services" />);
    fireEvent.click(screen.getByTestId('services'));

    expect(screen.getByTestId('servicesOption-shipping')).toHaveTextContent(/shipping.*6$/);
    const text = screen.getByTestId('servicesPanel').textContent ?? '';
    expect(text.indexOf('Confirmed')).toBeLessThan(text.indexOf('Suggested'));
    expect(text.indexOf('shipping')).toBeLessThan(text.indexOf('cart'));
    expect(text.indexOf('cart')).toBeLessThan(text.indexOf('Suggested'));
    expect(text.indexOf('Suggested')).toBeLessThan(text.indexOf('checkout'));
    expect(text.indexOf('checkout')).toBeLessThan(text.indexOf('orphan'));
    expect(screen.getByTestId('servicesOption-shipping')).toHaveTextContent('Confirmed');
    expect(screen.getByTestId('servicesOption-cart')).toHaveTextContent('Seen in data');
    expect(screen.getByTestId('servicesOption-checkout')).toHaveTextContent('Suggested');
    expect(screen.queryByTestId('servicesOption-gone')).not.toBeInTheDocument();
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

  it('searches across both groups', () => {
    wrap(<ServiceFilter selected={[]} onChange={jest.fn()} testSubject="services" />);
    fireEvent.click(screen.getByTestId('services'));
    fireEvent.change(screen.getByTestId('servicesSearch'), { target: { value: 'c' } });

    const rows = optionTexts().join('|');
    expect(rows).toMatch(/cart/);
    expect(rows).toMatch(/checkout/);
    expect(rows).not.toMatch(/shipping/);
  });
});
