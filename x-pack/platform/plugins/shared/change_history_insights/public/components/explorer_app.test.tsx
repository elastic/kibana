/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import type { HttpFetchOptions, HttpFetchOptionsWithPath } from '@kbn/core-http-browser';
import type {
  ListProvidersResponse,
  ObjectInsightsResponse,
  SearchProviderObjectsResponse,
} from '../../common';
import { ExplorerApp } from './explorer_app';

const BASE = '/internal/change_history_insights/providers';

const providersResponse: ListProvidersResponse = {
  providers: [
    {
      id: 'alerting-v2-rule',
      label: 'Rules',
      metrics: [],
      supportsSearch: true,
    },
    {
      id: 'dashboard',
      label: 'Dashboards',
      metrics: [],
      supportsSearch: false,
    },
  ],
};

const objects = [
  { id: 'rule-1', title: 'CPU usage rule' },
  { id: 'rule-2', title: 'Disk space rule' },
];

const objectSearchInput = (): HTMLElement =>
  within(screen.getByTestId('changeHistoryInsightsObjectSearch')).getByRole('combobox');

const findObjectSearchInput = async (): Promise<HTMLElement> =>
  within(await screen.findByTestId('changeHistoryInsightsObjectSearch')).getByRole('combobox');

const insightsFor = (providerId: string, objectId: string): ObjectInsightsResponse => ({
  providerId,
  objectId,
  objectTitle: `Insights for ${objectId}`,
  metricDefinitions: [],
  versions: [],
  hasMore: false,
});

describe('ExplorerApp', () => {
  const http = httpServiceMock.createStartContract();

  const mockServer = (providers: ListProvidersResponse = providersResponse) => {
    http.get.mockImplementation(
      async (pathOrOptions: string | HttpFetchOptionsWithPath, options?: HttpFetchOptions) => {
        const path = typeof pathOrOptions === 'string' ? pathOrOptions : pathOrOptions.path;
        if (path === BASE) {
          return providers;
        }
        const objectsMatch = path.match(/^.+\/providers\/([^/]+)\/objects$/);
        if (objectsMatch) {
          const search = String(options?.query?.search ?? '').toLowerCase();
          const response: SearchProviderObjectsResponse = {
            objects: objects.filter(({ title }) => title.toLowerCase().includes(search)),
          };
          return response;
        }
        const [, providerId, objectId] =
          path.match(/\/providers\/([^/]+)\/objects\/([^/]+)$/) ?? [];
        return insightsFor(decodeURIComponent(providerId), decodeURIComponent(objectId));
      }
    );
  };

  beforeEach(() => {
    http.get.mockReset();
  });

  it('explains when no providers are available to the user', async () => {
    mockServer({ providers: [] });

    render(<ExplorerApp http={http} />);

    expect(await screen.findByTestId('changeHistoryInsightsNoProviders')).toBeInTheDocument();
    expect(screen.queryByTestId('changeHistoryInsightsProviderSelect')).not.toBeInTheDocument();
  });

  it('shows an error when providers cannot be loaded', async () => {
    http.get.mockRejectedValue(new Error('Service unavailable'));

    render(<ExplorerApp http={http} />);

    expect(await screen.findByTestId('changeHistoryInsightsProvidersError')).toHaveTextContent(
      'Service unavailable'
    );
  });

  it('searches objects of the selected provider and shows insights for the picked one', async () => {
    mockServer();

    render(<ExplorerApp http={http} />);

    const providerSelect = await screen.findByTestId('changeHistoryInsightsProviderSelect');
    expect(providerSelect).toHaveValue('alerting-v2-rule');
    expect(screen.getByTestId('changeHistoryInsightsPickObject')).toBeInTheDocument();

    await userEvent.type(objectSearchInput(), 'disk');

    await userEvent.click(await screen.findByRole('option', { name: 'Disk space rule' }));

    expect(await screen.findByText('Insights for rule-2')).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith(`${BASE}/alerting-v2-rule/objects`, {
      query: { search: 'disk', size: undefined },
      signal: expect.any(AbortSignal),
    });
    expect(screen.queryByRole('option', { name: 'CPU usage rule' })).not.toBeInTheDocument();
  });

  it('accepts a typed object ID for providers without search', async () => {
    mockServer();

    render(<ExplorerApp http={http} />);

    await userEvent.selectOptions(
      await screen.findByTestId('changeHistoryInsightsProviderSelect'),
      'dashboard'
    );

    expect(screen.queryByTestId('changeHistoryInsightsObjectSearch')).not.toBeInTheDocument();
    expect(screen.getByTestId('changeHistoryInsightsObjectIdSubmit')).toBeDisabled();

    await userEvent.type(screen.getByTestId('changeHistoryInsightsObjectIdInput'), ' dash-1 ');
    await userEvent.click(screen.getByTestId('changeHistoryInsightsObjectIdSubmit'));

    expect(await screen.findByText('Insights for dash-1')).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith(`${BASE}/dashboard/objects/dash-1`, expect.anything());
  });

  it('clears the picked object when the provider changes', async () => {
    mockServer();

    render(<ExplorerApp http={http} />);

    await userEvent.click(await findObjectSearchInput());
    await userEvent.click(await screen.findByRole('option', { name: 'CPU usage rule' }));
    expect(await screen.findByText('Insights for rule-1')).toBeInTheDocument();

    await userEvent.selectOptions(
      screen.getByTestId('changeHistoryInsightsProviderSelect'),
      'dashboard'
    );

    await waitFor(() => expect(screen.queryByText('Insights for rule-1')).not.toBeInTheDocument());
    expect(screen.getByTestId('changeHistoryInsightsPickObject')).toBeInTheDocument();
  });
});
