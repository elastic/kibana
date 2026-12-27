/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { createWebCrawl, createWebCrawlSchedule, renderWithWebCrawlerContext } from '../test_utils';
import { WebCrawlScheduleFlyout } from './web_crawl_schedule_flyout';

describe('WebCrawlScheduleFlyout', () => {
  const onCreate = jest.fn();
  const onUpdate = jest.fn();
  const onClose = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('creates a schedule from a crawl with the chosen interval, unit, and enabled state', () => {
    const crawl = createWebCrawl({
      url: 'https://example.com/',
      indexName: 'docs',
      inferenceId: '.jina-reader',
      maxDepth: 3,
      maxDocuments: 100,
      includePaths: ['/docs'],
      excludePaths: ['/private'],
      seedUrls: ['https://example.com/start'],
      sitemapUrls: ['https://example.com/sitemap.xml'],
      fileExtensions: ['pdf'],
    });

    renderWithWebCrawlerContext(
      <WebCrawlScheduleFlyout
        target={{ mode: 'create', crawl }}
        isSaving={false}
        onCreate={onCreate}
        onUpdate={onUpdate}
        onClose={onClose}
      />
    );

    fireEvent.change(screen.getByTestId('webCrawlScheduleEvery'), { target: { value: '6' } });
    fireEvent.change(screen.getByTestId('webCrawlScheduleUnit'), { target: { value: 'h' } });
    fireEvent.click(screen.getByTestId('webCrawlScheduleEnabled'));
    fireEvent.click(screen.getByTestId('webCrawlScheduleConfirm'));

    expect(onCreate).toHaveBeenCalledWith({
      url: 'https://example.com/',
      indexName: 'docs',
      inferenceId: '.jina-reader',
      maxDepth: 3,
      maxDocuments: 100,
      includePaths: ['/docs'],
      excludePaths: ['/private'],
      seedUrls: ['https://example.com/start'],
      sitemapUrls: ['https://example.com/sitemap.xml'],
      fileExtensions: ['pdf'],
      every: 6,
      unit: 'h',
      enabled: false,
    });
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('edits an existing schedule and sends expectedVersion', () => {
    const schedule = createWebCrawlSchedule({
      id: 'sched-1',
      every: 2,
      unit: 'd',
      enabled: true,
      version: 5,
    });

    renderWithWebCrawlerContext(
      <WebCrawlScheduleFlyout
        target={{ mode: 'edit', schedule }}
        isSaving={false}
        onCreate={onCreate}
        onUpdate={onUpdate}
        onClose={onClose}
      />
    );

    fireEvent.change(screen.getByTestId('webCrawlScheduleEvery'), { target: { value: '12' } });
    fireEvent.change(screen.getByTestId('webCrawlScheduleUnit'), { target: { value: 'h' } });
    fireEvent.click(screen.getByTestId('webCrawlScheduleConfirm'));

    expect(onUpdate).toHaveBeenCalledWith('sched-1', {
      url: schedule.url,
      indexName: schedule.indexName,
      inferenceId: schedule.inferenceId,
      maxDepth: schedule.maxDepth,
      maxDocuments: schedule.maxDocuments,
      includePaths: schedule.includePaths,
      excludePaths: schedule.excludePaths,
      seedUrls: schedule.seedUrls,
      sitemapUrls: schedule.sitemapUrls,
      fileExtensions: schedule.fileExtensions,
      every: 12,
      unit: 'h',
      enabled: true,
      expectedVersion: 5,
    });
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('disables submit for out-of-range intervals and displays server errors', () => {
    renderWithWebCrawlerContext(
      <WebCrawlScheduleFlyout
        target={{ mode: 'create', crawl: createWebCrawl() }}
        isSaving={false}
        errorMessage="Missing write privilege"
        onCreate={onCreate}
        onUpdate={onUpdate}
        onClose={onClose}
      />
    );

    expect(screen.getByTestId('webCrawlScheduleSaveError')).toHaveTextContent(
      'Missing write privilege'
    );

    fireEvent.change(screen.getByTestId('webCrawlScheduleEvery'), { target: { value: '0' } });
    expect(screen.getByTestId('webCrawlScheduleConfirm')).toBeDisabled();
  });
});
