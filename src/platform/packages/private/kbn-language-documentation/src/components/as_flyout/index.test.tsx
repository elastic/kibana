/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { screen, render, fireEvent, waitFor, act } from '@testing-library/react';
import { LanguageDocumentationFlyout } from '.';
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
        {
          label: 'Section two item 2',
          description: { markdownContent: 'Section two item 2 description' },
        },
      ],
    },
    {
      label: 'Commands',
      items: [
        {
          label: 'FROM',
          description: { markdownContent: 'Reads data' },
        },
      ],
    },
  ],
  initialSection: <span>Here is the initial section</span>,
};

describe('LanguageDocumentationFlyout', () => {
  const originalScrollIntoView = Element.prototype.scrollIntoView;
  afterEach(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView;
  });

  const renderFlyout = (
    props: Partial<React.ComponentProps<typeof LanguageDocumentationFlyout>>
  ) => {
    const loadSections = jest.fn().mockResolvedValue(sections);
    const result = render(
      <LanguageDocumentationFlyout
        loadSections={loadSections}
        title="Test quick reference"
        isHelpMenuOpen={true}
        onHelpMenuVisibilityChange={jest.fn()}
        {...props}
      />
    );
    return { ...result, loadSections };
  };

  it('shows the title, and the documentation link with its label only when given', async () => {
    const { rerender, loadSections } = renderFlyout({});
    await screen.findByText('Section two');
    expect(screen.getByText('Test quick reference')).toBeInTheDocument();
    expect(screen.queryByTestId('language-documentation-navigation-link')).not.toBeInTheDocument();

    rerender(
      <LanguageDocumentationFlyout
        loadSections={loadSections}
        title="Test quick reference"
        isHelpMenuOpen={true}
        onHelpMenuVisibilityChange={jest.fn()}
        linkToDocumentation="https://example.com"
        linkToDocumentationLabel="View the test docs"
      />
    );
    expect(screen.getByTestId('language-documentation-navigation-link')).toHaveTextContent(
      'View the test docs'
    );
  });

  it('loads the sections only once it is opened', async () => {
    const onHelpMenuVisibilityChange = jest.fn();
    const { rerender, loadSections } = renderFlyout({
      isHelpMenuOpen: false,
      onHelpMenuVisibilityChange,
    });
    expect(loadSections).not.toHaveBeenCalled();

    rerender(
      <LanguageDocumentationFlyout
        loadSections={loadSections}
        title="Test quick reference"
        isHelpMenuOpen={true}
        onHelpMenuVisibilityChange={onHelpMenuVisibilityChange}
      />
    );

    expect(await screen.findByText('Here is the initial section')).toBeInTheDocument();
    expect(loadSections).toHaveBeenCalledTimes(1);
    expect(onHelpMenuVisibilityChange).not.toHaveBeenCalled();
  });

  it('lists every section but the introduction', async () => {
    renderFlyout({});
    expect(await screen.findByText('Section two')).toBeInTheDocument();
    expect(screen.getByText('Commands')).toBeInTheDocument();
    expect(screen.queryByText('Introduction')).not.toBeInTheDocument();
  });

  it('highlights the search text in the content and keeps the navigation labels clean', async () => {
    renderFlyout({});
    await screen.findByText('Section two');

    fireEvent.change(screen.getByTestId('language-documentation-navigation-search'), {
      target: { value: 'item 1' },
    });

    await waitFor(() => {
      expect(screen.getByText('item 1', { selector: 'mark' })).toBeInTheDocument();
    });
    expect(screen.queryByText('Commands')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('comboBoxToggleListButton'));
    expect(await screen.findByRole('option', { name: 'Section two item 1' })).toBeInTheDocument();
  });

  it('loads the sections once when the loader changes while they load', async () => {
    let resolveSections: (loaded: LanguageDocumentationSections) => void = () => {};
    const load = jest.fn(
      () =>
        new Promise<LanguageDocumentationSections>((resolve) => {
          resolveSections = resolve;
        })
    );
    const renderWithNewLoader = () => (
      <LanguageDocumentationFlyout
        loadSections={() => load()}
        title="Test quick reference"
        isHelpMenuOpen={true}
        onHelpMenuVisibilityChange={jest.fn()}
      />
    );
    const { rerender } = render(renderWithNewLoader());
    rerender(renderWithNewLoader());

    await act(async () => resolveSections(sections));

    expect(screen.getByText('Here is the initial section')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('scrolls to the item of the selected group when another group has an item with the same label', async () => {
    const scrollIntoView = jest.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderFlyout({
      loadSections: () =>
        Promise.resolve({
          ...sections,
          groups: [
            sections.groups[0],
            {
              label: 'Commands',
              items: [{ label: 'SAMPLE', description: { markdownContent: 'The command' } }],
            },
            {
              label: 'Functions',
              items: [{ label: 'SAMPLE', description: { markdownContent: 'The function' } }],
            },
          ],
        }),
    });
    await screen.findByText('The function');

    fireEvent.click(screen.getByTestId('comboBoxToggleListButton'));
    const [commandOption] = await screen.findAllByRole('option', { name: 'SAMPLE' });
    fireEvent.click(commandOption);
    await waitFor(() => {
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.contexts[0]).toBe(
      screen.getByText('The command').closest('article')
    );
  });

  it('opens the links of an item in a new tab when it asks to', async () => {
    renderFlyout({
      loadSections: () =>
        Promise.resolve({
          ...sections,
          groups: [
            sections.groups[0],
            {
              label: 'Links',
              items: [
                {
                  label: 'Linked',
                  description: {
                    markdownContent: '[Docs](https://example.com)',
                    openLinksInNewTab: true,
                  },
                },
              ],
            },
          ],
        }),
    });

    expect(await screen.findByRole('link', { name: /Docs/ })).toHaveAttribute('target', '_blank');
  });

  it('lists a group that only matches by its label as an option', async () => {
    renderFlyout({});
    await screen.findByText('Section two');

    fireEvent.change(screen.getByTestId('language-documentation-navigation-search'), {
      target: { value: 'comm' },
    });
    await waitFor(() => {
      expect(screen.queryByText('Section two')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('comboBoxToggleListButton'));
    expect(await screen.findByRole('option', { name: 'Commands' })).toBeInTheDocument();
  });
});
