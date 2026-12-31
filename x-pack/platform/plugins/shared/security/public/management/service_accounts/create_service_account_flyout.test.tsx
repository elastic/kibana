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
  fireEvent.change(screen.getByTestId('serviceAccountFullNameInput'), {
    target: { value: account.name },
  });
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
      fullName: account.name,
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

describe('CreateServiceAccountFlyout full name', () => {
  jest.setTimeout(30_000);

  const roles = [
    {
      name: 'workflow_reader',
      elasticsearch: { cluster: [], indices: [], run_as: [] },
      kibana: [],
      metadata: {},
    },
  ];

  const renderForm = async ({ isServerless = false } = {}) => {
    const create = jest.fn().mockResolvedValue(account);
    renderWithI18n(
      <EuiProvider>
        <CreateServiceAccountFlyout
          isServerless={isServerless}
          serviceAccountsAPIClient={{ create }}
          rolesAPIClient={{ getRoles: jest.fn().mockResolvedValue(roles) }}
          onClose={jest.fn()}
          onCreated={jest.fn()}
          onError={jest.fn()}
        />
      </EuiProvider>
    );
    const rolesSelector = screen.getByRole('combobox', { name: 'Set privileges' });
    await waitFor(() => expect(rolesSelector).toBeEnabled());
    return { create, rolesSelector };
  };

  const selectRole = async (rolesSelector: HTMLElement) => {
    fireEvent.click(rolesSelector);
    fireEvent.click(await screen.findByTestId('roleOption-workflow_reader'));
    fireEvent.keyDown(rolesSelector, { key: 'Escape' });
  };

  const type = (testSubject: string, value: string) =>
    fireEvent.change(screen.getByTestId(testSubject), { target: { value } });
  const typeFullName = (value: string) => type('serviceAccountFullNameInput', value);
  const typeName = (value: string) => type('serviceAccountNameInput', value);

  describe('on Elasticsearch', () => {
    it('shows the Name field before the ID field', async () => {
      await renderForm();

      const fullName = screen.getByTestId('serviceAccountFullNameInput');
      const name = screen.getByTestId('serviceAccountNameInput');
      expect(fullName.compareDocumentPosition(name)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(screen.getByLabelText('Name')).toBe(fullName);
      expect(screen.getByLabelText('ID')).toBe(name);
      expect(screen.queryByLabelText('Full name')).not.toBeInTheDocument();
    });

    it('fills the name from the full name until the name is edited', async () => {
      await renderForm();

      typeFullName('Night Operator');
      expect(screen.getByTestId('serviceAccountNameInput')).toHaveValue('night-operator');
      typeFullName('Night Operator 2');
      expect(screen.getByTestId('serviceAccountNameInput')).toHaveValue('night-operator-2');

      typeName('my-own-name');
      typeFullName('Night Operator 3');
      expect(screen.getByTestId('serviceAccountNameInput')).toHaveValue('my-own-name');
    });

    it('follows the full name again once the derived name is typed back', async () => {
      await renderForm();
      typeFullName('Night Operator');
      typeName('custom');
      typeFullName('Night Operator 3');
      expect(screen.getByTestId('serviceAccountNameInput')).toHaveValue('custom');

      typeName('night-operator-3');
      typeFullName('Day Operator');

      expect(screen.getByTestId('serviceAccountNameInput')).toHaveValue('day-operator');
    });

    it('leaves the name empty for a full name with no Latin letters or digits', async () => {
      await renderForm();

      typeFullName('日本語');

      expect(screen.getByTestId('serviceAccountNameInput')).toHaveValue('');
      expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
    });

    it.each([
      ['blank', '   '],
      ['over-long', 'a'.repeat(101)],
    ])('blocks submit for a %s full name', async (_, fullName) => {
      const { create, rolesSelector } = await renderForm();
      await selectRole(rolesSelector);
      typeFullName('Night Operator');
      typeName('night-operator');
      expect(screen.getByTestId('createServiceAccountSubmit')).toBeEnabled();

      typeFullName(fullName);

      expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
      fireEvent.submit(screen.getByRole('form', { name: 'Create account' }));
      expect(screen.getByText('Enter a name of up to 100 characters.')).toBeVisible();
      expect(create).not.toHaveBeenCalled();
    });

    it('flags a blank full name once the field is touched, before submitting', async () => {
      await renderForm();
      const fullName = screen.getByTestId('serviceAccountFullNameInput');
      expect(screen.queryByText(/Enter a name of up to/)).not.toBeInTheDocument();

      fireEvent.blur(fullName);

      expect(screen.getByText('Enter a name of up to 100 characters.')).toBeVisible();
    });

    it('creates the account with the trimmed full name and the name', async () => {
      const { create, rolesSelector } = await renderForm();
      await selectRole(rolesSelector);

      typeFullName('  Night Operator ');
      fireEvent.click(screen.getByTestId('createServiceAccountSubmit'));

      await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      expect(create).toHaveBeenCalledWith({
        name: 'night-operator',
        fullName: 'Night Operator',
        roles: ['workflow_reader'],
      });
    });
  });

  describe('on serverless', () => {
    it('shows one Name field, which holds the full name, and no field for a name', async () => {
      await renderForm({ isServerless: true });

      expect(screen.getByLabelText('Name')).toBe(screen.getByTestId('serviceAccountFullNameInput'));
      expect(screen.queryByTestId('serviceAccountNameInput')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('ID')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Full name')).not.toBeInTheDocument();
    });

    it('creates the account with the trimmed full name and no name', async () => {
      const { create, rolesSelector } = await renderForm({ isServerless: true });
      await selectRole(rolesSelector);

      typeFullName('  Night Operator ');
      fireEvent.click(screen.getByTestId('createServiceAccountSubmit'));

      await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      expect(create).toHaveBeenCalledWith({
        fullName: 'Night Operator',
        roles: ['workflow_reader'],
      });
    });

    it.each([
      ['blank', '   '],
      ['over-long', 'a'.repeat(101)],
    ])('blocks submit for a %s name', async (_, fullName) => {
      const { create, rolesSelector } = await renderForm({ isServerless: true });
      await selectRole(rolesSelector);
      typeFullName('Night Operator');
      expect(screen.getByTestId('createServiceAccountSubmit')).toBeEnabled();

      typeFullName(fullName);

      expect(screen.getByTestId('createServiceAccountSubmit')).toBeDisabled();
      fireEvent.submit(screen.getByRole('form', { name: 'Create account' }));
      expect(screen.getByText('Enter a name of up to 100 characters.')).toBeVisible();
      expect(create).not.toHaveBeenCalled();
    });
  });
});
