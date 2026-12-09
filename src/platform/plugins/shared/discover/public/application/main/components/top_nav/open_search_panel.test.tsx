/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { httpServiceMock } from '@kbn/core/public/mocks';
import { OpenSearchPanel } from './open_search_panel';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  DISCOVER_SESSION_API_BASE_PATH,
  DISCOVER_SESSION_API_VERSION,
} from '../../../../../common/constants';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import { createDiscoverSessionClient } from '../../../../session/api_client';

jest.mock('../../../../hooks/use_discover_services');

const useDiscoverServicesMock = jest.mocked(useDiscoverServices);
const http = httpServiceMock.createStartContract();
const listingLimit = 1000;

const mockUseDiscoverServicesMock = (capabilitiesOptions: object) => {
  const services = {
    addBasePath: (path: string) => path,
    application: { getUrlForApp: jest.fn() },
    capabilities: capabilitiesOptions,
    core: {},
    http,
    discoverSessionClient: createDiscoverSessionClient(http),
    notifications: { toasts: { addSuccess: jest.fn() } },
    savedObjectsFinder: { Finder: jest.fn() },
    uiSettings: { get: jest.fn(() => listingLimit) },
  } as unknown as ReturnType<typeof useDiscoverServices>;
  useDiscoverServicesMock.mockReturnValue(services);
  return services;
};

describe('OpenSearchPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    http.get.mockResolvedValue({ data: [], meta: { page: 1, per_page: 1, total: 0 } });
  });

  it('lists Discover sessions from the public search API and opens the selected one', async () => {
    http.get.mockResolvedValue({
      data: [{ id: 'session-id', data: { title: 'My session' }, meta: {} }],
      meta: { page: 1, per_page: 1000, total: 1 },
    });
    mockUseDiscoverServicesMock({ discover_v2: { save: false } });
    const onClose = jest.fn();
    const onOpenSavedSearch = jest.fn();

    renderWithI18n(<OpenSearchPanel onClose={onClose} onOpenSavedSearch={onOpenSavedSearch} />);
    await userEvent.click(await screen.findByTestId('savedObjectTitleMy-session'));

    expect(http.get).toHaveBeenCalledWith(DISCOVER_SESSION_API_BASE_PATH, {
      version: DISCOVER_SESSION_API_VERSION,
      query: expect.objectContaining({ per_page: listingLimit }),
    });
    expect(onOpenSavedSearch).toHaveBeenCalledWith('session-id');
    expect(onClose).toHaveBeenCalled();
  });

  it('renders "manage discover sessions" and "import session" buttons if user has permissions', async () => {
    mockUseDiscoverServicesMock({
      savedObjectsManagement: { edit: true },
      discover_v2: { save: true },
    });

    renderWithI18n(<OpenSearchPanel onClose={jest.fn()} onOpenSavedSearch={jest.fn()} />);

    expect(await screen.findByTestId('loadSearchForm', {}, { timeout: 0 })).toBeVisible();
    expect(screen.getByText(/open discover session/i)).toBeVisible();
    expect(screen.getByText(/manage discover sessions/i)).toBeVisible();
    expect(screen.getByTestId('importDiscoverSessionBtn')).toBeVisible();
  });

  it('should not render "manage discover sessions" and "import session" buttons without permissions', async () => {
    mockUseDiscoverServicesMock({
      savedObjectsManagement: { edit: false, delete: false },
      discover_v2: { save: false },
    });

    renderWithI18n(<OpenSearchPanel onClose={jest.fn()} onOpenSavedSearch={jest.fn()} />);
    expect(await screen.findByTestId('loadSearchForm', {}, { timeout: 0 })).toBeVisible();
    expect(screen.getByText(/open discover session/i)).toBeVisible();
    expect(screen.queryByTestId('manageSearchesBtn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('importDiscoverSessionBtn')).not.toBeInTheDocument();
  });

  it('switches to the import form when "import session" is clicked', async () => {
    mockUseDiscoverServicesMock({ discover_v2: { save: true } });

    renderWithI18n(<OpenSearchPanel onClose={jest.fn()} onOpenSavedSearch={jest.fn()} />);
    await userEvent.click(await screen.findByTestId('importDiscoverSessionBtn'));

    expect(screen.getByRole('heading', { name: /import discover session/i })).toBeVisible();
    expect(screen.getByTestId('importDiscoverSessionJsonFilePicker')).toBeInTheDocument();
    expect(screen.queryByText(/open discover session/i)).not.toBeInTheDocument();
  });

  it('shows a success toast and opens the session after a successful import', async () => {
    const sessionData = { title: 'My session', description: '', tabs: [] };
    http.post
      .mockResolvedValueOnce({ data: sessionData })
      .mockResolvedValueOnce({ id: 'new-id', data: sessionData });
    const { notifications } = mockUseDiscoverServicesMock({ discover_v2: { save: true } });
    const onClose = jest.fn();
    const onOpenSavedSearch = jest.fn();

    renderWithI18n(<OpenSearchPanel onClose={onClose} onOpenSavedSearch={onOpenSavedSearch} />);
    await userEvent.click(await screen.findByTestId('importDiscoverSessionBtn'));
    await userEvent.upload(
      screen.getByTestId('importDiscoverSessionJsonFilePicker'),
      new File([JSON.stringify(sessionData)], 'session.json', { type: 'application/json' })
    );
    await waitFor(() =>
      expect(screen.getByTestId('importDiscoverSessionJsonImportButton')).toBeEnabled()
    );
    await userEvent.click(screen.getByTestId('importDiscoverSessionJsonImportButton'));

    await waitFor(() => expect(onOpenSavedSearch).toHaveBeenCalledWith('new-id'));
    expect(notifications.toasts.addSuccess).toHaveBeenCalledWith(
      'Discover session "My session" imported successfully.'
    );
    expect(onClose).toHaveBeenCalled();
  });
});
