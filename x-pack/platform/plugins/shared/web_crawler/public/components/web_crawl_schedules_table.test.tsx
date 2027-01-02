/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import type { WebCrawlSchedule } from '../../common/types';
import { createWebCrawlSchedule, renderWithWebCrawlerContext } from '../test_utils';
import type { WebCrawlSchedulesTableProps } from './web_crawl_schedules_table';
import { WebCrawlSchedulesTable } from './web_crawl_schedules_table';

describe('WebCrawlSchedulesTable', () => {
  const onEdit = jest.fn();
  const onRun = jest.fn();
  const onToggleEnabled = jest.fn();
  const onDelete = jest.fn();
  const getIndexUrl = jest.fn();

  const renderTable = (
    schedules: WebCrawlSchedule[],
    props: Partial<WebCrawlSchedulesTableProps> = {}
  ) =>
    renderWithWebCrawlerContext(
      <WebCrawlSchedulesTable
        schedules={schedules}
        isLoading={false}
        isActing={false}
        canEdit
        canRun
        canDelete
        runningIndexNames={new Set()}
        getIndexUrl={getIndexUrl}
        onEdit={onEdit}
        onRun={onRun}
        onToggleEnabled={onToggleEnabled}
        onDelete={onDelete}
        {...props}
      />
    );

  const openActionsMenu = () => {
    const toggle = screen.queryByTestId('euiCollapsedItemActionsButton');
    if (toggle) {
      fireEvent.click(toggle);
    }
  };

  beforeEach(() => {
    jest.clearAllMocks();
    getIndexUrl.mockImplementation((indexName: string) => `/app/indices/${indexName}`);
  });

  it('disables running a schedule while a crawl into its index is running', () => {
    const schedule = createWebCrawlSchedule({ enabled: true });
    renderTable([schedule], { runningIndexNames: new Set([schedule.indexName]) });

    expect(screen.getByTestId('webCrawlSchedulesRun')).toHaveAttribute('aria-disabled', 'true');
  });

  it('hides the actions the user may not take', () => {
    renderTable([createWebCrawlSchedule()], { canEdit: false, canDelete: false });

    expect(screen.getByTestId('webCrawlSchedulesRun')).toBeInTheDocument();
    expect(screen.queryByTestId('webCrawlSchedulesEdit')).not.toBeInTheDocument();
    openActionsMenu();
    expect(screen.queryByTestId('webCrawlSchedulesToggle')).not.toBeInTheDocument();
    expect(screen.queryByTestId('webCrawlSchedulesDelete')).not.toBeInTheDocument();
  });

  it('renders schedule details and wires edit, run, toggle, and delete actions', async () => {
    const schedule = createWebCrawlSchedule({
      every: 6,
      unit: 'h',
      enabled: true,
      seedUrls: ['https://example.com/blog'],
    });
    renderTable([schedule]);

    const row = screen.getAllByRole('row')[1];
    expect(row).toHaveTextContent('Every 6 hours');
    expect(row).toHaveTextContent('Enabled');
    expect(within(row).getByTestId('webCrawlSchedulesMoreStartUrls')).toHaveTextContent(
      'and 1 more start URL'
    );

    fireEvent.click(screen.getByTestId('webCrawlSchedulesEdit'));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit.mock.calls[0][0]).toEqual(schedule);

    fireEvent.click(screen.getByTestId('webCrawlSchedulesRun'));
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(onRun.mock.calls[0][0]).toEqual(schedule);

    openActionsMenu();
    fireEvent.click(await screen.findByTestId('webCrawlSchedulesToggle'));
    expect(onToggleEnabled).toHaveBeenCalledTimes(1);
    expect(onToggleEnabled.mock.calls[0][0]).toEqual(schedule);

    openActionsMenu();
    fireEvent.click(await screen.findByTestId('webCrawlSchedulesDelete'));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete.mock.calls[0][0]).toEqual(schedule);
  });

  it('disables Run now for a disabled schedule', () => {
    const schedule = createWebCrawlSchedule({ enabled: false, every: 1, unit: 'd' });
    renderTable([schedule]);

    const row = screen.getAllByRole('row')[1];
    expect(row).toHaveTextContent('Every 1 day');
    expect(row).toHaveTextContent('Disabled');
    expect(screen.getByTestId('webCrawlSchedulesRun')).toHaveAttribute('aria-disabled', 'true');
  });
});
