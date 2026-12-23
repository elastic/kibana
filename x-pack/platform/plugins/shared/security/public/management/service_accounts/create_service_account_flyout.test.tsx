/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import React from 'react';

import { renderWithI18n } from '@kbn/test-jest-helpers';

import { CreateServiceAccountFlyout } from './create_service_account_flyout';

const account = { id: 'account-id', name: 'workflow-runner', roles: ['workflow_reader'] };
const httpError = (status?: number) =>
  Object.assign(new Error('Request failed'), {
    name: 'HttpFetchError',
    request: {},
    response: status ? { status } : undefined,
    body: { message: 'Backend unavailable' },
  });

const renderFlyout = async (error: Error) => {
  const create = jest.fn().mockRejectedValueOnce(error).mockResolvedValue(account);
  const onError = jest.fn();
  const onCreated = jest.fn();
  const onClose = jest.fn();
  renderWithI18n(
    <EuiProvider>
      <CreateServiceAccountFlyout
        isServerless={false}
        serviceAccountsAPIClient={{ create }}
        rolesAPIClient={{
          getRoles: jest.fn().mockResolvedValue([
            {
              name: 'workflow_reader',
              elasticsearch: { cluster: [], indices: [], run_as: [] },
              kibana: [],
              metadata: {},
            },
          ]),
        }}
        onClose={onClose}
        onCreated={onCreated}
        onError={onError}
      />
    </EuiProvider>
  );
  const roles = screen.getByRole('combobox', { name: 'Set privileges' });
  await waitFor(() => expect(roles).toBeEnabled());
  fireEvent.change(screen.getByTestId('serviceAccountNameInput'), {
    target: { value: account.name },
  });
  fireEvent.change(screen.getByTestId('createServiceAccountDescription'), {
    target: { value: 'Reads investigation events.' },
  });
  fireEvent.click(roles);
  fireEvent.click(await screen.findByTestId('roleOption-workflow_reader'));
  fireEvent.keyDown(roles, { key: 'Escape' });
  await act(async () => {
    fireEvent.click(screen.getByTestId('createServiceAccountSubmit'));
  });
  return { create, onError, onCreated, onClose };
};

