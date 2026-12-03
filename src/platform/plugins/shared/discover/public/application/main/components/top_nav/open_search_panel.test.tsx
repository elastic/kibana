/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { OpenSearchPanel } from './open_search_panel';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';

jest.mock('../../../../hooks/use_discover_services');

const useDiscoverServicesMock = jest.mocked(useDiscoverServices);

const mockUseDiscoverServicesMock = (capabilitiesOptions: object) => {
  useDiscoverServicesMock.mockReturnValue({
    addBasePath: (path: string) => path,
    application: { getUrlForApp: jest.fn() },
    capabilities: capabilitiesOptions,
    core: {},
    notifications: { toasts: { addSuccess: jest.fn() } },
    savedObjectsFinder: { Finder: jest.fn() },
  } as unknown as ReturnType<typeof useDiscoverServices>);
};

describe('OpenSearchPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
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
});
