/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { ApplicationPicker } from './application_picker';

const mockFetch = jest.fn();
const mockApiClient = { fetch: mockFetch };
jest.mock('../../../hooks/use_api_client', () => ({ useApiClient: () => mockApiClient }));

const APPLICATIONS = [
  { serviceName: 'shop', source: 'otel', applicationType: 'web' },
  { serviceName: 'legacy', source: 'classic', applicationType: 'web' },
  { serviceName: 'shop', source: 'otel', applicationType: 'mobile' },
];

const renderPicker = (onChange = jest.fn()) => {
  render(
    <I18nProvider>
      <ApplicationPicker serviceName="" isMobile={false} onChange={onChange} />
    </I18nProvider>
  );
  return onChange;
};

const openPicker = async () => {
  await waitFor(() => expect(mockFetch).toHaveBeenCalled());
  fireEvent.click(screen.getByTestId('comboBoxToggleListButton'));
};

describe('ApplicationPicker', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue({ applications: APPLICATIONS });
  });

  it('offers EDOT web and mobile applications, telling apart those sharing a name', async () => {
    const onChange = renderPicker();
    await openPicker();

    expect(await screen.findByRole('option', { name: 'shop' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'legacy' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'shop (mobile)' }));
    expect(onChange).toHaveBeenCalledWith({ serviceName: 'shop', isMobile: true });
  });

  it('takes a typed name as a web application', async () => {
    const onChange = renderPicker();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    const input = screen.getByTestId('comboBoxSearchInput');
    fireEvent.change(input, { target: { value: ' quiet-shop ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith({ serviceName: 'quiet-shop', isMobile: false });
  });
});
