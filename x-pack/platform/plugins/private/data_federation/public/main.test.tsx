/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryHistory } from 'history';

import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { Router } from '@kbn/shared-ux-router';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { mainTranslations } from './main_i18n';
import { Main } from './main';
import type { DataSetWithName, DataSource } from '../common';
import { docLinksMock } from './doc_links_mock';
import { getCloneDatasetPath, getEditDatasetPath } from './app_paths';

jest.mock('./datasets_tab_content', () => ({
  DatasetsTabContent: () => <div data-test-subj="datasetsTabContent" />,
}));

jest.mock('./data_sources_tab_content', () => ({
  DataSourcesTabContent: () => <div data-test-subj="dataSourcesTabContent" />,
}));

jest.mock('./create_dataset_wizard', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  return {
    CreateDatasetWizardPage: ({
      initialDataSet,
      cloneFromDataSet,
    }: {
      initialDataSet?: { name: string };
      cloneFromDataSet?: { name: string };
    }) => {
      const mode = initialDataSet
        ? `edit:${initialDataSet.name}`
        : cloneFromDataSet
          ? `clone:${cloneFromDataSet.name}`
          : 'create';
      // Captured on mount, like the real wizard's form state, to detect reused instances.
      const [mountedMode] = useState(mode);
      return (
        <div data-test-subj="createDatasetWizard" data-mounted-mode={mountedMode}>
          {mode}
        </div>
      );
    },
  };
});

const createToastsMock = () => ({
  addSuccess: jest.fn(),
  addDanger: jest.fn(),
});

const createServicesMock = ({
  dataSources,
  dataSets,
}: {
  dataSources: DataSource[];
  dataSets: DataSetWithName[];
}) => ({
  dataSourcesClient: {
    get: jest.fn().mockResolvedValue(dataSources),
  },
  datasetsClient: {
    get: jest.fn().mockResolvedValue(dataSets),
  },
  toasts: createToastsMock(),
  docLinks: docLinksMock,
  usageDashboardClient: {
    ensureExists: jest.fn().mockResolvedValue('data-fed-query-usage'),
    hasQueryLogData: jest.fn().mockResolvedValue(true),
  },
  queryLogAccess: true,
});

