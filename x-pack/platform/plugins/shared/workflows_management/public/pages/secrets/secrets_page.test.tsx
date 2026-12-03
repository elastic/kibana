/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { SecretMetadata } from '@kbn/secrets';
import { Route, Routes } from '@kbn/shared-ux-router';
import { WORKFLOWS_MANAGEMENT_FEATURE_ID } from '@kbn/workflows';
import { WorkflowsManagementUiActions } from '@kbn/workflows/common/privileges';
import { SecretsPage } from './secrets_page';
import { INTERNAL_API_VERSION, SECRETS_PATH } from '../../../common/lib/api_constants';
import { APP_PATHS } from '../../app_paths';
import { createStartServicesMock } from '../../mocks';
import { TestProvider } from '../../shared/mocks/test_providers';

jest.mock('../../hooks/use_workflow_breadcrumbs/use_workflow_breadcrumbs', () => ({
  useWorkflowsBreadcrumbs: jest.fn(),
}));

const VALUE = 'correct-horse-battery-staple';

const secret: SecretMetadata = {
  name: 'api_key',
  description: 'Used by X',
  createdBy: null,
  createdAt: '2026-11-30T10:00:00.000Z',
  updatedBy: null,
  updatedAt: '2026-11-30T10:00:00.000Z',
};

const renderPage = ({ canManageSecrets }: { canManageSecrets: boolean }) => {
  const baseServices = createStartServicesMock();
  const services = {
    ...baseServices,
    application: {
      ...baseServices.application,
      capabilities: {
        ...baseServices.application.capabilities,
        [WORKFLOWS_MANAGEMENT_FEATURE_ID]: {
          [WorkflowsManagementUiActions.manageSecrets]: canManageSecrets,
        },
      },
    },
  };
  services.http.get.mockResolvedValue({ secrets: [secret], authors: [] });
  services.http.post.mockResolvedValue(secret);
  services.http.delete.mockResolvedValue(undefined);
  render(
    <Routes>
      <Route path={APP_PATHS.secrets} component={SecretsPage} />
      <Route path="/" render={() => <div data-test-subj="workflowsListPage" />} />
    </Routes>,
    {
      wrapper: ({ children }) => (
        <TestProvider services={services} initialEntries={[APP_PATHS.secrets]}>
          {children}
        </TestProvider>
      ),
    }
  );
  return { http: services.http };
};

describe('SecretsPage', () => {
  it('sends a user who cannot manage secrets back to the workflows list', async () => {
    const { http } = renderPage({ canManageSecrets: false });

    expect(await screen.findByTestId('workflowsListPage')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowSecretsPage')).not.toBeInTheDocument();
    expect(http.get).not.toHaveBeenCalled();
  });

  it('lists the secrets from the secrets route, with the version of the API', async () => {
    const { http } = renderPage({ canManageSecrets: true });

    expect(await screen.findByRole('row', { name: /api_key/ })).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith(SECRETS_PATH, { version: INTERNAL_API_VERSION });
  });

  it('creates a secret through the secrets route', async () => {
    const { http } = renderPage({ canManageSecrets: true });
    await userEvent.click(await screen.findByTestId('secretCreateButton'));

    await userEvent.type(screen.getByTestId('secretNameInput'), 'slack_token');
    await userEvent.type(screen.getByTestId('secretValueInput'), VALUE);
    await userEvent.click(screen.getByTestId('secretSaveButton'));

    await waitFor(() => expect(http.post).toHaveBeenCalledTimes(1));
    expect(http.post).toHaveBeenCalledWith(SECRETS_PATH, {
      version: INTERNAL_API_VERSION,
      body: JSON.stringify({ name: 'slack_token', value: VALUE }),
    });
  });

  it('deletes a secret through the route of that secret', async () => {
    const { http } = renderPage({ canManageSecrets: true });
    const row = await screen.findByRole('row', { name: /api_key/ });

    await userEvent.click(within(row).getByTestId('secretDeleteAction'));
    await userEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    await waitFor(() => expect(http.delete).toHaveBeenCalledTimes(1));
    expect(http.delete).toHaveBeenCalledWith(`${SECRETS_PATH}/api_key`, {
      version: INTERNAL_API_VERSION,
    });
  });
});
