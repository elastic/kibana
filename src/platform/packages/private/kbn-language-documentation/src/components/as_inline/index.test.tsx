/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { screen, render, fireEvent, waitFor } from '@testing-library/react';
import { LanguageDocumentationInline } from '.';
import type { LanguageDocumentationSections } from '../../types';

const sections: LanguageDocumentationSections = {
  groups: [
    {
      label: 'Introduction',
      items: [],
    },
    {
      label: 'Section two',
      items: [
        {
          label: 'Section two item 1',
          description: { markdownContent: 'Section two item 1 description' },
        },
      ],
    },
    {
      label: 'Section three',
      items: [
        {
          label: 'Section three item 1',
          description: { markdownContent: 'Section three item 1 blah blah blah' },
        },
      ],
    },
  ],
  initialSection: <span>Here is the initial section</span>,
};

describe('LanguageDocumentationInline', () => {
  const renderInlineComponent = (searchInDescription = false) =>
    render(
      <LanguageDocumentationInline
        loadSections={() => Promise.resolve(sections)}
        searchInDescription={searchInDescription}
        height={80}
      />
    );

  it('loads and lists every section but the introduction', async () => {
    renderInlineComponent();
    expect(await screen.findByText('Here is the initial section')).toBeInTheDocument();
    expect(screen.getByText('Section two')).toBeInTheDocument();
    expect(screen.getByText('Section three')).toBeInTheDocument();
    expect(screen.queryByText('Introduction')).not.toBeInTheDocument();
  });

  it('filters the sections by label', async () => {
    renderInlineComponent();
    await screen.findByText('Section three');

    fireEvent.change(screen.getByTestId('language-documentation-navigation-search'), {
      target: { value: 'two' },
    });

    await waitFor(() => {
      expect(screen.queryByText('Section three')).not.toBeInTheDocument();
    });
    expect(screen.getAllByText('two', { selector: 'mark' }).length).toBeGreaterThan(0);
  });

  it('filters the sections by description when searchInDescription is set', async () => {
    renderInlineComponent(true);
    await screen.findByText('Section two');

    fireEvent.change(screen.getByTestId('language-documentation-navigation-search'), {
      target: { value: 'blah' },
    });

    await waitFor(() => {
      expect(screen.queryByText('Section two')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Section three')).toBeInTheDocument();
  });
});
