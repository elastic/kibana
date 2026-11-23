/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import type { WebCrawl } from '../../common/types';
import { createWebCrawl, renderWithWebCrawlerContext } from '../test_utils';
import type { WebCrawlsTableProps } from './web_crawls_table';
import { WebCrawlsTable } from './web_crawls_table';

const STOP = 'webCrawlsStop';
const CRAWL_AGAIN = 'webCrawlsCrawlAgain';
const SCHEDULE = 'webCrawlsSchedule';
const DELETE = 'webCrawlsDelete';
const MORE_START_URLS = 'webCrawlsMoreStartUrls';
const LIMIT_REACHED = 'webCrawlsPageLimitReached';
const SKIPPED = 'webCrawlsSkipped';

const runningCrawl = createWebCrawl({ id: 'running-1' });
const completedCrawl = createWebCrawl({
  id: 'completed-1',
  status: 'completed',
  finishedAt: '2026-01-01T00:00:45.000Z',
});

describe('WebCrawlsTable', () => {
  const onStop = jest.fn();
  const onCrawlAgain = jest.fn();
  const onSchedule = jest.fn();
  const onDelete = jest.fn();
  const getIndexUrl = jest.fn();
  const getWorkflowUrl = jest.fn();

  const renderTable = (crawls: WebCrawl[], props: Partial<WebCrawlsTableProps> = {}) =>
    renderWithWebCrawlerContext(
      <WebCrawlsTable
        crawls={crawls}
        isLoading={false}
        canSchedule={false}
        isActing={false}
        getIndexUrl={getIndexUrl}
        getWorkflowUrl={getWorkflowUrl}
        onStop={onStop}
        onCrawlAgain={onCrawlAgain}
        onSchedule={onSchedule}
        onDelete={onDelete}
        {...props}
      />
    );

  const getRows = () => screen.getAllByRole('row').slice(1);

  // A row with more than two actions collapses them into a menu.
  const openActionsMenu = () => {
    const toggle = screen.queryByTestId('euiCollapsedItemActionsButton');
    if (toggle) {
      fireEvent.click(toggle);
    }
  };

  beforeEach(() => {
    jest.clearAllMocks();
    getIndexUrl.mockImplementation((indexName: string) => `/app/indices/${indexName}`);
    getWorkflowUrl.mockImplementation((workflowId: string) => `/app/workflows/${workflowId}`);
  });

  describe('contents', () => {
    it('tells the user how to start when there are no crawls', () => {
      renderTable([]);

      expect(screen.getByTestId('webCrawlsTable')).toHaveTextContent(
        'No crawls yet. Enter a URL above to start one.'
      );
    });

    it('lists the most recently started crawl first, under a caption', async () => {
      renderTable([
        createWebCrawl({
          id: 'a',
          url: 'https://oldest.example',
          startedAt: '2026-01-01T00:00:00Z',
        }),
        createWebCrawl({
          id: 'b',
          url: 'https://newest.example',
          startedAt: '2026-01-03T00:00:00Z',
        }),
        createWebCrawl({
          id: 'c',
          url: 'https://middle.example',
          startedAt: '2026-01-02T00:00:00Z',
        }),
      ]);

      expect(getRows().map((row) => within(row).getAllByRole('link')[0].textContent)).toEqual([
        expect.stringContaining('https://newest.example'),
        expect.stringContaining('https://middle.example'),
        expect.stringContaining('https://oldest.example'),
      ]);
      expect(
        await screen.findByText(/Running and past web crawls/, { selector: 'caption *' })
      ).toBeInTheDocument();
    });

    it('links the site in a new tab and tells how many more start URLs the crawl had', () => {
      renderTable([
        createWebCrawl({
          id: 'a',
          startedAt: '2026-01-03T00:00:00Z',
          seedUrls: ['https://docs.example.com', 'https://blog.example.com'],
        }),
        createWebCrawl({
          id: 'b',
          startedAt: '2026-01-02T00:00:00Z',
          sitemapUrls: ['https://example.com/sitemap.xml'],
          fileExtensions: [],
        }),
        createWebCrawl({
          id: 'c',
          startedAt: '2026-01-01T00:00:00Z',
          seedUrls: ['https://docs.example.com'],
        }),
      ]);

      const rows = getRows().map((row) => within(row));

      const link = rows[0].getByRole('link', { name: /https:\/\/example\.com/ });
      expect(link).toHaveAttribute('href', 'https://example.com');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
      expect(rows[0].getByTestId(MORE_START_URLS).textContent).toBe('and 2 more start URLs');
      expect(rows[0].queryByText(/docs\.example\.com/)).not.toBeInTheDocument();
      expect(rows[1].queryByTestId(MORE_START_URLS)).not.toBeInTheDocument();
      expect(rows[2].getByTestId(MORE_START_URLS).textContent).toBe('and 1 more start URL');
    });

    it('links the index to its details', () => {
      renderTable([completedCrawl]);

      expect(screen.getByRole('link', { name: 'web-crawl-example-com' })).toHaveAttribute(
        'href',
        '/app/indices/web-crawl-example-com'
      );
    });

    it('links to the mappings of the index', () => {
      getIndexUrl.mockImplementation((indexName: string, tab?: string) =>
        tab ? `/app/indices/${indexName}?tab=${tab}` : `/app/indices/${indexName}`
      );
      renderTable([completedCrawl]);

      expect(screen.getByRole('link', { name: 'Edit mappings' })).toHaveAttribute(
        'href',
        '/app/indices/web-crawl-example-com?tab=mappings'
      );
    });

    it('shows the index name without a link when its details cannot be linked', () => {
      getIndexUrl.mockReturnValue(undefined);
      renderTable([completedCrawl]);

      expect(screen.queryByRole('link', { name: 'Edit mappings' })).not.toBeInTheDocument();
      expect(screen.getByText('web-crawl-example-com')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'web-crawl-example-com' })).not.toBeInTheDocument();
    });

    it.each([
      ['running', false, 'Running'],
      ['completed', false, 'Completed'],
      ['failed', false, 'Failed'],
      ['canceled', false, 'Stopped'],
      ['running', true, 'Stopping'],
    ] as const)('labels a %s crawl with isStopping %p as %p', (status, isStopping, label) => {
      renderTable([createWebCrawl({ status, isStopping })]);

      const badge = within(getRows()[0]).getByText(label).closest('.euiBadge');
      expect(badge).not.toHaveAttribute('tabindex');
    });

    it('explains a failure in a tooltip on its keyboard-focusable status', async () => {
      renderTable([createWebCrawl({ status: 'failed', error: 'Reader quota exceeded' })]);

      const badge = within(getRows()[0]).getByText('Failed').closest('.euiBadge');
      expect(badge).toHaveAttribute('tabindex', '0');

      fireEvent.mouseOver(badge as Element);

      expect(await screen.findByText('Reader quota exceeded')).toBeInTheDocument();
    });

    it('breaks the pages of a running crawl down, without removed pages or a page limit', () => {
      renderTable([
        createWebCrawl({
          documentsCount: 3,
          failedCount: 1,
          requestedCount: 6,
          queuedCount: 4,
          maxDocuments: 6,
          purgedCount: 2,
          skippedByRobotsCount: 2,
          skippedByRulesCount: 3,
        }),
      ]);

      const row = getRows()[0];
      expect(row).toHaveTextContent('3 indexed, 2 in progress, 4 queued');
      expect(row).not.toHaveTextContent('removed');
      expect(screen.queryByTestId(LIMIT_REACHED)).not.toBeInTheDocument();
      expect(screen.getByTestId(SKIPPED)).toHaveTextContent(
        'Skipped links: 2 by robots.txt, 3 by path rules'
      );
    });

    it('never reports a negative number of pages in progress', () => {
      renderTable([
        createWebCrawl({ documentsCount: 5, failedCount: 2, requestedCount: 6, queuedCount: 0 }),
      ]);

      expect(getRows()[0]).toHaveTextContent('5 indexed, 0 in progress, 0 queued');
    });

    it('reports the pages of a finished crawl against its limit', () => {
      renderTable([
        createWebCrawl({
          status: 'completed',
          documentsCount: 19,
          requestedCount: 19,
          maxDocuments: 20,
        }),
      ]);

      const row = getRows()[0];
      expect(row).toHaveTextContent('19 of at most 20 indexed');
      expect(row).not.toHaveTextContent(/failed|removed/);
      expect(screen.queryByTestId(LIMIT_REACHED)).not.toBeInTheDocument();
      expect(screen.queryByTestId(SKIPPED)).not.toBeInTheDocument();
    });

    it('adds the failed and removed pages, the reached page limit and the skipped links', () => {
      renderTable([
        createWebCrawl({
          status: 'failed',
          documentsCount: 18,
          failedCount: 2,
          purgedCount: 5,
          requestedCount: 20,
          maxDocuments: 20,
          skippedByRobotsCount: 0,
          skippedByRulesCount: 9,
        }),
      ]);

      const row = within(getRows()[0]);
      expect(row.getByText(/18 of at most 20 indexed, 2 failed, 5 removed/)).toBeInTheDocument();
      expect(row.getByTestId(LIMIT_REACHED)).toHaveTextContent('Page limit reached');
      expect(row.getByTestId(SKIPPED)).toHaveTextContent(
        'Skipped links: 0 by robots.txt, 9 by path rules'
      );
    });

    it.each([
      ['2026-01-01T00:00:59.400Z', '59s'],
      ['2026-01-01T00:02:05.000Z', '2m 5s'],
      ['2025-12-31T23:59:00.000Z', '0s'],
    ])('shows a crawl that finished at %s as taking %s', (finishedAt, duration) => {
      renderTable([createWebCrawl({ status: 'completed', finishedAt })]);

      expect(within(getRows()[0]).getByText(duration)).toBeInTheDocument();
    });

    it('shows no duration for a crawl that has not finished', () => {
      renderTable([runningCrawl]);

      expect(getRows()[0]).not.toHaveTextContent(/\d+s\b/);
    });

    it('shows the user who started a crawl', () => {
      renderTable([createWebCrawl({ status: 'completed', startedBy: 'elastic' })]);

      expect(within(getRows()[0]).getByText('elastic')).toBeInTheDocument();
    });

    it('links the workflow that started a crawl instead of its user', () => {
      renderTable([
        createWebCrawl({ status: 'completed', startedBy: 'elastic', workflowId: 'workflow-1' }),
      ]);

      const row = within(getRows()[0]);
      expect(row.getByRole('link', { name: 'Workflow' })).toHaveAttribute(
        'href',
        '/app/workflows/workflow-1'
      );
      expect(row.queryByText('elastic')).not.toBeInTheDocument();
    });
  });

  describe('actions', () => {
    it('offers only stop for a running crawl, and stops the crawl of the row', () => {
      renderTable([runningCrawl]);

      expect(screen.getByTestId(STOP)).toHaveAccessibleName(/Stop/);
      expect(screen.queryByTestId(CRAWL_AGAIN)).not.toBeInTheDocument();
      expect(screen.queryByTestId(DELETE)).not.toBeInTheDocument();
      expect(screen.queryByTestId(SCHEDULE)).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId(STOP));

      expect(onStop).toHaveBeenCalledTimes(1);
      expect(onStop.mock.calls[0][0]).toEqual(runningCrawl);
    });

    it('disables stop while the crawl is already stopping', () => {
      renderTable([createWebCrawl({ isStopping: true })]);

      expect(screen.getByTestId(STOP)).toHaveAttribute('aria-disabled', 'true');

      fireEvent.click(screen.getByTestId(STOP));

      expect(onStop).not.toHaveBeenCalled();
    });

    it('disables stop and delete while another stop or delete is in flight', () => {
      renderTable([createWebCrawl(), createWebCrawl({ id: 'crawl-done', status: 'completed' })], {
        isActing: true,
      });

      expect(screen.getByTestId(STOP)).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getByTestId(DELETE)).toHaveAttribute('aria-disabled', 'true');
    });

    it.each(['completed', 'failed', 'canceled'] as const)(
      'offers crawl again and delete, but not stop or schedule, for a %s crawl',
      (status) => {
        const crawl = createWebCrawl({ status });
        renderTable([crawl]);

        expect(screen.queryByTestId(STOP)).not.toBeInTheDocument();
        expect(screen.queryByTestId(SCHEDULE)).not.toBeInTheDocument();

        fireEvent.click(screen.getByTestId(CRAWL_AGAIN));
        fireEvent.click(screen.getByTestId(DELETE));

        expect(onCrawlAgain).toHaveBeenCalledTimes(1);
        expect(onCrawlAgain.mock.calls[0][0]).toEqual(crawl);
        expect(onDelete).toHaveBeenCalledTimes(1);
        expect(onDelete.mock.calls[0][0]).toEqual(crawl);
      }
    );

    it('acts on the crawl of the row that was clicked', () => {
      const olderCrawl = createWebCrawl({
        id: 'completed-0',
        url: 'https://older.example',
        status: 'completed',
        startedAt: '2025-12-01T00:00:00.000Z',
      });
      renderTable([completedCrawl, olderCrawl]);

      fireEvent.click(within(getRows()[1]).getByTestId(DELETE));

      expect(onDelete.mock.calls[0][0]).toEqual(olderCrawl);
    });

    describe('when the user can create workflows', () => {
      it('offers schedule next to stop for a running crawl', () => {
        renderTable([runningCrawl], { canSchedule: true });

        expect(screen.getByTestId(STOP)).toBeInTheDocument();
        fireEvent.click(screen.getByTestId(SCHEDULE));

        expect(onSchedule).toHaveBeenCalledTimes(1);
        expect(onSchedule.mock.calls[0][0]).toEqual(runningCrawl);
      });

      it('offers schedule next to crawl again and delete for a finished crawl', async () => {
        renderTable([completedCrawl], { canSchedule: true });

        openActionsMenu();

        expect(screen.getByTestId(CRAWL_AGAIN)).toBeInTheDocument();
        expect(screen.getByTestId(DELETE)).toBeInTheDocument();
        fireEvent.click(await screen.findByTestId(SCHEDULE));

        expect(onSchedule).toHaveBeenCalledTimes(1);
        expect(onSchedule.mock.calls[0][0]).toEqual(completedCrawl);
      });
    });
  });
});
