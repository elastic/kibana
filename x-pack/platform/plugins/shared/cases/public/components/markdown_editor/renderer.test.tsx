/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiPagination } from '@elastic/eui';

import { removeExternalLinkText } from '../../common/test_utils';
import { MarkdownRenderer } from './renderer';
import { renderWithTestingProviders } from '../../common/mock';
import { createStartServicesMock } from '../../common/lib/kibana/kibana_react.mock';

describe('Markdown', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('markdown links', () => {
    const markdownWithLink = 'A link to an external site [External Site](https://google.com)';

    test('it renders the expected link text', () => {
      renderWithTestingProviders(<MarkdownRenderer>{markdownWithLink}</MarkdownRenderer>);

      expect(removeExternalLinkText(screen.getByTestId('markdown-link').textContent)).toContain(
        'External Site'
      );
    });

    test('it renders the expected href', () => {
      renderWithTestingProviders(<MarkdownRenderer>{markdownWithLink}</MarkdownRenderer>);

      expect(screen.getByTestId('markdown-link')).toHaveProperty('href', 'https://google.com/');
    });

    test('it does NOT render the href if links are disabled', () => {
      renderWithTestingProviders(
        <MarkdownRenderer disableLinks={true}>{markdownWithLink}</MarkdownRenderer>
      );

      expect(screen.getByTestId('markdown-link')).not.toHaveProperty('href');
    });

    test('it opens links in a new tab via target="_blank"', () => {
      renderWithTestingProviders(<MarkdownRenderer>{markdownWithLink}</MarkdownRenderer>);

      expect(screen.getByTestId('markdown-link')).toHaveProperty('target', '_blank');
    });

    test('it sets the link `rel` attribute to `noopener` to prevent the new page from accessing `window.opener`, `nofollow` to note the link is not endorsed by us, and noreferrer to prevent the browser from sending the current address', () => {
      renderWithTestingProviders(<MarkdownRenderer>{markdownWithLink}</MarkdownRenderer>);

      expect(screen.getByTestId('markdown-link')).toHaveProperty(
        'rel',
        'nofollow noopener noreferrer'
      );
    });
  });

  describe('lens visualizations', () => {
    const PaginatedVisualization = () => {
      const [activePage, setActivePage] = useState(0);
      return (
        <EuiPagination
          aria-label="Table pages"
          pageCount={15}
          activePage={activePage}
          onPageClick={setActivePage}
        />
      );
    };

    const lensNode = `!{lens${JSON.stringify({
      timeRange: { from: 'now-7d', to: 'now', mode: 'relative' },
      attributes: { title: 'Hosts table' },
    })}}`;

    const renderMarkdown = (markdown: string) => {
      const services = createStartServicesMock();
      services.lens.EmbeddableComponent = PaginatedVisualization;
      renderWithTestingProviders(<MarkdownRenderer>{markdown}</MarkdownRenderer>, {
        wrapperProps: { services },
      });
    };

    const getPagination = () => screen.getByRole('navigation', { name: 'Table pages' });
    const getPaginationItems = () => within(getPagination()).getAllByRole('listitem');
    const getPageItem = (page: number) => {
      const item = getPaginationItems().find((listItem) =>
        within(listItem).queryByRole('button', { name: `Page ${page} of 15` })
      );
      if (!item) {
        throw new Error(`no list item for page ${page}`);
      }
      return item;
    };

    const expectNoMarkers = () => {
      // Single- and double-digit page numbers and the overflow ellipsis of a 15-page pagination.
      expect(getComputedStyle(getPageItem(1)).listStyleType).toBe('none');
      expect(getComputedStyle(getPageItem(15)).listStyleType).toBe('none');
      expect(
        getComputedStyle(within(getPagination()).getByRole('listitem', { name: /^Skipping pages/ }))
          .listStyleType
      ).toBe('none');
      for (const item of getPaginationItems()) {
        expect(getComputedStyle(item).listStyleType).toBe('none');
      }
    };

    test('it removes list markers from the visualization pagination while paging', async () => {
      renderMarkdown(lensNode);

      expect(screen.getByRole('button', { name: 'Page 1 of 15' })).toHaveAttribute(
        'aria-current',
        'page'
      );
      expectNoMarkers();

      await userEvent.click(screen.getByRole('button', { name: 'Page 2 of 15' }));

      expect(screen.getByRole('button', { name: 'Page 2 of 15' })).toHaveAttribute(
        'aria-current',
        'page'
      );
      expect(screen.getByRole('button', { name: 'Page 1 of 15' })).not.toHaveAttribute(
        'aria-current'
      );
      expectNoMarkers();
    });

    test('it keeps the markers of markdown lists next to a visualization', () => {
      renderMarkdown(`- Unordered item\n\n1. Ordered item\n\n${lensNode}`);

      const [unorderedList, orderedList] = screen
        .getAllByRole('list')
        .filter((list) => !getPagination().contains(list));

      // The markdown lists keep EuiText's markers, and their items set none of their own, so
      // they inherit them.
      expect(getComputedStyle(unorderedList).listStyle).toBe('disc');
      expect(getComputedStyle(orderedList).listStyle).toBe('decimal');
      expect(getComputedStyle(screen.getByText('Unordered item')).listStyleType).toBe('');
      expect(getComputedStyle(screen.getByText('Ordered item')).listStyleType).toBe('');
    });

    test('it renders no wrapper for a lens node without a visualization', () => {
      renderMarkdown('Last paragraph\n\n!{lens}');

      expect(screen.getByText('Last paragraph')).toBeInTheDocument();
      expect(screen.queryByTestId('markdownLensVisualization')).not.toBeInTheDocument();
    });
  });
});
