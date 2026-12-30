/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import { WEB_CRAWL_SCHEDULE_WORKFLOW_ID_PREFIX } from '../../common/constants';
import type { WebCrawl } from '../../common/types';
import { createWebCrawl, renderWithWebCrawlerContext } from '../test_utils';
import type { WebCrawlsTableProps } from './web_crawls_table';
import { WebCrawlsTable } from './web_crawls_table';

const STOP = 'webCrawlsStop';
const CRAWL_AGAIN = 'webCrawlsCrawlAgain';
const SCHEDULE = 'webCrawlsSchedule';
const DELETE = 'webCrawlsDelete';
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

    it('shows managed schedule runs as Schedule and custom workflows as Workflow links', () => {
      renderTable([
        createWebCrawl({
          id: 'c-1',
          workflowId: `${WEB_CRAWL_SCHEDULE_WORKFLOW_ID_PREFIX}-abc`,
        }),
        createWebCrawl({
          id: 'c-2',
          workflowId: 'custom-wf-1',
        }),
      ]);

      const rows = getRows();
      expect(within(rows[0]).getByText('Schedule')).toBeInTheDocument();
      expect(within(rows[0]).queryByRole('link', { name: 'Workflow' })).not.toBeInTheDocument();
      expect(within(rows[1]).getByRole('link', { name: 'Workflow' })).toHaveAttribute(
        'href',
        '/app/workflows/custom-wf-1'
      );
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

    describe('when the user can create workflows', () => {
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
