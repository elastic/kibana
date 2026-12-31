/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryHistory } from 'history';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';
import { chromeServiceMock } from '@kbn/core-chrome-browser-mocks';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import { INDEX_MANAGEMENT_LOCATOR_ID } from '@kbn/index-management-shared-types';
import { Router } from '@kbn/shared-ux-router';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { GUIDED_API_INGEST_PATH, HOME_PATHS } from '../../common/constants';
import { renderWithHomeContext } from '../test_utils';
import { GuidedApiWizard } from './guided_api_wizard';

jest.mock('@kbn/cloud/connection_details', () => ({
  openWiredConnectionDetails: jest.fn(),
}));

const mockOpenConnectionDetails = openWiredConnectionDetails as jest.Mock;

const indexManagementLocator = sharePluginMock.createLocator();
const { navigate: navigateToIndexDetails } = indexManagementLocator;
const share = sharePluginMock.createStartContract();
jest
  .spyOn(share.url.locators, 'get')
  .mockImplementation((id) =>
    id === INDEX_MANAGEMENT_LOCATOR_ID ? indexManagementLocator : undefined
  );

const http = httpServiceMock.createStartContract();
const notifications = notificationServiceMock.createStartContract();

const renderWizard = () => {
  const history = createMemoryHistory({ initialEntries: [HOME_PATHS.guidedApi] });
  renderWithHomeContext(
    <Router history={history}>
      <GuidedApiWizard />
    </Router>,
    { services: { share, chrome: chromeServiceMock.createStartContract(), http, notifications } }
  );
};
describe('GuidedApiWizard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    http.get.mockResolvedValue([{ inference_id: '.elser-2-elastic', service: 'elastic' }]);
  });

  it('notes that an ML node has to start when no endpoint uses the Elastic Inference Service', async () => {
    http.get.mockResolvedValue([
      { inference_id: '.elser-2-elasticsearch', service: 'elasticsearch' },
    ]);
    renderWizard();

    expect(screen.queryByText(/We will spin up a ML node/)).not.toBeInTheDocument();
    expect(await screen.findByText(/We will spin up a ML node/)).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith('/internal/data_visualizer/inference_endpoints', {
      version: '1',
    });
  });

  it('shows the generate example and waits for a run before searching', async () => {
    renderWizard();
    await userEvent.click(
      screen.getByRole('button', { name: 'Install the Elasticsearch client library' })
    );

    expect(screen.getByTestId('elasticsearchHomeGuidedApiInstallCommand')).toHaveTextContent(
      'python -m pip install elasticsearch'
    );
    expect(screen.getByTestId('elasticsearchHomeGuidedApiAddDataApiExample')).toHaveTextContent(
      'PUT my_semantic_vectors'
    );
    expect(screen.getByTestId('elasticsearchHomeGuidedApiSearchPlaceholder')).toHaveTextContent(
      'Finish ingesting data to see your search options'
    );
  });

  it('keeps one language across the install tabs and both examples', async () => {
    renderWizard();
    await userEvent.click(
      screen.getByRole('button', { name: 'Install the Elasticsearch client library' })
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Store embeddings' }));
    await userEvent.click(screen.getByTestId('elasticsearchHomeGuidedApiAddDataCodeViewButton'));
    await userEvent.click(screen.getByTestId('elasticsearchHomeGuidedApiSearchCodeViewButton'));

    await userEvent.click(screen.getByTestId('elasticsearchHomeGuidedApiSearchLanguagePicker'));
    await userEvent.click(
      screen.getByTestId('elasticsearchHomeGuidedApiSearchLanguageOption-javascript')
    );

    expect(screen.getByTestId('elasticsearchHomeGuidedApiAddDataLanguagePicker')).toHaveTextContent(
      'JavaScript'
    );
    expect(screen.getByTestId('elasticsearchHomeGuidedApiLanguageTab-javascript')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByTestId('elasticsearchHomeGuidedApiInstallCommand')).toHaveTextContent(
      'npm install @elastic/elasticsearch'
    );

    await userEvent.click(screen.getByTestId('elasticsearchHomeGuidedApiLanguageTab-ruby'));

    expect(screen.getByTestId('elasticsearchHomeGuidedApiAddDataLanguagePicker')).toHaveTextContent(
      'Ruby'
    );
    expect(screen.getByTestId('elasticsearchHomeGuidedApiSearchLanguagePicker')).toHaveTextContent(
      'Ruby'
    );
  });

  it('opens the API keys tab of the connection details', async () => {
    renderWizard();

    await userEvent.click(screen.getByTestId('elasticsearchHomeGenerateApiKey'));

    expect(mockOpenConnectionDetails).toHaveBeenCalledWith({
      props: { options: { defaultTabId: 'apiKeys' } },
    });
  });

  it('links to the index once the example has run', async () => {
    http.post.mockResolvedValue({ indexName: 'my_semantic_vectors' });
    renderWizard();

    expect(screen.queryByRole('button', { name: 'View index' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('elasticsearchHomeGuidedApiRunButton'));

    await userEvent.click(await screen.findByRole('button', { name: 'View index' }));
    expect(navigateToIndexDetails).toHaveBeenCalledWith({
      page: 'index_details',
      indexName: 'my_semantic_vectors',
    });

    await userEvent.click(screen.getByRole('tab', { name: 'Store embeddings' }));
    expect(screen.queryByRole('button', { name: 'View index' })).not.toBeInTheDocument();
  });

  it('shows the store embeddings search without running the example', async () => {
    renderWizard();

    await userEvent.click(screen.getByRole('tab', { name: 'Store embeddings' }));

    expect(screen.queryByTestId('elasticsearchHomeGuidedApiRunButton')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('elasticsearchHomeGuidedApiSearchPlaceholder')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeGuidedApiAddDataApiExample')).toHaveTextContent(
      'PUT my_dense_vectors'
    );
    const searchSnippet = screen.getByTestId('elasticsearchHomeGuidedApiSearchApiExample');
    expect(searchSnippet).toHaveTextContent('GET my_dense_vectors/_search');
    expect(searchSnippet).toHaveTextContent('"query_vector"');
    expect(screen.getByTestId('elasticsearchHomeGuidedApiAddDataCopyButton')).toHaveAttribute(
      'data-telemetry-id',
      'testHost-home-guidedApi-addData-copyRequest'
    );
    expect(screen.getByTestId('elasticsearchHomeGuidedApiSearchCopyButton')).toHaveAttribute(
      'data-telemetry-id',
      'testHost-home-guidedApi-search-copyRequest'
    );
  });

  it('runs the example and searches the example index', async () => {
    http.post.mockResolvedValue({ indexName: 'my_semantic_vectors' });
    renderWizard();

    await userEvent.click(screen.getByTestId('elasticsearchHomeGuidedApiRunButton'));

    expect(http.post).toHaveBeenCalledWith(GUIDED_API_INGEST_PATH);
    expect(await screen.findByTestId('elasticsearchHomeGuidedApiSearch')).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeGuidedApiSearchTab-fullText')).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeGuidedApiSearchTab-semantic')).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeGuidedApiSearchTab-hybrid')).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeGuidedApiSearchApiExample')).toHaveTextContent(
      'POST /my_semantic_vectors/_search'
    );
    expect(screen.getByTestId('elasticsearchHomeGuidedApiSearchButton')).toHaveAttribute(
      'data-telemetry-id',
      'testHost-home-guidedApi-search'
    );
    expect(screen.getByTestId('elasticsearchHomeGuidedApiSearchCopyButton')).toHaveAttribute(
      'data-telemetry-id',
      'testHost-home-guidedApi-search-copyRequest'
    );
    expect(
      screen.queryByTestId('elasticsearchHomeGuidedApiSearchPlaceholder')
    ).not.toBeInTheDocument();

    const runButton = screen.getByTestId('elasticsearchHomeGuidedApiRunButton');
    expect(runButton).toBeDisabled();
    expect(runButton).toHaveTextContent('Data loaded');
  });

  it('shows the ingest error and lets the user run again', async () => {
    http.post.mockRejectedValue(
      Object.assign(new Error('Bad Request'), { body: { message: 'mapper_parsing_exception' } })
    );
    renderWizard();

    await userEvent.click(screen.getByTestId('elasticsearchHomeGuidedApiRunButton'));

    await waitFor(() =>
      expect(notifications.toasts.addError).toHaveBeenCalledWith(
        new Error('mapper_parsing_exception'),
        { title: "Couldn't run the example" }
      )
    );
    expect(screen.getByTestId('elasticsearchHomeGuidedApiRunButton')).toBeEnabled();
    expect(screen.getByTestId('elasticsearchHomeGuidedApiSearchPlaceholder')).toBeInTheDocument();
  });
});
