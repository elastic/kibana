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
import { chromeServiceMock } from '@kbn/core-chrome-browser-mocks';
import type { FileUploadLiteEmbeddedProps } from '@kbn/file-upload';
import { INDEX_MANAGEMENT_LOCATOR_ID } from '@kbn/index-management-shared-types';
import { Router } from '@kbn/shared-ux-router';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { HOME_PATHS } from '../../common/constants';
import { renderWithHomeContext } from '../test_utils';
import { UploadFileWizard } from './upload_file_wizard';

jest.mock('@kbn/file-upload', () => ({
  FileUploadLiteEmbedded: ({ onAllDocsSearchable }: FileUploadLiteEmbeddedProps) => (
    <button
      type="button"
      onClick={() =>
        onAllDocsSearchable?.({
          index: 'places',
          files: [],
          importedDocCount: 0,
          mappings: { properties: { city: { type: 'text' } } },
        })
      }
    >
      Finish mock upload
    </button>
  ),
}));

jest.mock('../hooks/use_elasticsearch_url', () => ({
  useElasticsearchUrl: () => ({ url: 'https://my-project.es.example.com', isLoading: false }),
}));

const indexManagementLocator = sharePluginMock.createLocator();
const { navigate: navigateToIndexManagement } = indexManagementLocator;
const share = sharePluginMock.createStartContract();
const getLocator = jest.spyOn(share.url.locators, 'get');

const chrome = chromeServiceMock.createStartContract();

const renderWizard = () => {
  const history = createMemoryHistory({ initialEntries: [HOME_PATHS.uploadFile] });
  return renderWithHomeContext(
    <Router history={history}>
      <UploadFileWizard />
    </Router>,
    { services: { share, chrome } }
  );
};

describe('UploadFileWizard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getLocator.mockImplementation((id) =>
      id === INDEX_MANAGEMENT_LOCATOR_ID ? indexManagementLocator : undefined
    );
  });

  it('completes the add file step and opens the search once the upload finishes', async () => {
    renderWizard();
    const finishUploadButton = await screen.findByRole('button', { name: 'Finish mock upload' });

    expect(screen.getByText('Current step is 1')).toBeInTheDocument();
    expect(screen.getByText('Step 2 is incomplete')).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeUploadFileSearchPlaceholder')).toBeInTheDocument();

    await userEvent.click(finishUploadButton);

    expect(screen.queryByText('Current step is 1')).not.toBeInTheDocument();
    expect(screen.getByText('Current step is 2')).toBeInTheDocument();
    expect(screen.queryByTestId('elasticsearchHomeUploadFileSearchPlaceholder')).toBeNull();
    expect(screen.getByTestId('elasticsearchHomeUploadFileSearchApiExample')).toHaveTextContent(
      'POST /places/_search'
    );
    expect(screen.getByTestId('elasticsearchHomeUploadFileSearchButton')).toHaveAttribute(
      'data-telemetry-id',
      'testHost-home-uploadFile-search'
    );
    expect(screen.getByTestId('elasticsearchHomeGenerateApiKey')).toBeInTheDocument();
  });

  it('offers to open the uploaded index once every document is searchable', async () => {
    renderWizard();
    const finishUploadButton = await screen.findByRole('button', { name: 'Finish mock upload' });

    expect(screen.queryByTestId('elasticsearchHomeUploadFileViewIndexButton')).toBeNull();

    await userEvent.click(finishUploadButton);
    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileViewIndexButton'));

    expect(navigateToIndexManagement).toHaveBeenCalledWith({
      page: 'index_details',
      indexName: 'places',
    });
  });

  it('hides the view index button when index management is unavailable', async () => {
    getLocator.mockReturnValue(undefined);
    renderWizard();

    await userEvent.click(await screen.findByRole('button', { name: 'Finish mock upload' }));

    expect(screen.getByTestId('elasticsearchHomeUploadFileSearchApiExample')).toBeInTheDocument();
    expect(screen.queryByTestId('elasticsearchHomeUploadFileViewIndexButton')).toBeNull();
  });
});
