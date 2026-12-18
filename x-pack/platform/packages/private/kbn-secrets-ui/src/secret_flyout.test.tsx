/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { SECRET_VALUE_MAX_LENGTH } from '@kbn/secrets';
import type { SecretMetadata } from '@kbn/secrets';
import { SecretFlyout } from './secret_flyout';
import { createSecretsApiMock, createSecretsUiWrapper } from './test_helpers';

const VALUE = 'correct-horse-battery-staple';

const secret: SecretMetadata = {
  name: 'api_key',
  description: 'Used by X',
  createdBy: null,
  createdAt: '2026-11-30T10:00:00.000Z',
  updatedBy: null,
  updatedAt: '2026-11-30T10:00:00.000Z',
};

const httpError = (message: string) =>
  Object.assign(new Error('Request failed'), { body: { message } });

const renderFlyout = ({
  editing,
  existingNames = [],
}: { editing?: SecretMetadata; existingNames?: string[] } = {}) => {
  const api = createSecretsApiMock();
  api.createSecret.mockResolvedValue(secret);
  api.updateSecret.mockResolvedValue(secret);
  const { Wrapper } = createSecretsUiWrapper({ api });
  const onClose = jest.fn();
  render(<SecretFlyout secret={editing} existingNames={existingNames} onClose={onClose} />, {
    wrapper: Wrapper,
  });
  return { api, onClose };
};

const getSaveButton = () => screen.getByTestId('secretSaveButton');

describe('SecretFlyout when creating a secret', () => {
  it('sends the name, the description and the value, then closes', async () => {
    const { api, onClose } = renderFlyout();
    // Save submits the form from the footer, which is also what lets Enter in a field submit it.
    // user-event ignores the `form` attribute when simulating Enter, so the wiring is checked.
    expect(getSaveButton()).toHaveAttribute('type', 'submit');
    expect(getSaveButton()).toHaveProperty(
      'form',
      screen.getByTestId('secretNameInput').closest('form')
    );

    await userEvent.type(screen.getByTestId('secretNameInput'), 'api_key');
    await userEvent.type(screen.getByTestId('secretDescriptionInput'), 'Used by X');
    await userEvent.type(screen.getByTestId('secretValueInput'), VALUE);
    await userEvent.click(getSaveButton());

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(api.createSecret).toHaveBeenCalledWith({
      name: 'api_key',
      description: 'Used by X',
      value: VALUE,
    });
  });

  it('reports a field once the user has left it, not while they are typing', async () => {
    renderFlyout();

    await userEvent.type(screen.getByTestId('secretNameInput'), 'API_KEY');
    expect(screen.queryByText(/lowercase letters/)).not.toBeInTheDocument();

    await userEvent.tab();
    expect(await screen.findByText(/lowercase letters/)).toBeInTheDocument();
  });

  it('reports a name that is taken before sending anything', async () => {
    const { api } = renderFlyout({ existingNames: ['api_key'] });

    await userEvent.type(screen.getByTestId('secretNameInput'), 'api_key');
    await userEvent.tab();

    expect(await screen.findByText('A secret named "api_key" already exists.')).toBeInTheDocument();
    expect(api.createSecret).not.toHaveBeenCalled();
  });

  it('reports what is missing when saved empty, and sends nothing', async () => {
    const { api, onClose } = renderFlyout();

    await userEvent.click(getSaveButton());

    expect(await screen.findByText(/lowercase letters/)).toBeInTheDocument();
    expect(screen.getByText(/The value must have at least/)).toBeInTheDocument();
    expect(api.createSecret).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps a pasted value that is too long, and reports it instead of cutting it off', async () => {
    const { api } = renderFlyout();
    const tooLong = 'a'.repeat(SECRET_VALUE_MAX_LENGTH + 1);
    await userEvent.type(screen.getByTestId('secretNameInput'), 'api_key');

    await userEvent.click(screen.getByTestId('secretValueInput'));
    await userEvent.paste(tooLong);
    await userEvent.click(getSaveButton());

    expect(screen.getByTestId('secretValueInput')).toHaveValue(tooLong);
    expect(
      await screen.findByText(`Use at most ${SECRET_VALUE_MAX_LENGTH} characters.`)
    ).toBeInTheDocument();
    expect(api.createSecret).not.toHaveBeenCalled();
  });

  it('shows the error of the server, and drops it as soon as the user types', async () => {
    const { api, onClose } = renderFlyout();
    api.createSecret.mockRejectedValue(httpError('A secret with this name already exists'));
    await userEvent.type(screen.getByTestId('secretNameInput'), 'api_key');
    await userEvent.type(screen.getByTestId('secretValueInput'), VALUE);

    await userEvent.click(getSaveButton());

    expect(await screen.findByTestId('secretSaveError')).toHaveTextContent(
      'A secret with this name already exists'
    );
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.type(screen.getByTestId('secretDescriptionInput'), 'x');

    await waitFor(() => expect(screen.queryByTestId('secretSaveError')).not.toBeInTheDocument());
  });

  it('cannot be changed or saved again while a save is still running, so it saves what it shows', async () => {
    const { api } = renderFlyout();
    api.createSecret.mockReturnValue(new Promise(() => {}));
    await userEvent.type(screen.getByTestId('secretNameInput'), 'api_key');
    await userEvent.type(screen.getByTestId('secretValueInput'), VALUE);
    await userEvent.click(getSaveButton());

    expect(screen.getByTestId('secretNameInput')).toBeDisabled();
    expect(screen.getByTestId('secretDescriptionInput')).toBeDisabled();
    expect(screen.getByTestId('secretValueInput')).toBeDisabled();
    expect(getSaveButton()).toBeDisabled();
  });
});

