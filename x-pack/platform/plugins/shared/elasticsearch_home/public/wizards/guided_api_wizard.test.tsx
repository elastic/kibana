/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryHistory } from 'history';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';
import { INDEX_MANAGEMENT_LOCATOR_ID } from '@kbn/index-management-shared-types';
import { Router } from '@kbn/shared-ux-router';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { HOME_PATHS } from '../../common/constants';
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

const renderWizard = () => {
  const history = createMemoryHistory({ initialEntries: [HOME_PATHS.guidedApi] });
  renderWithHomeContext(
    <Router history={history}>
      <GuidedApiWizard />
    </Router>,
    { services: { share } }
  );
};

const openInstallClient = async () => {
  await userEvent.click(
    screen.getByRole('button', { name: 'Install the Elasticsearch client library' })
  );
};

describe('GuidedApiWizard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('stacks the intro above the steps in one column', async () => {
    renderWizard();

    const intro = screen.getByRole('button', { name: 'Install the Elasticsearch client library' });
    const steps = screen.getByRole('heading', { name: 'Add data' });
    expect(intro.compareDocumentPosition(steps)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(intro).toHaveAttribute('aria-expanded', 'false');

    await openInstallClient();
    expect(intro).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByTestId('elasticsearchHomeWizardColumns')).not.toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeGuidedApiTitle')).toHaveTextContent(
      'Guided API setup'
    );
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', HOME_PATHS.home);
    expect(
      screen.getByText(
        'Start learning the Elasticsearch API by setting up an index and ingesting content. Then search using the strategies that make sense for your data.'
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Search your data' })).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeGuidedApiInstallCommand')).toHaveTextContent(
      'python -m pip install elasticsearch'
    );
    expect(screen.getByTestId('elasticsearchHomeGuidedApiSnippet')).toHaveTextContent(
      'semantic_text'
    );
    expect(screen.getByTestId('elasticsearchHomeGuidedApiSearchPlaceholder')).toHaveTextContent(
      'Finish ingesting data to see your search options'
    );
    const semanticDocs = screen.getByTestId('elasticsearchHomeGuidedApiDocsSemanticText');
    expect(semanticDocs).toHaveTextContent('Set up and configure semantic_text fields');
    expect(semanticDocs).toHaveAttribute('target', '_blank');
    expect(semanticDocs).toHaveAttribute('href');
    const ingestDocs = screen.getByTestId('elasticsearchHomeGuidedApiDocsIngest');
    expect(ingestDocs).toHaveTextContent('Ingest for search use cases');
    expect(ingestDocs).toHaveAttribute('target', '_blank');
  });

  it('links back to home from the footer', () => {
    renderWizard();

    expect(screen.getByTestId('elasticsearchHomeGuidedApiReturnHomeButton')).toHaveAttribute(
      'href',
      HOME_PATHS.home
    );
  });

  it('switches the install command and the ingest example', async () => {
    renderWizard();
    await openInstallClient();

    await userEvent.click(screen.getByTestId('elasticsearchHomeGuidedApiLanguageTab-javascript'));

    expect(screen.getByTestId('elasticsearchHomeGuidedApiInstallCommand')).toHaveTextContent(
      'npm install @elastic/elasticsearch'
    );

    await userEvent.click(screen.getByTestId('elasticsearchHomeGuidedApiLanguageTab-go'));

    expect(screen.getByTestId('elasticsearchHomeGuidedApiInstallCommand')).toHaveTextContent(
      'go get github.com/elastic/go-elasticsearch/v9@latest'
    );

    await userEvent.click(screen.getByRole('tab', { name: 'Store embeddings' }));

    expect(screen.getByTestId('elasticsearchHomeGuidedApiSnippet')).toHaveTextContent(
      'dense_vector'
    );

    await userEvent.click(screen.getByRole('button', { name: 'API' }));

    expect(screen.getByTestId('elasticsearchHomeGuidedApiSnippet')).toHaveTextContent(
      'PUT my_dense_vectors'
    );
    expect(screen.queryByTestId('elasticsearchHomeGuidedApiCodeLanguage')).not.toBeInTheDocument();
  });

  it('links file upload, the API key, and the index for the selected example', async () => {
    renderWizard();

    await userEvent.click(screen.getByRole('tab', { name: 'Upload a file' }));

    expect(screen.getByTestId('elasticsearchHomeGuidedApiUploadFileButton')).toHaveAttribute(
      'href',
      HOME_PATHS.uploadFile
    );
    expect(screen.queryByTestId('elasticsearchHomeGuidedApiSnippet')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Sample data' }));
    expect(screen.getByText(/three sample documents about national parks/)).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeGuidedApiSnippet')).toHaveTextContent(
      'semantic_text'
    );

    await userEvent.click(screen.getByTestId('elasticsearchHomeGuidedApiCreateApiKeyButton'));
    expect(mockOpenConnectionDetails).toHaveBeenCalledWith({
      props: { options: { defaultTabId: 'apiKeys' } },
    });

    await userEvent.click(screen.getByRole('button', { name: 'View index' }));
    expect(navigateToIndexDetails).toHaveBeenCalledWith({
      page: 'index_details',
      indexName: 'my_semantic_vectors',
    });

    await userEvent.click(screen.getByRole('tab', { name: 'Store embeddings' }));
    await userEvent.click(screen.getByRole('button', { name: 'View index' }));
    expect(navigateToIndexDetails).toHaveBeenCalledWith({
      page: 'index_details',
      indexName: 'my_dense_vectors',
    });
  });
});
