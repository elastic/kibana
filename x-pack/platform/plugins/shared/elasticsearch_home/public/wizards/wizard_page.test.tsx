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
import { EuiFlexItem } from '@elastic/eui';
import { Router } from '@kbn/shared-ux-router';
import { HOME_PATHS } from '../../common/constants';
import { renderWithHomeContext } from '../test_utils';
import type { WizardHomeCard } from './types';
import { WizardPage } from './wizard_page';

const card: WizardHomeCard = {
  key: 'testWizard',
  path: HOME_PATHS.sampleApp,
  title: 'Test wizard',
  getDescription: () => 'Card description',
};

const renderPage = (props: Partial<ComponentProps<typeof WizardPage>> = {}) => {
  const history = createMemoryHistory({ initialEntries: [card.path] });
  renderWithHomeContext(
    <Router history={history}>
      <WizardPage
        card={card}
        description="Page description"
        steps={[
          { title: 'First step', children: <p>First step body</p> },
          { title: 'Second step', children: <p>Second step body</p> },
        ]}
        {...props}
      />
    </Router>
  );
};

describe('WizardPage', () => {
  it('derives test subjects from the card key and defaults the heading to the card title', () => {
    renderPage();

    expect(screen.getByTestId('elasticsearchHomeTestWizardWizard')).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeTestWizardTitle')).toHaveTextContent('Test wizard');
    expect(screen.getByText('Page description')).toBeInTheDocument();
  });

  it('uses pageTitle over the card title when provided', () => {
    renderPage({ pageTitle: 'Custom heading' });

    expect(screen.getByTestId('elasticsearchHomeTestWizardTitle')).toHaveTextContent(
      'Custom heading'
    );
  });

  it('renders the steps as headings in order', () => {
    renderPage();

    const headings = screen.getAllByRole('heading').map(({ textContent }) => textContent ?? '');
    const firstIndex = headings.findIndex((text) => text.includes('First step'));
    const secondIndex = headings.findIndex((text) => text.includes('Second step'));
    expect(firstIndex).toBeGreaterThan(-1);
    expect(secondIndex).toBeGreaterThan(firstIndex);
  });

  it('links back to home from the header and the footer', () => {
    renderPage();

    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', HOME_PATHS.home);
    expect(screen.getByTestId('elasticsearchHomeTestWizardReturnHomeButton')).toHaveAttribute(
      'href',
      HOME_PATHS.home
    );
  });

  it('renders the intro, intro aside, and footer actions', () => {
    renderPage({
      intro: <p>Intro content</p>,
      introAside: <p>Aside content</p>,
      footerActions: (
        <EuiFlexItem grow={false}>
          <button type="button">Next action</button>
        </EuiFlexItem>
      ),
    });

    expect(screen.getByText('Intro content')).toBeInTheDocument();
    expect(screen.getByText('Aside content')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next action' })).toBeInTheDocument();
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
