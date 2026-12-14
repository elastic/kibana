/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { createWebCrawl, renderWithWebCrawlerContext } from '../test_utils';
import { WebCrawlScheduleModal } from './web_crawl_schedule_modal';

const INVALID_EVERY_MESSAGE = 'Enter a whole number from 1 to 365.';
const SERVER_ERROR = 'Invalid workflow yaml';

const crawl = createWebCrawl({
  url: 'https://example.com/docs',
  status: 'completed',
  maxDepth: 4,
  maxDocuments: 120,
});

describe('WebCrawlScheduleModal', () => {
  const onConfirm = jest.fn();
  const onCancel = jest.fn();

  const renderModal = (props: Partial<React.ComponentProps<typeof WebCrawlScheduleModal>> = {}) =>
    renderWithWebCrawlerContext(
      <WebCrawlScheduleModal
        crawl={crawl}
        isCreating={false}
        onConfirm={onConfirm}
        onCancel={onCancel}
        {...props}
      />
    );

  const getEveryInput = () => screen.getByTestId('webCrawlScheduleEvery');
  const getConfirmButton = () => screen.getByTestId('confirmModalConfirmButton');
  const setEvery = (value: string) => fireEvent.change(getEveryInput(), { target: { value } });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("confirms with the crawl's URL, limits and paths and the default interval", () => {
    renderModal({
      crawl: { ...crawl, includePaths: ['/docs', '/blog'], excludePaths: ['/docs/archive'] },
    });

    fireEvent.click(getConfirmButton());

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith({
      url: 'https://example.com/docs',
      maxDepth: 4,
      maxDocuments: 120,
      includePaths: ['/docs', '/blog'],
      excludePaths: ['/docs/archive'],
      indexName: 'web-crawl-example-com',
      inferenceId: '.jina-reader',
      seedUrls: [],
      sitemapUrls: [],
      fileExtensions: [],
      every: 1,
      unit: 'd',
    });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it.each(['0', '366', '1.5', ''])('rejects an interval of %p until it is corrected', (value) => {
    renderModal();

    setEvery(value);

    expect(screen.getByText(INVALID_EVERY_MESSAGE)).toBeInTheDocument();
    expect(getEveryInput()).toHaveAttribute('aria-invalid', 'true');
    expect(getConfirmButton()).toBeDisabled();
    fireEvent.click(getConfirmButton());
    expect(onConfirm).not.toHaveBeenCalled();

    setEvery('7');

    expect(screen.queryByText(INVALID_EVERY_MESSAGE)).not.toBeInTheDocument();
    expect(getConfirmButton()).toBeEnabled();
  });

  it("shows the server's error, stays confirmable, and prefers a validation error", () => {
    renderModal({ errorMessage: SERVER_ERROR });

    expect(screen.getByText(SERVER_ERROR)).toBeInTheDocument();
    expect(getEveryInput()).not.toHaveAttribute('aria-invalid', 'true');
    expect(getConfirmButton()).toBeEnabled();

    setEvery('999');

    expect(screen.getByText(INVALID_EVERY_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText(SERVER_ERROR)).not.toBeInTheDocument();
  });

  it('cancels from the cancel button and from the close button', () => {
    renderModal();

    fireEvent.click(screen.getByTestId('confirmModalCancelButton'));
    fireEvent.click(screen.getByLabelText('Closes this modal window'));

    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
