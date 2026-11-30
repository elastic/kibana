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

import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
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

jest.mock('./create_dataset_wizard', () => ({
  CreateDatasetWizardPage: ({
    initialDataSet,
    cloneFromDataSet,
  }: {
    initialDataSet?: { name: string };
    cloneFromDataSet?: { name: string };
  }) => (
    <div data-test-subj="createDatasetWizard">
      {initialDataSet
        ? `edit:${initialDataSet.name}`
        : cloneFromDataSet
        ? `clone:${cloneFromDataSet.name}`
        : 'create'}
    </div>
  ),
}));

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
});
