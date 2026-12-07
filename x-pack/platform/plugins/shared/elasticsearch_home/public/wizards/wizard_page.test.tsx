/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ComponentProps } from 'react';
import { screen } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { chromeServiceMock } from '@kbn/core-chrome-browser-mocks';
import { Router } from '@kbn/shared-ux-router';
import { HOME_PATHS } from '../../common/constants';
import { renderWithHomeContext } from '../test_utils';
import { WizardPage } from './wizard_page';

const renderPage = (props: Partial<ComponentProps<typeof WizardPage>> = {}) => {
  const history = createMemoryHistory({ initialEntries: [HOME_PATHS.sampleApp] });
  const chrome = chromeServiceMock.createStartContract();
  const view = renderWithHomeContext(
    <Router history={history}>
      <WizardPage
        wizardId="testWizard"
        title="Test wizard"
        intro={<p>Intro content</p>}
        steps={[
          { title: 'First step', children: <p>First step body</p> },
          { title: 'Second step', children: <p>Second step body</p> },
        ]}
        {...props}
      />
    </Router>,
    { services: { chrome } }
  );

  return { ...view, chrome };
};

describe('WizardPage', () => {
  it('derives test subjects from the wizard ID and renders the title and intro', () => {
    renderPage();

    expect(screen.getByTestId('elasticsearchHomeTestWizardWizard')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Test wizard' })).toBeInTheDocument();
    expect(screen.getByText('Intro content')).toBeInTheDocument();
  });

  it('sets the document title for the page announcer and restores it on unmount', () => {
    const { chrome, unmount } = renderPage();

    expect(chrome.docTitle.change).toHaveBeenCalledWith('Test wizard');

    unmount();

    expect(chrome.docTitle.reset).toHaveBeenCalled();
  });

  it('links back to home from the header and the footer', () => {
    renderPage();

    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', HOME_PATHS.home);
    expect(screen.getByTestId('elasticsearchHomeTestWizardReturnHomeButton')).toHaveAttribute(
      'href',
      HOME_PATHS.home
    );
  });

  it('omits the documentation section without entries', () => {
    renderPage();

    expect(screen.queryByRole('heading', { name: 'Documentation' })).not.toBeInTheDocument();
  });

  it('renders documentation entries with their resolved hrefs', () => {
    renderPage({
      documentation: [
        {
          id: 'testWizardDocsEntry',
          title: 'Read the docs',
          description: 'Entry description',
          href: () => 'https://elastic.co/docs/entry',
        },
      ],
    });

    expect(screen.getByRole('heading', { name: 'Documentation' })).toBeInTheDocument();
    expect(screen.getByTestId('testWizardDocsEntry')).toHaveAttribute(
      'href',
      'https://elastic.co/docs/entry'
    );
    expect(screen.getByText('Entry description')).toBeInTheDocument();
  });
});