describe('SecretFlyout when editing a secret', () => {
  it('shows the name, which cannot change, and the description, but never the value', () => {
    renderFlyout({ editing: secret });

    expect(screen.getByTestId('secretNameInput')).toHaveValue('api_key');
    expect(screen.getByTestId('secretNameInput')).toBeDisabled();
    expect(screen.getByTestId('secretDescriptionInput')).toHaveValue('Used by X');
    expect(screen.getByTestId('secretValueInput')).toHaveValue('');
  });

  it('cannot be saved until something changes', async () => {
    renderFlyout({ editing: secret });
    expect(getSaveButton()).toBeDisabled();

    await userEvent.type(screen.getByTestId('secretDescriptionInput'), '!');

    expect(getSaveButton()).toBeEnabled();
  });

  it('sends only the description when only the description changed', async () => {
    const { api, onClose } = renderFlyout({ editing: secret });

    await userEvent.type(screen.getByTestId('secretDescriptionInput'), '!');
    await userEvent.click(getSaveButton());

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(api.updateSecret).toHaveBeenCalledWith({
      name: 'api_key',
      description: 'Used by X!',
      value: undefined,
    });
  });

  it('refuses a pasted or dropped value with line breaks instead of silently dropping them, until the value changes', async () => {
    const { api } = renderFlyout({ editing: secret });
    await userEvent.type(screen.getByTestId('secretDescriptionInput'), '!');

    await userEvent.click(screen.getByTestId('secretValueInput'));
    await userEvent.paste('-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----');
    expect(screen.getByTestId('secretValueInput')).toHaveValue('');
    expect(await screen.findByText('Line breaks are not supported.')).toBeInTheDocument();

    // The empty value would keep the current one, so saving now would not rotate the credential.
    await userEvent.click(getSaveButton());
    expect(screen.getByText('Line breaks are not supported.')).toBeInTheDocument();
    expect(api.updateSecret).not.toHaveBeenCalled();

    await userEvent.type(screen.getByTestId('secretValueInput'), VALUE);
    expect(screen.queryByText('Line breaks are not supported.')).not.toBeInTheDocument();

    // user-event cannot drop text, and jsdom inserts none, so the refusal is the prevented drop.
    const dropped = fireEvent.drop(screen.getByTestId('secretValueInput'), {
      dataTransfer: { getData: () => 'line one\nline two' },
    });
    expect(dropped).toBe(false);
    expect(await screen.findByText('Line breaks are not supported.')).toBeInTheDocument();
  });
});
