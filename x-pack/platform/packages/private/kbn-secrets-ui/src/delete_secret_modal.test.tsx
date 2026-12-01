/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { SecretMetadata } from '@kbn/secrets';
import { DeleteSecretModal } from './delete_secret_modal';
import { createSecretsApiMock, createSecretsUiWrapper } from './test_helpers';

const secret: SecretMetadata = {
  name: 'api_key',
  createdBy: null,
  createdAt: '2026-11-30T10:00:00.000Z',
  updatedBy: null,
  updatedAt: '2026-11-30T10:00:00.000Z',
};

const renderModal = () => {
  const api = createSecretsApiMock();
  api.deleteSecret.mockResolvedValue(undefined);
  const { Wrapper } = createSecretsUiWrapper({ api });
  const onClose = jest.fn();
  render(<DeleteSecretModal secret={secret} onClose={onClose} />, { wrapper: Wrapper });
  return { api, onClose };
};

describe('DeleteSecretModal', () => {
  it('names the secret and warns that workflows may fail', () => {
    renderModal();

    expect(screen.getByText('Delete secret "api_key"?')).toBeInTheDocument();
    expect(
      screen.getByText(/Some workflows may start failing if they are using this secret/)
    ).toBeInTheDocument();
  });

  it('closes without deleting when cancelled', async () => {
    const { api, onClose } = renderModal();

    await userEvent.click(screen.getByTestId('confirmModalCancelButton'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(api.deleteSecret).not.toHaveBeenCalled();
  });

  it('deletes the secret when confirmed, then closes', async () => {
    const { api, onClose } = renderModal();

    await userEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(api.deleteSecret).toHaveBeenCalledWith({ name: 'api_key' });
  });

  it('closes when the deletion fails, because the failure is reported in a toast by the hook', async () => {
    const { api, onClose } = renderModal();
    api.deleteSecret.mockRejectedValue(
      Object.assign(new Error('Request failed'), { body: { message: 'Not allowed' } })
    );

    await userEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
