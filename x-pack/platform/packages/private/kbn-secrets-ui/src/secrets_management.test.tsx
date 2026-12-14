/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { SecretMetadata, SecretsListResponse } from '@kbn/secrets';
import { SecretsManagement } from './secrets_management';
import {
  createSecretsApiMock,
  createSecretsUiWrapper,
  createTestQueryClient,
} from './test_helpers';

const secret: SecretMetadata = {
  name: 'api_key',
  description: 'Used by X',
  createdBy: null,
  createdAt: '2026-11-30T10:00:00.000Z',
  updatedBy: null,
  updatedAt: '2026-11-30T10:00:00.000Z',
};

/** What the server answers with: the status is how the page tells a missing privilege apart. */
const httpError = ({ status, message }: { status: number; message: string }) =>
  Object.assign(new Error('Request failed'), { response: { status }, body: { message } });

const renderManagement = (secrets: SecretMetadata[] = []) => {
  const api = createSecretsApiMock();
  api.listSecrets.mockResolvedValue({ secrets, authors: [] });
  const { Wrapper } = createSecretsUiWrapper({ api });
  render(<SecretsManagement />, { wrapper: Wrapper });
  return { api };
};

describe('SecretsManagement', () => {
  it('shows a spinner while the secrets load, and the secrets once they have', async () => {
    const api = createSecretsApiMock();
    let loadSecrets: (response: SecretsListResponse) => void = () => {};
    api.listSecrets.mockReturnValue(
      new Promise((resolve) => {
        loadSecrets = resolve;
      })
    );
    const { Wrapper } = createSecretsUiWrapper({ api });

    render(<SecretsManagement />, { wrapper: Wrapper });
    expect(screen.getByTestId('secretsLoading')).toBeInTheDocument();

    loadSecrets({ secrets: [secret], authors: [] });

    expect(await screen.findByRole('row', { name: /api_key/ })).toBeInTheDocument();
    expect(screen.queryByTestId('secretsLoading')).not.toBeInTheDocument();
  });

  it('tells a user without the privilege that they have no access', async () => {
    const api = createSecretsApiMock();
    api.listSecrets.mockRejectedValue(httpError({ status: 403, message: 'Forbidden' }));
    const { Wrapper } = createSecretsUiWrapper({ api });

    render(<SecretsManagement />, { wrapper: Wrapper });

    const callout = await screen.findByTestId('secretsLoadError');
    expect(callout).toHaveTextContent('You do not have access to the secrets');
    expect(callout).toHaveTextContent('Forbidden');
  });

  it('warns that secrets are unavailable, with the reason from the server', async () => {
    const api = createSecretsApiMock();
    api.listSecrets.mockRejectedValue(
      httpError({ status: 503, message: 'No encryption key is configured' })
    );
    const { Wrapper } = createSecretsUiWrapper({ api });

    render(<SecretsManagement />, { wrapper: Wrapper });

    const callout = await screen.findByTestId('secretsUnavailable');
    expect(callout).toHaveTextContent('Secrets are not available');
    expect(callout).toHaveTextContent('No encryption key is configured');
  });

  it('keeps the loaded secrets when a refresh fails, warns that they may be out of date, and lets the server judge a name', async () => {
    const api = createSecretsApiMock();
    api.listSecrets.mockResolvedValue({ secrets: [secret], authors: [] });
    const queryClient = createTestQueryClient();
    const { Wrapper } = createSecretsUiWrapper({ api, queryClient });
    render(<SecretsManagement />, { wrapper: Wrapper });
    await screen.findByRole('row', { name: /api_key/ });

    api.listSecrets.mockRejectedValue(httpError({ status: 500, message: 'Connection lost' }));
    await act(() => queryClient.refetchQueries());

    expect(await screen.findByTestId('secretsRefreshError')).toHaveTextContent('Connection lost');
    expect(screen.getByRole('row', { name: /api_key/ })).toBeInTheDocument();
    expect(screen.queryByTestId('secretsLoadError')).not.toBeInTheDocument();

    // The listed secret may have been deleted since, so its name is not refused before the request.
    await userEvent.click(screen.getByTestId('secretCreateButton'));
    await userEvent.type(screen.getByTestId('secretNameInput'), 'api_key');
    await userEvent.type(screen.getByTestId('secretValueInput'), 'correct-horse-battery-staple');
    await userEvent.click(screen.getByTestId('secretSaveButton'));
    expect(api.createSecret).toHaveBeenCalledWith(expect.objectContaining({ name: 'api_key' }));
  });

  it('offers to create the first secret when there are none', async () => {
    renderManagement([]);

    await userEvent.click(await screen.findByTestId('secretCreateButton'));

    expect(screen.getByTestId('secretFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('secretNameInput')).toBeEnabled();
  });

  it('opens the secret of a row to edit it', async () => {
    renderManagement([secret]);
    const row = await screen.findByRole('row', { name: /api_key/ });

    await userEvent.click(within(row).getByTestId('secretEditAction'));

    expect(screen.getByTestId('secretFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('secretNameInput')).toHaveValue('api_key');
    expect(screen.getByTestId('secretNameInput')).toBeDisabled();
  });

  it('asks for confirmation before deleting the secret of a row', async () => {
    const { api } = renderManagement([secret]);
    const row = await screen.findByRole('row', { name: /api_key/ });

    await userEvent.click(within(row).getByTestId('secretDeleteAction'));

    expect(screen.getByTestId('deleteSecretModal')).toHaveTextContent('Delete secret "api_key"?');
    expect(api.deleteSecret).not.toHaveBeenCalled();
  });
});
