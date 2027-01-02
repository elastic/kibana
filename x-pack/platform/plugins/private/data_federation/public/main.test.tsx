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
import {
  getCloneDatasetPath,
  getDatasetsPathForDataSource,
  getEditDatasetPath,
} from './app_paths';

jest.mock('./datasets_tab_content', () => ({
  DatasetsTabContent: ({ initialDataSource }: { initialDataSource?: string }) => (
    <div data-test-subj="datasetsTabContent" data-initial-data-source={initialDataSource} />
  ),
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

  it('does not filter the datasets tab by default', async () => {
    const services = createServicesMock({ dataSources: [], dataSets: [] });

    const { getByTestId } = render(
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

    expect(getByTestId('datasetsTabContent')).not.toHaveAttribute('data-initial-data-source');
  });

  it('passes the dataSource query param to the datasets tab as the initial filter', async () => {
    const services = createServicesMock({ dataSources: [], dataSets: [] });

    const { getByTestId } = render(
      <EuiProvider>
        <MockAppHeaderProvider>
          <KibanaContextProvider services={services}>
            <MemoryRouter initialEntries={[getDatasetsPathForDataSource('my source&1')]}>
              <Main />
            </MemoryRouter>
          </KibanaContextProvider>
        </MockAppHeaderProvider>
      </EuiProvider>
    );

    expect(getByTestId('datasetsTabContent')).toHaveAttribute(
      'data-initial-data-source',
      'my source&1'
    );
  });

  it('clears the filter when the datasets tab is clicked again', async () => {
    const services = createServicesMock({ dataSources: [], dataSets: [] });

    const { getByRole, getByTestId } = render(
      <EuiProvider>
        <MockAppHeaderProvider>
          <KibanaContextProvider services={services}>
            <MemoryRouter initialEntries={[getDatasetsPathForDataSource('ds1')]}>
              <Main />
            </MemoryRouter>
          </KibanaContextProvider>
        </MockAppHeaderProvider>
      </EuiProvider>
    );

    expect(getByTestId('datasetsTabContent')).toHaveAttribute('data-initial-data-source', 'ds1');

    fireEvent.click(getByRole('tab', { name: mainTranslations.tabs.sets }));

    expect(getByTestId('datasetsTabContent')).not.toHaveAttribute('data-initial-data-source');
  });
});