describe('CreateServiceAccountFlyout errors', () => {
  jest.setTimeout(30_000);

  it.each([
    ['forbidden request', httpError(403)],
    ['not found', httpError(404)],
    ['too many requests', httpError(429)],
    ['server error', httpError(500)],
    ['unavailable backend', httpError(503)],
    ['HTTP fetch error without a response', httpError()],
    ['network error', new Error('fetch failed')],
  ])('reports %s through onError and keeps the form ready for retry', async (_, error) => {
    const { create, onError, onCreated, onClose } = await renderFlyout(error);

    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith(error, 'Unable to create "workflow-runner"')
    );
    expect(onError).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Please address the highlighted errors.')).not.toBeInTheDocument();
    expect(screen.getByTestId('serviceAccountNameInput')).toHaveValue(account.name);
    expect(screen.getByTestId('createServiceAccountDescription')).toHaveValue(
      'Reads investigation events.'
    );
    expect(screen.getByTestId('serviceAccountRolesSelector')).toHaveTextContent('workflow_reader');
    expect(screen.getByTestId('createServiceAccountSubmit')).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('createServiceAccountSubmit'));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(account));
    expect(create).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenLastCalledWith({
      name: account.name,
      roles: account.roles,
      description: 'Reads investigation events.',
    });
  });

  it.each([400, 409])('keeps an HTTP %s error in the form', async (status) => {
    const { onError, onCreated, onClose } = await renderFlyout(httpError(status));

    expect(await screen.findByText('Backend unavailable')).toBeVisible();
    expect(screen.getByText('Please address the highlighted errors.')).toBeVisible();
    expect(screen.getByTestId('createServiceAccountSubmit')).toBeEnabled();
    expect(onError).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('CreateServiceAccountFlyout avatar', () => {
  jest.setTimeout(30_000);

  const renderForm = async () => {
    const create = jest.fn().mockResolvedValue(account);
    renderWithI18n(
      <EuiProvider>
        <CreateServiceAccountFlyout
          isServerless={false}
          serviceAccountsAPIClient={{ create }}
          rolesAPIClient={{
            getRoles: jest.fn().mockResolvedValue([
              {
                name: 'workflow_reader',
                elasticsearch: { cluster: [], indices: [], run_as: [] },
                kibana: [],
                metadata: {},
              },
            ]),
          }}
          onClose={jest.fn()}
          onCreated={jest.fn()}
          onError={jest.fn()}
        />
      </EuiProvider>
    );
    const roles = screen.getByRole('combobox', { name: 'Set privileges' });
    await waitFor(() => expect(roles).toBeEnabled());
    fireEvent.change(screen.getByTestId('serviceAccountNameInput'), {
      target: { value: 'night-operator' },
    });
    fireEvent.click(roles);
    fireEvent.click(await screen.findByTestId('roleOption-workflow_reader'));
    fireEvent.keyDown(roles, { key: 'Escape' });
    // Lets the roles popover finish closing before a test acts on the form.
    await act(async () => {});
    return { create };
  };

  const type = (testSubj: string, value: string) =>
    fireEvent.change(screen.getByTestId(testSubj), { target: { value } });

  // `EuiColorPicker` appends the test subject to its own, so `getByTestId` cannot match it.
  const colorInput = () =>
    document.querySelector<HTMLInputElement>('input[data-test-subj~="serviceAccountColorInput"]')!;

  const typeColor = async (value: string) => {
    await act(async () => {
      fireEvent.change(colorInput(), { target: { value } });
    });
  };

  const submit = async () => {
    await act(async () => {
      fireEvent.click(screen.getByTestId('createServiceAccountSubmit'));
    });
  };

  const preview = () => screen.getByTestId('serviceAccountAvatarPreview');

  it('sends the typed initials, trimmed, and color', async () => {
    const { create } = await renderForm();

    type('serviceAccountInitialsInput', ' AZ ');
    await typeColor('#1a2b3c');
    await submit();

    expect(create).toHaveBeenCalledWith({
      name: 'night-operator',
      roles: ['workflow_reader'],
      initials: 'AZ',
      color: '#1a2b3c',
    });
  });

  it.each(['🙂', '🙂🙃', '👍🏽'])('accepts %s as initials', async (initials) => {
    const { create } = await renderForm();

    type('serviceAccountInitialsInput', initials);
    await submit();

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ initials }));
  });

  it('accepts a three digit color', async () => {
    const { create } = await renderForm();

    await typeColor('#ABC');
    await submit();

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ color: '#ABC' }));
  });

  it.each([
    ['nothing', undefined, undefined],
    ['blank initials', '   ', undefined],
    ['a cleared color', undefined, ''],
  ])('sends neither initials nor a color for %s', async (_, initials, color) => {
    const { create } = await renderForm();

    if (initials !== undefined) type('serviceAccountInitialsInput', initials);
    if (color !== undefined) {
      await typeColor('#1a2b3c');
      await typeColor(color);
    }
    await submit();

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ name: 'night-operator', roles: ['workflow_reader'] });
  });

  it('refuses initials of more than two characters, and shows why after the field is left', async () => {
    const { create } = await renderForm();

    type('serviceAccountInitialsInput', 'ABC');
    expect(screen.queryByText('Enter no more than 2 characters.')).not.toBeInTheDocument();
    fireEvent.blur(screen.getByTestId('serviceAccountInitialsInput'));

    expect(await screen.findByText('Enter no more than 2 characters.')).toBeVisible();
    expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
    await submit();
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a color that is not a hex color, and shows why after the field is left', async () => {
    const { create } = await renderForm();

    await typeColor('#12');
    expect(screen.queryByText('Enter a valid HEX color code.')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.blur(colorInput());
    });

    expect(await screen.findByText('Enter a valid HEX color code.')).toBeVisible();
    expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
    await submit();
    expect(create).not.toHaveBeenCalled();
  });

  it('lets the account be created again once the entry is corrected', async () => {
    const { create } = await renderForm();

    type('serviceAccountInitialsInput', 'ABC');
    await typeColor('red');
    expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
    type('serviceAccountInitialsInput', 'AB');
    expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
    await typeColor('#ff0000');
    await submit();

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ initials: 'AB', color: '#ff0000' })
    );
  });

  it('previews the typed initials and, until they are typed, the ones derived from the name', async () => {
    await renderForm();

    expect(preview()).toHaveTextContent('n');
    type('serviceAccountInitialsInput', 'AZ');
    expect(preview()).toHaveTextContent('AZ');
  });

  it('previews the default for initials that cannot be saved', async () => {
    await renderForm();

    type('serviceAccountInitialsInput', 'ABC');

    expect(preview()).not.toHaveTextContent('ABC');
    expect(preview()).toHaveTextContent('n');
  });

  it('previews the typed color', async () => {
    await renderForm();
    const background = () =>
      window.getComputedStyle(preview().querySelector('[role="img"]')!).backgroundColor;
    const derived = background();

    await typeColor('#1a2b3c');
    expect(background()).toBe('rgb(26, 43, 60)');

    await typeColor('#12');
    expect(background()).toBe(derived);
  });
});
