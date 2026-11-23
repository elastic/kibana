/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { createWebCrawl, renderWithWebCrawlerContext } from '../test_utils';
import { INVALID_PATHS_MESSAGE } from './web_crawl_path_rules';
import { WebCrawlScheduleModal } from './web_crawl_schedule_modal';

const INVALID_EVERY_MESSAGE = 'Enter a whole number from 1 to 365.';
const SERVER_ERROR = 'Invalid workflow yaml';
const INVALID_URL_MESSAGE = 'Enter a URL that starts with http:// or https://';
const INVALID_INDEX_NAME_MESSAGE =
  'Enter a valid Elasticsearch index name: lowercase, without spaces or special characters, not starting with a dot, hyphen, underscore or plus, and at most 255 bytes.';
const INVALID_URLS_MESSAGE = 'Enter up to 20 URLs that start with http:// or https://';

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
  const getUnitSelect = () => screen.getByTestId('webCrawlScheduleUnit');
  const getConfirmButton = () => screen.getByTestId('confirmModalConfirmButton');
  const setEvery = (value: string) => fireEvent.change(getEveryInput(), { target: { value } });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('describes the crawl it schedules and defaults to every day', () => {
    renderModal();

    expect(
      screen.getByRole('alertdialog', { name: 'Schedule a recurring crawl' })
    ).toBeInTheDocument();
    expect(screen.getByTestId('webCrawlScheduleModal')).toHaveTextContent(
      'Creates a workflow that crawls https://example.com/docs again on this interval, into the same index and with the same options. Change or pause it in Workflows.'
    );
    expect(screen.getByRole('spinbutton', { name: 'Crawl every' })).toBe(getEveryInput());
    expect(screen.getByRole('combobox', { name: 'Interval unit' })).toBe(getUnitSelect());
    expect(getEveryInput()).toHaveValue(1);
    expect(getUnitSelect()).toHaveValue('d');
    expect(
      Array.from(getUnitSelect().querySelectorAll('option')).map(({ value, textContent }) => [
        value,
        textContent,
      ])
    ).toEqual([
      ['h', 'hours'],
      ['d', 'days'],
    ]);
    expect(getConfirmButton()).toHaveTextContent('Create workflow');
    for (const testSubj of [
      'webCrawlScheduleUrl',
      'webCrawlScheduleMaxDepth',
      'webCrawlScheduleMaxDocuments',
      'webCrawlIncludePaths',
      'webCrawlExcludePaths',
      'webCrawlTargets',
    ]) {
      expect(screen.queryByTestId(testSubj)).not.toBeInTheDocument();
    }
  });

  it('explains that nothing can be scheduled, and cannot be confirmed, while there is no inference endpoint', () => {
    renderModal({ inferenceEndpoints: [] });

    expect(screen.getByTestId('webCrawlNoEndpoint')).toHaveTextContent(
      'No inference endpoint can read web pages yet'
    );
    expect(getConfirmButton()).toBeDisabled();
  });

  it('shows no warning when there is an inference endpoint, or while they are not known', () => {
    const { unmount } = renderModal();
    expect(screen.queryByTestId('webCrawlNoEndpoint')).not.toBeInTheDocument();
    expect(getConfirmButton()).toBeEnabled();
    unmount();

    renderModal({ inferenceEndpoints: [{ inferenceId: '.jina-reader', service: 'elastic' }] });
    expect(screen.queryByTestId('webCrawlNoEndpoint')).not.toBeInTheDocument();
    expect(getConfirmButton()).toBeEnabled();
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
      seedUrls: [],
      sitemapUrls: [],
      fileExtensions: [],
      every: 1,
      unit: 'd',
    });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("repeats the crawl's index, start URLs and sitemap URLs as stored, without validating them", () => {
    const stored = {
      indexName: '.Legacy_Index',
      seedUrls: [
        'https://example.com/x,y',
        ...Array.from({ length: 20 }, (_, index) => `https://example.com/p${index}`),
      ],
      sitemapUrls: ['https://example.com/sitemap,1.xml', 'not-a-url'],
      fileExtensions: [],
    };
    renderModal({ crawl: { ...crawl, ...stored } });
    setEvery('12');
    fireEvent.change(getUnitSelect(), { target: { value: 'h' } });

    expect(getConfirmButton()).toBeEnabled();
    fireEvent.click(getConfirmButton());

    expect(onConfirm).toHaveBeenCalledWith({
      url: 'https://example.com/docs',
      maxDepth: 4,
      maxDocuments: 120,
      includePaths: [],
      excludePaths: [],
      ...stored,
      every: 12,
      unit: 'h',
    });
  });

  it.each(['1', '365'])('accepts the boundary interval %p', (value) => {
    renderModal();

    setEvery(value);

    expect(screen.queryByText(INVALID_EVERY_MESSAGE)).not.toBeInTheDocument();
    fireEvent.click(getConfirmButton());

    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ every: Number(value) }));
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

  it('cannot be confirmed twice while the workflow is being created', () => {
    renderModal({ isCreating: true });

    expect(getConfirmButton()).toBeDisabled();
    fireEvent.click(getConfirmButton());

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('cancels from the cancel button and from the close button', () => {
    renderModal();

    fireEvent.click(screen.getByTestId('confirmModalCancelButton'));
    fireEvent.click(screen.getByLabelText('Closes this modal window'));

    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  describe('without a crawl to repeat', () => {
    const renderNewModal = () =>
      renderWithWebCrawlerContext(
        <WebCrawlScheduleModal isCreating={false} onConfirm={onConfirm} onCancel={onCancel} />
      );

    const getUrlInput = () => screen.getByTestId('webCrawlScheduleUrl');
    const setValue = (testSubj: string, value: string) =>
      fireEvent.change(screen.getByTestId(testSubj), { target: { value } });
    const setUrl = (value: string) => setValue('webCrawlScheduleUrl', value);

    it('asks for the website, limits, paths and targets, with the defaults', () => {
      renderNewModal();

      expect(screen.getByTestId('webCrawlScheduleModal')).toHaveTextContent(
        'Creates a workflow that crawls a website on this interval'
      );
      expect(screen.getByText('Website')).toBeInTheDocument();
      expect(getUrlInput()).toHaveValue('');
      expect(screen.getByTestId('webCrawlScheduleMaxDepth')).toHaveValue(2);
      expect(screen.getByTestId('webCrawlScheduleMaxDocuments')).toHaveValue(500);
      for (const testSubj of [
        'webCrawlIncludePaths',
        'webCrawlExcludePaths',
        'webCrawlIndexName',
        'webCrawlSeedUrls',
        'webCrawlSitemapUrls',
      ]) {
        expect(screen.getByTestId(testSubj)).toHaveValue('');
        expect(screen.getByTestId(testSubj)).not.toBeInvalid();
      }
    });

    it('cannot be confirmed until the website is a crawlable URL', () => {
      renderNewModal();

      expect(getConfirmButton()).toBeDisabled();
      expect(screen.queryByText(INVALID_URL_MESSAGE)).not.toBeInTheDocument();

      setUrl('ftp://example.com');
      fireEvent.blur(getUrlInput());

      expect(getConfirmButton()).toBeDisabled();
      expect(screen.getByText(INVALID_URL_MESSAGE)).toBeInTheDocument();

      setUrl('https://example.com');

      expect(getConfirmButton()).toBeEnabled();
      expect(screen.queryByText(INVALID_URL_MESSAGE)).not.toBeInTheDocument();
    });

    it('confirms with the index named after the site and no rules or extra URLs when they are untouched', () => {
      renderNewModal();
      setUrl('https://example.com');

      fireEvent.click(getConfirmButton());

      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(onConfirm).toHaveBeenCalledWith({
        url: 'https://example.com',
        maxDepth: 2,
        maxDocuments: 500,
        includePaths: [],
        excludePaths: [],
        indexName: 'web-crawl-example.com',
        seedUrls: [],
        sitemapUrls: [],
        fileExtensions: [],
        every: 1,
        unit: 'd',
      });
    });

    it('confirms with everything the user entered, trimmed and without duplicates', () => {
      renderNewModal();

      setUrl('  https://example.com/blog  ');
      setValue('webCrawlScheduleMaxDepth', '0');
      setValue('webCrawlScheduleMaxDocuments', '25');
      setValue('webCrawlIncludePaths', ' /docs,/blog   /docs,, ');
      setValue('webCrawlExcludePaths', '/tags\t/search , /tags');
      setValue('webCrawlIndexName', '  docs ');
      setValue(
        'webCrawlSeedUrls',
        ' https://example.com/blog,https://docs.example.com   https://example.com/blog'
      );
      setValue(
        'webCrawlSitemapUrls',
        'https://example.com/sitemap-docs.xml , https://example.com/x,y.xml'
      );
      setEvery('6');
      fireEvent.change(getUnitSelect(), { target: { value: 'h' } });
      fireEvent.click(getConfirmButton());

      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(onConfirm).toHaveBeenCalledWith({
        url: 'https://example.com/blog',
        maxDepth: 0,
        maxDocuments: 25,
        includePaths: ['/docs', '/blog'],
        excludePaths: ['/tags', '/search'],
        indexName: 'docs',
        seedUrls: ['https://example.com/blog', 'https://docs.example.com'],
        sitemapUrls: ['https://example.com/sitemap-docs.xml', 'https://example.com/x,y.xml'],
        fileExtensions: [],
        every: 6,
        unit: 'h',
      });
    });

    it.each([
      ['webCrawlScheduleMaxDepth', '6', 'Enter a whole number from 0 to 5.'],
      ['webCrawlScheduleMaxDocuments', '0', 'Enter a whole number from 1 to 1000.'],
      ['webCrawlScheduleMaxDocuments', '', 'Enter a whole number from 1 to 1000.'],
      ['webCrawlIncludePaths', 'docs', INVALID_PATHS_MESSAGE],
      ['webCrawlExcludePaths', '/docs, tags', INVALID_PATHS_MESSAGE],
      ['webCrawlIndexName', 'Docs', INVALID_INDEX_NAME_MESSAGE],
      ['webCrawlSeedUrls', 'docs.example.com', INVALID_URLS_MESSAGE],
      ['webCrawlSitemapUrls', 'file:///sitemap.xml', INVALID_URLS_MESSAGE],
    ])('cannot be confirmed with %s set to %p', (testSubj, value, message) => {
      renderNewModal();
      setUrl('https://example.com');
      expect(getConfirmButton()).toBeEnabled();

      setValue(testSubj, value);

      expect(screen.getAllByText(message)).toHaveLength(1);
      expect(screen.getByTestId(testSubj)).toBeInvalid();
      expect(getConfirmButton()).toBeDisabled();
      fireEvent.click(getConfirmButton());
      expect(onConfirm).not.toHaveBeenCalled();
    });

    it('shows the path error once when both lists are invalid, until they are corrected', () => {
      renderNewModal();
      setUrl('https://example.com');

      setValue('webCrawlIncludePaths', 'docs');
      setValue('webCrawlExcludePaths', 'tags');

      expect(screen.getAllByText(INVALID_PATHS_MESSAGE)).toHaveLength(1);
      expect(getConfirmButton()).toBeDisabled();

      setValue('webCrawlIncludePaths', '/docs');
      setValue('webCrawlExcludePaths', '/tags');

      expect(screen.queryByText(INVALID_PATHS_MESSAGE)).not.toBeInTheDocument();
      expect(getConfirmButton()).toBeEnabled();
    });
  });
});
