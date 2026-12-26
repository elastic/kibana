/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import './helpers/mocks';

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { Router } from '@kbn/shared-ux-router';

import { APP_REQUIRED_CLUSTER_PRIVILEGES } from '../../common';
import { App } from '../../public/application/app';
import { breadcrumbService } from '../../public/application/services/navigation';
import type { Authorization } from '../../public/shared_imports';
import { AuthorizationContext } from '../../public/shared_imports';
import { setupEnvironment, WithAppDependencies } from './helpers/setup_environment';

const authorized: Authorization = {
  isLoading: false,
  apiError: null,
  privileges: { hasAllPrivileges: true, missingPrivileges: {} },
};

describe('<App />', () => {
  let setBreadcrumbs: jest.SpyInstance;

  const setup = (authorization: Authorization) => {
    const { httpSetup } = setupEnvironment();
    const history = createMemoryHistory({ initialEntries: ['/snapshots'] });

    const AppWithAuthorization = () => (
      <AuthorizationContext.Provider value={authorization}>
        <App />
      </AuthorizationContext.Provider>
    );
    const AppWithDeps = WithAppDependencies(AppWithAuthorization, httpSetup, {
      services: { history },
    });

    render(
      <Router history={history}>
        <AppWithDeps />
      </Router>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    setBreadcrumbs = jest.spyOn(breadcrumbService, 'setBreadcrumbs');
  });

  afterEach(() => {
    setBreadcrumbs.mockRestore();
  });

  describe('breadcrumbs', () => {
    test('are set to the app root while the privileges are being checked', async () => {
      setup({ ...authorized, isLoading: true });

      expect(await screen.findByTestId('sectionLoading')).toBeInTheDocument();
      expect(setBreadcrumbs).toHaveBeenCalledTimes(1);
      expect(setBreadcrumbs).toHaveBeenCalledWith('home');
    });

    test('are set to the app root when the user is missing privileges', async () => {
      setup({
        ...authorized,
        privileges: {
          hasAllPrivileges: false,
          missingPrivileges: { cluster: [...APP_REQUIRED_CLUSTER_PRIVILEGES] },
        },
      });

      expect(await screen.findByTestId('notAuthorizedSection')).toBeInTheDocument();
      expect(setBreadcrumbs).toHaveBeenCalledTimes(1);
      expect(setBreadcrumbs).toHaveBeenCalledWith('home');
    });

    test('are set to the app root when the privileges check fails', async () => {
      setup({
        ...authorized,
        apiError: { statusCode: 500, error: 'Internal Server Error', message: 'Boom' },
      });

      expect(
        await screen.findByText('Error fetching user privileges from the server.')
      ).toBeInTheDocument();
      expect(setBreadcrumbs).toHaveBeenCalledTimes(1);
      expect(setBreadcrumbs).toHaveBeenCalledWith('home');
    });

    test('are left to the section when the user has the required privileges', async () => {
      setup(authorized);

      expect(await screen.findByTestId('snapshotRestoreApp')).toBeInTheDocument();
      await waitFor(() => expect(setBreadcrumbs).toHaveBeenCalledWith('snapshots'));
      expect(setBreadcrumbs).not.toHaveBeenCalledWith('home');
    });
  });
});
