/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { RemoteClustersSettingsResponse } from '../../../common/indices';
import { RemoteClustersSettingsFlyout } from './remote_clusters_settings_flyout';

const mockFetch = jest.fn();
// One client for every render, as the real hook memoizes it.
const mockApiClient = { fetch: (...args: unknown[]) => mockFetch(...args) };
jest.mock('../../hooks/use_api_client', () => ({ useApiClient: () => mockApiClient }));

const GET_ENDPOINT = 'GET /internal/digital_experience/settings';
const PUT_ENDPOINT = 'PUT /internal/digital_experience/settings';

const loaded = (
  settings: Partial<RemoteClustersSettingsResponse['settings']> = {}
): RemoteClustersSettingsResponse => ({
  settings: { useAllRemoteClusters: false, selectedRemoteClusters: [], ...settings },
  remoteClusters: [
    { name: 'eu-west', isConnected: true },
    { name: 'us-east', isConnected: false },
  ],
  isCrossProjectSearch: false,
});

const respondWith = (response: RemoteClustersSettingsResponse | Error) =>
  mockFetch.mockImplementation(
    async (endpoint: string, options?: { params?: { body?: Record<string, unknown> } }) => {
      if (response instanceof Error) {
        throw response;
      }
      if (endpoint === PUT_ENDPOINT) {
        return { ...response, settings: options?.params?.body };
      }
      return response;
    }
  );

const renderFlyout = () => {
  const onClose = jest.fn();
  const onSaved = jest.fn();
  render(<RemoteClustersSettingsFlyout onClose={onClose} onSaved={onSaved} />, {
    wrapper: ({ children }) => (
      <I18nProvider>
        <EuiProvider>{children}</EuiProvider>
      </I18nProvider>
    ),
  });
  return { onClose, onSaved };
};

const useAllSwitch = () => screen.findByTestId('digitalExperienceRemoteClustersUseAll');
const saveButton = () => screen.getByTestId('digitalExperienceRemoteClustersSave');

beforeEach(() => {
  jest.clearAllMocks();
});

describe('RemoteClustersSettingsFlyout', () => {
  it('reads the settings and starts with nothing to save', async () => {
    respondWith(loaded());
    renderFlyout();

    expect(await useAllSwitch()).not.toBeChecked();
    expect(mockFetch).toHaveBeenCalledWith(GET_ENDPOINT, expect.anything());
    expect(saveButton()).toBeDisabled();
  });

  it('saves searching all remote clusters, which hides the picker', async () => {
    respondWith(loaded());
    const { onSaved } = renderFlyout();

    fireEvent.click(await useAllSwitch());
    expect(screen.queryByTestId('digitalExperienceRemoteClustersSelect')).not.toBeInTheDocument();
    fireEvent.click(saveButton());

    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(PUT_ENDPOINT, {
        params: { body: { useAllRemoteClusters: true, selectedRemoteClusters: [] } },
      })
    );
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith({
        useAllRemoteClusters: true,
        selectedRemoteClusters: [],
      })
    );
  });

  it('offers the remote clusters of this cluster', async () => {
    respondWith(loaded());
    renderFlyout();

    await screen.findByTestId('digitalExperienceRemoteClustersSelect');
    fireEvent.click(screen.getByTestId('comboBoxToggleListButton'));

    expect(await screen.findByText('eu-west')).toBeInTheDocument();
    expect(screen.getByText('us-east')).toBeInTheDocument();
  });

  it('keeps a selected cluster the settings no longer find, so it can be cleared', async () => {
    respondWith(loaded({ selectedRemoteClusters: ['gone'] }));
    renderFlyout();

    expect(await screen.findByText('gone (not found)')).toBeInTheDocument();
  });

  it('shows why the settings could not be saved, and lets them be saved again', async () => {
    respondWith(loaded());
    renderFlyout();
    mockFetch.mockImplementation(async (endpoint: string) => {
      if (endpoint === PUT_ENDPOINT) {
        throw Object.assign(new Error('Forbidden'), {
          body: { statusCode: 403, message: 'No privilege' },
        });
      }
      return loaded();
    });

    fireEvent.click(await useAllSwitch());
    fireEvent.click(saveButton());

    expect(await screen.findByText('No privilege')).toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  it('offers a retry when the settings fail to load', async () => {
    respondWith(Object.assign(new Error('Boom'), { body: { statusCode: 500, message: 'Down' } }));
    renderFlyout();

    expect(await screen.findByTestId('digitalExperienceRemoteClustersError')).toBeInTheDocument();
    expect(screen.getByText('Down')).toBeInTheDocument();
  });
});
