/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DefaultObservableTypesModal } from './default_observable_types_modal';
import { TestProviders, noCasesSettingsPermission } from '../../common/mock';
import { useGetCaseConfiguration } from '../../containers/configure/use_get_case_configuration';
import { initialConfiguration } from '../../containers/configure/utils';

jest.mock('../../containers/configure/use_get_case_configuration');

const useGetCaseConfigurationMock = useGetCaseConfiguration as jest.Mock;

describe('DefaultObservableTypesModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useGetCaseConfigurationMock.mockReturnValue({ data: initialConfiguration });
  });

  it('renders', () => {
    render(<DefaultObservableTypesModal />, { wrapper: TestProviders });

    expect(screen.queryByTestId('default-observable-types-modal-body')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('default-observable-types-modal-header-title')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('default-observable-types-modal-button')).toBeInTheDocument();
  });

  it('it opens the modal', async () => {
    render(<DefaultObservableTypesModal />, { wrapper: TestProviders });
    expect(screen.queryByTestId('default-observable-types-modal-body')).not.toBeInTheDocument();

    const button = screen.getByTestId('default-observable-types-modal-button');
    button.click();
    expect(await screen.findByTestId('default-observable-types-modal-body')).toBeInTheDocument();
    expect(
      await screen.findByTestId('default-observable-types-modal-header-title')
    ).toBeInTheDocument();
  });

  it('lists the fields that auto-extraction reads for the built-in types', async () => {
    render(<DefaultObservableTypesModal />, { wrapper: TestProviders });

    await userEvent.click(screen.getByTestId('default-observable-types-modal-button'));
    const body = within(await screen.findByTestId('default-observable-types-modal-body'));

    expect(body.getByTestId('default-observable-type-observable-type-agent-id')).toHaveTextContent(
      'agent.id'
    );
    expect(body.getByTestId('default-observable-type-observable-type-url')).toHaveTextContent(
      'Not auto-extracted'
    );
  });

  it('lists the enabled fields of a custom type and hides the disabled fields', async () => {
    useGetCaseConfigurationMock.mockReturnValue({
      data: {
        ...initialConfiguration,
        observableTypes: [{ key: 'employee-id', label: 'Employee ID' }],
        observableTypeSettings: [
          {
            key: 'employee-id',
            paths: [
              { path: 'user.employee_id', enabled: true },
              { path: 'user.badge', enabled: false },
            ],
          },
          {
            key: 'observable-type-agent-id',
            paths: [{ path: 'agent.id', enabled: false }],
          },
        ],
      },
    });

    render(<DefaultObservableTypesModal />, { wrapper: TestProviders });

    await userEvent.click(screen.getByTestId('default-observable-types-modal-button'));
    const body = within(await screen.findByTestId('default-observable-types-modal-body'));

    const customType = body.getByTestId('default-observable-type-employee-id');
    expect(customType).toHaveTextContent('Employee ID');
    expect(customType).toHaveTextContent('user.employee_id');
    expect(customType).not.toHaveTextContent('user.badge');

    const agentId = body.getByTestId('default-observable-type-observable-type-agent-id');
    expect(agentId).toHaveTextContent('Not auto-extracted');
    expect(agentId).not.toHaveTextContent('agent.id');
  });

  it('links to the case settings for a user with the settings permission', async () => {
    render(<DefaultObservableTypesModal />, { wrapper: TestProviders });

    await userEvent.click(screen.getByTestId('default-observable-types-modal-button'));

    expect(
      await screen.findByTestId('default-observable-types-modal-manage-link')
    ).toHaveTextContent('Manage in Case settings');
  });

  it('does not link to the case settings for a user without the settings permission', async () => {
    render(<DefaultObservableTypesModal />, {
      wrapper: ({ children }) => (
        <TestProviders permissions={noCasesSettingsPermission()}>{children}</TestProviders>
      ),
    });

    await userEvent.click(screen.getByTestId('default-observable-types-modal-button'));
    await screen.findByTestId('default-observable-types-modal-body');

    expect(
      screen.queryByTestId('default-observable-types-modal-manage-link')
    ).not.toBeInTheDocument();
  });
});
