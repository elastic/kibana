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
import { Router } from '@kbn/shared-ux-router';
import { HOME_PATHS } from '../../common/constants';
import { renderWithHomeContext } from '../test_utils';
import { SampleAppWizard } from './sample_app_wizard';

const renderWizard = () => {
  const history = createMemoryHistory({ initialEntries: [HOME_PATHS.sampleApp] });
  renderWithHomeContext(
    <Router history={history}>
      <SampleAppWizard />
    </Router>
  );
};

describe('SampleAppWizard', () => {
  it('renders the sample app as a single steps flow, with multimodal selected', async () => {
    renderWizard();

    expect(
      screen.getByRole('heading', { level: 1, name: 'The Met Collection + Elasticsearch' })
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pick a demo' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Run multimodal search' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Make it yours' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Documentation' })).toBeInTheDocument();
    expect(screen.getByText('Search reference repo')).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeSampleAppDemo-multimodal')).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(screen.getByTestId('elasticsearchHomeSampleAppSetupCommands')).toHaveTextContent(
      'use-cases/multimodal-demo'
    );

    await waitFor(() => {
      expect(screen.getByTestId('elasticsearchHomeSampleAppEnv')).toHaveTextContent(
        'ELASTICSEARCH_URL='
      );
    });
  });

  it('links back to home from the footer', () => {
    renderWizard();

    expect(screen.getByTestId('elasticsearchHomeSampleAppReturnHomeButton')).toHaveAttribute(
      'href',
      HOME_PATHS.home
    );
  });

  it('follows the selected demo in the run step', async () => {
    renderWizard();

    await userEvent.click(screen.getByTestId('elasticsearchHomeSampleAppDemo-semantic'));

    expect(screen.getByTestId('elasticsearchHomeSampleAppDemo-semantic')).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(screen.getByRole('heading', { name: 'Run semantic search' })).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeSampleAppSetupCommands')).toHaveTextContent(
      'use-cases/semantic-search'
    );
    expect(
      screen.getByText('Open use-cases/semantic-search and swap in your own index name.')
    ).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('elasticsearchHomeSampleAppAgentTab'));

    expect(screen.getByTestId('elasticsearchHomeSampleAppAgentPrompt')).toHaveTextContent(
      'use-cases/semantic-search'
    );
  });
});
