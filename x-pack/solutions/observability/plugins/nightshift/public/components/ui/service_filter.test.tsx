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
jest.mock('../../pages/ownership/option_actions', () => ({ OptionActions: () => null }));

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );

const rows = () =>
  Array.from(screen.getByTestId('servicesPanel').querySelectorAll('li')).map((row) =>
    (row.textContent ?? '').replace(/\s+/g, ' ').trim()
  );

beforeEach(() => {
  (useFetchInvestigationServices as jest.Mock).mockReturnValue({
    services: [
      { service: 'checkout', count: 2 },
      { service: 'shipping', count: 6 },
      { service: 'orphan', count: 1 },
    ],
    isLoading: false,
  });
  (useOwnershipServices as jest.Mock).mockReturnValue({
    data: {
      services: [
        { name: 'checkout', status: 'accepted' },
        { name: 'shipping', status: 'accepted' },
        { name: 'idle', status: 'suggested' },
      ],
    },
    isLoading: false,
  });
});

describe('ServiceFilter', () => {
  it('lists ownership services with investigation counts — not investigation-only names', () => {
    wrap(<ServiceFilter selected={[]} onChange={jest.fn()} testSubject="services" />);
    fireEvent.click(screen.getByTestId('services'));

    expect(rows()).toEqual(['shipping6', 'checkout2', 'idle0']);
    expect(screen.queryByTestId('servicesOption-orphan')).not.toBeInTheDocument();
  });

  it('is multi-select and keeps a selected ownership service', () => {
    const onChange = jest.fn();
    wrap(<ServiceFilter selected={['idle']} onChange={onChange} testSubject="services" />);
    fireEvent.click(screen.getByTestId('services'));

    expect(screen.getByTestId('servicesOption-idle')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('servicesOption-shipping'));
    expect(onChange).toHaveBeenLastCalledWith(expect.arrayContaining(['shipping', 'idle']));
    expect(onChange.mock.calls[0][0]).toHaveLength(2);
  });
});