describe('Main', () => {
  it('stays on the datasets tab when both lists are empty', async () => {
    const services = createServicesMock({ dataSources: [], dataSets: [] });

    const { getByRole, getByTestId, queryByTestId } = render(
      <EuiProvider>
        <MockAppHeaderProvider>
          <KibanaContextProvider services={services}>
            <MemoryRouter initialEntries={['/datasets']}>
              <Main />
            </MemoryRouter>
          </KibanaContextProvider>
        </MockAppHeaderProvider>
      </EuiProvider>
    );

    expect(services.dataSourcesClient.get).toHaveBeenCalled();
    expect(services.datasetsClient.get).toHaveBeenCalled();

    await act(async () => {
      await Promise.all([
        services.dataSourcesClient.get.mock.results[0].value,
        services.datasetsClient.get.mock.results[0].value,
      ]);
    });

    expect(getByTestId('datasetsTabContent')).toBeInTheDocument();
    expect(queryByTestId('dataSourcesTabContent')).toBeNull();
    expect(getByRole('tab', { name: mainTranslations.tabs.sets })).toHaveAttribute(
      'aria-selected',
      'true'
    );
  });

  it('switches tabs when user clicks a tab', async () => {
    const services = createServicesMock({
      dataSources: [{ name: 'my-source', type: 's3', description: '', settings: {} }],
      dataSets: [],
    });

    const { getByRole, getByTestId, queryByTestId } = render(
      <EuiProvider>
        <MockAppHeaderProvider>
          <KibanaContextProvider services={services}>
            <MemoryRouter initialEntries={['/datasets']}>
              <Main />
            </MemoryRouter>
          </KibanaContextProvider>
        </MockAppHeaderProvider>
      </EuiProvider>
    );

    expect(getByTestId('datasetsTabContent')).toBeInTheDocument();
    expect(queryByTestId('dataSourcesTabContent')).toBeNull();

    fireEvent.click(getByRole('tab', { name: mainTranslations.tabs.sources }));

    await waitFor(() => {
      expect(getByTestId('dataSourcesTabContent')).toBeInTheDocument();
    });

    expect(getByRole('tab', { name: mainTranslations.tabs.sources })).toHaveAttribute(
      'aria-selected',
      'true'
    );
  });

  it('keeps the create wizard visible when both lists are empty', async () => {
    const services = createServicesMock({ dataSources: [], dataSets: [] });

    const { getByTestId, queryByTestId } = render(
      <EuiProvider>
        <MockAppHeaderProvider>
          <KibanaContextProvider services={services}>
            <MemoryRouter initialEntries={['/datasets/create']}>
              <Main />
            </MemoryRouter>
          </KibanaContextProvider>
        </MockAppHeaderProvider>
      </EuiProvider>
    );

    expect(getByTestId('createDatasetWizard')).toHaveTextContent('create');

    await waitFor(() => {
      expect(services.dataSourcesClient.get).toHaveBeenCalled();
      expect(services.datasetsClient.get).toHaveBeenCalled();
    });

    expect(queryByTestId('dataSourcesTabContent')).toBeNull();
    expect(queryByTestId('appHeaderTabs')).toBeNull();
    expect(queryByTestId('appHeaderTitle')).toBeNull();
    expect(getByTestId('createDatasetWizard')).toHaveTextContent('create');
  });

  it('opens the wizard with the matching dataset on the edit route', async () => {
    const services = createServicesMock({
      dataSources: [{ name: 'source-1', type: 's3', description: '', settings: {} }],
      dataSets: [
        {
          name: 'logs-dataset',
          data_source: 'source-1',
          resource: 'bucket/*',
          description: '',
        },
      ],
    });

    const { findByTestId, queryByTestId } = render(
      <EuiProvider>
        <MockAppHeaderProvider>
          <KibanaContextProvider services={services}>
            <MemoryRouter initialEntries={['/datasets/edit/logs-dataset']}>
              <Main />
            </MemoryRouter>
          </KibanaContextProvider>
        </MockAppHeaderProvider>
      </EuiProvider>
    );

    expect(await findByTestId('createDatasetWizard')).toHaveTextContent('edit:logs-dataset');
    expect(queryByTestId('appHeaderTabs')).toBeNull();
    expect(queryByTestId('appHeaderTitle')).toBeNull();
  });

  it('redirects to the datasets tab when the edit route dataset is missing', async () => {
    const services = createServicesMock({
      dataSources: [{ name: 'source-1', type: 's3', description: '', settings: {} }],
      dataSets: [
        {
          name: 'other-dataset',
          data_source: 'source-1',
          resource: 'bucket/*',
          description: '',
        },
      ],
    });

    const { findByTestId, queryByTestId } = render(
      <EuiProvider>
        <MockAppHeaderProvider>
          <KibanaContextProvider services={services}>
            <MemoryRouter initialEntries={['/datasets/edit/logs-dataset']}>
              <Main />
            </MemoryRouter>
          </KibanaContextProvider>
        </MockAppHeaderProvider>
      </EuiProvider>
    );

    expect(await findByTestId('datasetsTabContent')).toBeInTheDocument();
    expect(queryByTestId('createDatasetWizard')).toBeNull();
  });

  it('opens the wizard with the matching dataset on the clone route', async () => {
    const services = createServicesMock({
      dataSources: [{ name: 'source-1', type: 's3', description: '', settings: {} }],
      dataSets: [
        {
          name: 'logs-dataset',
          data_source: 'source-1',
          resource: 'bucket/*',
          description: '',
        },
      ],
    });

    const { findByTestId, queryByTestId } = render(
      <EuiProvider>
        <MockAppHeaderProvider>
          <KibanaContextProvider services={services}>
            <MemoryRouter initialEntries={['/datasets/clone/logs-dataset']}>
              <Main />
            </MemoryRouter>
          </KibanaContextProvider>
        </MockAppHeaderProvider>
      </EuiProvider>
    );

    expect(await findByTestId('createDatasetWizard')).toHaveTextContent('clone:logs-dataset');
    expect(queryByTestId('appHeaderTabs')).toBeNull();
    expect(queryByTestId('appHeaderTitle')).toBeNull();
  });

  it.each([
    ['edit', getEditDatasetPath],
    ['clone', getCloneDatasetPath],
  ])('opens the %s wizard for a dataset name containing a percent sign', async (mode, getPath) => {
    const datasetName = 'logs%';
    const services = createServicesMock({
      dataSources: [{ name: 'source-1', type: 's3', description: '', settings: {} }],
      dataSets: [
        { name: datasetName, data_source: 'source-1', resource: 'bucket/*', description: '' },
      ],
    });

    const { findByTestId } = render(
      <EuiProvider>
        <MockAppHeaderProvider>
          <KibanaContextProvider services={services}>
            <MemoryRouter initialEntries={[getPath(datasetName)]}>
              <Main />
            </MemoryRouter>
          </KibanaContextProvider>
        </MockAppHeaderProvider>
      </EuiProvider>
    );

    expect(await findByTestId('createDatasetWizard')).toHaveTextContent(`${mode}:${datasetName}`);
  });

  it('remounts the wizard when navigating from edit to clone of the same dataset', async () => {
    const services = createServicesMock({
      dataSources: [{ name: 'source-1', type: 's3', description: '', settings: {} }],
      dataSets: [
        { name: 'logs-dataset', data_source: 'source-1', resource: 'bucket/*', description: '' },
      ],
    });
    const history = createMemoryHistory({ initialEntries: [getEditDatasetPath('logs-dataset')] });

    const { findByTestId, getByTestId } = render(
      <EuiProvider>
        <MockAppHeaderProvider>
          <KibanaContextProvider services={services}>
            <Router history={history}>
              <Main />
            </Router>
          </KibanaContextProvider>
        </MockAppHeaderProvider>
      </EuiProvider>
    );

    expect(await findByTestId('createDatasetWizard')).toHaveAttribute(
      'data-mounted-mode',
      'edit:logs-dataset'
    );

    act(() => {
      history.push(getCloneDatasetPath('logs-dataset'));
    });

    expect(getByTestId('createDatasetWizard')).toHaveTextContent('clone:logs-dataset');
    expect(getByTestId('createDatasetWizard')).toHaveAttribute(
      'data-mounted-mode',
      'clone:logs-dataset'
    );
  });

  it('redirects to the datasets tab when the clone route dataset is missing', async () => {
    const services = createServicesMock({
      dataSources: [{ name: 'source-1', type: 's3', description: '', settings: {} }],
      dataSets: [],
    });

    const { findByTestId, queryByTestId } = render(
      <EuiProvider>
        <MockAppHeaderProvider>
          <KibanaContextProvider services={services}>
            <MemoryRouter initialEntries={['/datasets/clone/logs-dataset']}>
              <Main />
            </MemoryRouter>
          </KibanaContextProvider>
        </MockAppHeaderProvider>
      </EuiProvider>
    );

    expect(await findByTestId('datasetsTabContent')).toBeInTheDocument();
    expect(queryByTestId('createDatasetWizard')).toBeNull();
  });

  describe('usage stats button', () => {
    const renderMain = (services: ReturnType<typeof createServicesMock>) =>
      render(
        <EuiProvider>
          <MockAppHeaderProvider>
            <KibanaContextProvider services={services}>
              <MemoryRouter initialEntries={['/datasets']}>
                <Main />
              </MemoryRouter>
            </KibanaContextProvider>
          </MockAppHeaderProvider>
        </EuiProvider>
      );

    it('is hidden when the dashboard locator is unavailable', async () => {
      const services = createServicesMock({ dataSources: [], dataSets: [] });
      const { queryByTestId } = renderMain(services);

      await waitFor(() => expect(services.datasetsClient.get).toHaveBeenCalled());
      expect(queryByTestId('dataFederationUsageStatsButton')).toBeNull();
    });

    it('is hidden when the user cannot read the query log', async () => {
      const services = {
        ...createServicesMock({ dataSources: [], dataSets: [] }),
        dashboardLocator: { navigate: jest.fn() },
        queryLogAccess: false,
      };
      const { queryByTestId } = renderMain(services);

      await waitFor(() => expect(services.datasetsClient.get).toHaveBeenCalled());
      expect(queryByTestId('dataFederationUsageStatsButton')).toBeNull();
    });

    it.each([
      ['has no data', () => jest.fn().mockResolvedValue(false)],
      ['cannot be checked', () => jest.fn().mockRejectedValue(new Error('Forbidden'))],
    ])('is hidden when the query log %s', async (_, createMock) => {
      const services = {
        ...createServicesMock({ dataSources: [], dataSets: [] }),
        dashboardLocator: { navigate: jest.fn() },
      };
      services.usageDashboardClient.hasQueryLogData = createMock();
      const { queryByTestId } = renderMain(services);

      await waitFor(() => expect(services.usageDashboardClient.hasQueryLogData).toHaveBeenCalled());
      expect(queryByTestId('dataFederationUsageStatsButton')).toBeNull();
    });

    it('does not check the query log when the user cannot read it', async () => {
      const services = {
        ...createServicesMock({ dataSources: [], dataSets: [] }),
        dashboardLocator: { navigate: jest.fn() },
        queryLogAccess: false,
      };
      const { queryByTestId } = renderMain(services);

      await waitFor(() => expect(services.datasetsClient.get).toHaveBeenCalled());
      expect(services.usageDashboardClient.hasQueryLogData).not.toHaveBeenCalled();
      expect(queryByTestId('dataFederationUsageStatsButton')).toBeNull();
    });

    it('ensures the dashboard exists and navigates to it', async () => {
      const navigate = jest.fn().mockResolvedValue(undefined);
      const services = {
        ...createServicesMock({ dataSources: [], dataSets: [] }),
        dashboardLocator: { navigate },
      };
      const { findByTestId } = renderMain(services);

      fireEvent.click(await findByTestId('dataFederationUsageStatsButton'));

      await waitFor(() =>
        expect(navigate).toHaveBeenCalledWith({ dashboardId: 'data-fed-query-usage' })
      );
      expect(services.usageDashboardClient.ensureExists).toHaveBeenCalled();
    });

    it('shows an error toast when the dashboard cannot be created', async () => {
      const navigate = jest.fn();
      const services = {
        ...createServicesMock({ dataSources: [], dataSets: [] }),
        dashboardLocator: { navigate },
      };
      services.usageDashboardClient.ensureExists.mockRejectedValue(new Error('Forbidden'));
      const { findByTestId } = renderMain(services);

      fireEvent.click(await findByTestId('dataFederationUsageStatsButton'));

      await waitFor(() =>
        expect(services.toasts.addDanger).toHaveBeenCalledWith(
          expect.objectContaining({ title: mainTranslations.usageStatsErrorTitle })
        )
      );
      expect(navigate).not.toHaveBeenCalled();
    });
  });
});
