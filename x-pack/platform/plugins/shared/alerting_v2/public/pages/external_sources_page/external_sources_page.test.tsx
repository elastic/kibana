/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { externalSourceKeys } from '../../hooks/query_key_factory';
import { createTestQueryClient, ListPageTestProviders } from '../../test_utils/test_providers';
import { ExternalSourcesPage } from './external_sources_page';

jest.mock('../../hooks/use_fetch_external_sources', () => ({
  useFetchExternalSources: () => ({ data: [], isLoading: false, error: null }),
}));

jest.mock('../../components/external_sources/external_sources_table', () => ({
  ExternalSourcesTable: () => <div data-test-subj="mockExternalSourcesTable" />,
}));

jest.mock('../../components/external_source_form/create_external_source_flyout', () => ({
  CreateExternalSourceFlyout: ({
    onClose,
    onDone,
  }: {
    onClose: () => void;
    onDone: () => void;
  }) => (
    <div data-test-subj="mockCreateExternalSourceFlyout">
      <button type="button" data-test-subj="mockFlyoutClose" onClick={onClose}>
        close
      </button>
      <button type="button" data-test-subj="mockFlyoutDone" onClick={onDone}>
        done
      </button>
    </div>
  ),
}));

const renderPage = () => {
  const queryClient = createTestQueryClient();
  const invalidateQueries = jest.spyOn(queryClient, 'invalidateQueries');

  render(
    <ListPageTestProviders queryClient={queryClient}>
      <ExternalSourcesPage />
    </ListPageTestProviders>
  );

  return { invalidateQueries };
};

describe('ExternalSourcesPage', () => {
  // `AppHeader` renders its menu behind a `React.lazy` boundary: resolve it once here so every test can query the menu synchronously.
  beforeAll(async () => {
    renderPage();
    await screen.findByTestId('connectExternalSourceButton');
    cleanup();
  }, 60_000);

  it('renders the sources table, the experimental badge, and no flyout until asked', () => {
    renderPage();

    expect(screen.getByTestId('mockExternalSourcesTable')).toBeInTheDocument();
    expect(screen.getByText('External sources')).toBeInTheDocument();
    expect(screen.getByTestId('alertingV2ExperimentalBadge')).toHaveTextContent('Experimental');
    expect(screen.getByTestId('connectExternalSourceButton')).toHaveTextContent('Connect source');
    expect(screen.queryByTestId('mockCreateExternalSourceFlyout')).not.toBeInTheDocument();
  });

  it('opens the flyout from the Connect source button', () => {
    renderPage();

    fireEvent.click(screen.getByTestId('connectExternalSourceButton'));

    expect(screen.getByTestId('mockCreateExternalSourceFlyout')).toBeInTheDocument();
  });

  it('closes the flyout without refetching the list when it is dismissed', () => {
    const { invalidateQueries } = renderPage();

    fireEvent.click(screen.getByTestId('connectExternalSourceButton'));
    fireEvent.click(screen.getByTestId('mockFlyoutClose'));

    expect(screen.queryByTestId('mockCreateExternalSourceFlyout')).not.toBeInTheDocument();
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it('closes the flyout and refetches the list when a source was connected', () => {
    const { invalidateQueries } = renderPage();

    fireEvent.click(screen.getByTestId('connectExternalSourceButton'));
    fireEvent.click(screen.getByTestId('mockFlyoutDone'));

    expect(screen.queryByTestId('mockCreateExternalSourceFlyout')).not.toBeInTheDocument();
    expect(invalidateQueries).toHaveBeenCalledWith(externalSourceKeys.all);
  });
});
