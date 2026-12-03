/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { Router } from '@kbn/shared-ux-router';
import { HOME_PATHS } from '../../common/constants';
import { renderWithHomeContext } from '../test_utils';
import { UploadFileWizard } from './upload_file_wizard';

const renderWizard = () => {
  const history = createMemoryHistory({ initialEntries: [HOME_PATHS.uploadFile] });
  renderWithHomeContext(
    <Router history={history}>
      <UploadFileWizard />
    </Router>
  );
};

describe('UploadFileWizard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('stacks the intro above the upload steps in one column', () => {
    renderWizard();

    const intro = screen.getByTestId('elasticsearchHomeUploadFileTitle');
    const steps = screen.getByRole('heading', { name: /Add your data/ });
    expect(intro.compareDocumentPosition(steps)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByRole('heading', { name: /Search your data/ })).toBeInTheDocument();
    expect(screen.queryByTestId('elasticsearchHomeWizardColumns')).not.toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeUploadFileTitle')).toHaveTextContent(
      'Upload a file'
    );
    expect(screen.getByTestId('elasticsearchHomeUploadFileSearchPlaceholder')).toHaveTextContent(
      'Finish uploading a file to see your search options'
    );
    expect(screen.getByText('Ingest for search use cases')).toBeInTheDocument();
  });

  it('links back to home from the footer', () => {
    renderWizard();

    expect(screen.getByTestId('elasticsearchHomeUploadFileReturnHomeButton')).toHaveAttribute(
      'href',
      HOME_PATHS.home
    );
  });

  it('offers a file picker in the add data step', () => {
    renderWizard();

    expect(screen.getByText('Select or drag and drop a file')).toBeInTheDocument();
  });
});
