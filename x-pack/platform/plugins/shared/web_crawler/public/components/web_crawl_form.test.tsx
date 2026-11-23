/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen } from '@testing-library/react';
import {
  WEB_CRAWL_DEFAULT_MAX_DEPTH,
  WEB_CRAWL_DEFAULT_MAX_DOCUMENTS,
  WEB_CRAWL_MAX_DEPTH_LIMIT,
  WEB_CRAWL_MAX_DOCUMENTS_LIMIT,
} from '../../common/constants';
import { renderWithWebCrawlerContext } from '../test_utils';
import { WebCrawlForm } from './web_crawl_form';
import { INVALID_PATHS_MESSAGE } from './web_crawl_path_rules';

const INVALID_URL_MESSAGE = 'Enter a URL that starts with http:// or https://';
const INVALID_LIMITS_MESSAGE = `Max depth must be a whole number from 0 to ${WEB_CRAWL_MAX_DEPTH_LIMIT}, and max pages from 1 to ${WEB_CRAWL_MAX_DOCUMENTS_LIMIT}.`;
const INVALID_INDEX_NAME_MESSAGE =
  'Enter a valid Elasticsearch index name: lowercase, without spaces or special characters, not starting with a dot, hyphen, underscore or plus, and at most 255 bytes.';
const INVALID_URLS_MESSAGE = 'Enter up to 20 URLs that start with http:// or https://';
const SERVER_ERROR = 'example.com is already being crawled';

describe('WebCrawlForm', () => {
  const onSubmit = jest.fn();

  const renderForm = (props: Partial<React.ComponentProps<typeof WebCrawlForm>> = {}) =>
    renderWithWebCrawlerContext(<WebCrawlForm onSubmit={onSubmit} isStarting={false} {...props} />);

  const getInput = (testSubj: string) => screen.getByTestId(`webCrawl${testSubj}`);
  const type = (testSubj: string, value: string) =>
    fireEvent.change(getInput(testSubj), { target: { value } });
  const submit = () => fireEvent.click(getInput('Submit'));
  const submitUrl = (url = 'https://example.com') => {
    type('Url', url);
    submit();
  };
  const ALL_INPUTS = [
    'Url',
    'MaxDepth',
    'MaxDocuments',
    'IncludePaths',
    'ExcludePaths',
    'IndexName',
    'SeedUrls',
    'SitemapUrls',
  ];

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('starts out enabled and valid, with the default limits and its targets tucked away', () => {
    renderForm();

    expect(screen.getByRole('textbox', { name: 'Crawl a website' })).toBe(getInput('Url'));
    expect(
      screen.getByRole('spinbutton', {
        name: `Maximum number of links away from the URL, 0 to ${WEB_CRAWL_MAX_DEPTH_LIMIT}`,
      })
    ).toBe(getInput('MaxDepth'));
    expect(
      screen.getByRole('spinbutton', {
        name: `Maximum number of pages to index, 1 to ${WEB_CRAWL_MAX_DOCUMENTS_LIMIT}`,
      })
    ).toBe(getInput('MaxDocuments'));
    expect(getInput('MaxDepth')).toHaveValue(WEB_CRAWL_DEFAULT_MAX_DEPTH);
    expect(getInput('MaxDocuments')).toHaveValue(WEB_CRAWL_DEFAULT_MAX_DOCUMENTS);
    for (const testSubj of ALL_INPUTS) {
      expect(getInput(testSubj)).toBeEnabled();
      expect(getInput(testSubj)).not.toHaveAttribute('aria-invalid', 'true');
    }
    expect(getInput('IndexName')).not.toBeVisible();
    expect(getInput('Submit')).toBeEnabled();
    expect(getInput('Submit')).toHaveAttribute('data-telemetry-id', 'webCrawler-webCrawl-start');
  });

  it('cannot start a crawl while there is no inference endpoint', () => {
    renderForm({ inferenceEndpoints: [] });
    type('Url', 'https://example.com');

    expect(getInput('Submit')).toBeDisabled();
    fireEvent.submit(getInput('Url'));

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('asks for the inference endpoint only when one is chosen', () => {
    renderForm({
      inferenceEndpoints: [
        { inferenceId: '.jina-reader', service: 'elastic' },
        { inferenceId: 'custom-jina', service: 'jinaai' },
      ],
    });
    type('Url', 'https://example.com');

    expect(getInput('Submit')).toBeEnabled();
    fireEvent.submit(getInput('Url'));
    expect(onSubmit.mock.calls[0][0].inferenceId).toBeUndefined();

    type('InferenceEndpoint', 'custom-jina');
    fireEvent.submit(getInput('Url'));

    expect(onSubmit.mock.calls[1][0].inferenceId).toBe('custom-jina');
  });

  it('disables every control while a crawl is starting', () => {
    renderForm({ isStarting: true });

    for (const testSubj of [...ALL_INPUTS, 'Submit']) {
      expect(getInput(testSubj)).toBeDisabled();
    }
  });

  it('hands the URL with the default limits, the index named after the site and no rules or extra URLs to the caller', () => {
    renderForm();
    type('Url', 'http://example.com');

    fireEvent.submit(getInput('Url'));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      url: 'http://example.com',
      maxDepth: WEB_CRAWL_DEFAULT_MAX_DEPTH,
      maxDocuments: WEB_CRAWL_DEFAULT_MAX_DOCUMENTS,
      includePaths: [],
      excludePaths: [],
      indexName: 'web-crawl-example.com',
      seedUrls: [],
      sitemapUrls: [],
      fileExtensions: [],
    });
  });

  it('fills in the index name from the URL until the user types one, and does not ask for one', () => {
    renderForm();

    type('Url', 'https://www.docs.example.com/guide');
    expect(getInput('IndexName')).toHaveValue('web-crawl-docs.example.com');

    type('Url', 'https://blog.example.com');
    expect(getInput('IndexName')).toHaveValue('web-crawl-blog.example.com');

    type('IndexName', '');
    type('Url', 'https://shop.example.com');
    expect(getInput('IndexName')).toHaveValue('');

    submit();

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].indexName).toBeUndefined();
  });

  it('asks for another index name when the one named after the site is too long', () => {
    const label = 'a'.repeat(62);
    renderForm();

    submitUrl(`https://${label}.${label}.${label}.${label}`);

    expect(getInput('IndexName')).toBeInvalid();
    expect(screen.getByText(INVALID_INDEX_NAME_MESSAGE)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    type('IndexName', 'long-site');
    submit();

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ indexName: 'long-site' }));
  });

  it('hands everything the user entered to the caller, trimmed and as lists, and keeps it', () => {
    renderForm();
    type('MaxDepth', '0');
    type('MaxDocuments', '40');
    type('IncludePaths', '  /docs,/blog   /guide,, /docs ,');
    type('ExcludePaths', '/docs/archive');
    type('IndexName', '  web-crawl_docs.v2 \t');
    type('SeedUrls', 'https://a.example/x,y\nhttps://b.example/?ids=1,2\nhttps://a.example/x,y');
    type('SitemapUrls', 'https://example.com/sitemap,1.xml');

    submitUrl(' https://example.com/docs ');

    expect(onSubmit).toHaveBeenCalledWith({
      url: 'https://example.com/docs',
      maxDepth: 0,
      maxDocuments: 40,
      includePaths: ['/docs', '/blog', '/guide'],
      excludePaths: ['/docs/archive'],
      indexName: 'web-crawl_docs.v2',
      seedUrls: ['https://a.example/x,y', 'https://b.example/?ids=1,2'],
      sitemapUrls: ['https://example.com/sitemap,1.xml'],
      fileExtensions: [],
    });
    expect(getInput('Url')).toHaveValue(' https://example.com/docs ');
    expect(getInput('IncludePaths')).toHaveValue('  /docs,/blog   /guide,, /docs ,');
    // Valid targets stay tucked away.
    expect(getInput('IndexName')).not.toBeVisible();
  });

  it.each(['not a url', '   ', 'example.com', 'file:///etc/hosts'])(
    'rejects a URL of %p without submitting, until it is edited',
    (url) => {
      renderForm();

      submitUrl(url);

      expect(screen.getByText(INVALID_URL_MESSAGE)).toBeInTheDocument();
      expect(getInput('Url')).toBeInvalid();
      expect(onSubmit).not.toHaveBeenCalled();

      type('Url', 'https://example.com');

      expect(screen.queryByText(INVALID_URL_MESSAGE)).not.toBeInTheDocument();
      expect(getInput('Url')).not.toBeInvalid();
    }
  );

  it('accepts the highest limits the server does', () => {
    renderForm();
    type('MaxDepth', String(WEB_CRAWL_MAX_DEPTH_LIMIT));
    type('MaxDocuments', String(WEB_CRAWL_MAX_DOCUMENTS_LIMIT));

    submitUrl();

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        maxDepth: WEB_CRAWL_MAX_DEPTH_LIMIT,
        maxDocuments: WEB_CRAWL_MAX_DOCUMENTS_LIMIT,
      })
    );
  });

  it.each([
    ['MaxDepth', '-1', 'MaxDocuments'],
    ['MaxDepth', String(WEB_CRAWL_MAX_DEPTH_LIMIT + 1), 'MaxDocuments'],
    ['MaxDepth', '1.5', 'MaxDocuments'],
    ['MaxDepth', '', 'MaxDocuments'],
    ['MaxDocuments', '0', 'MaxDepth'],
    ['MaxDocuments', String(WEB_CRAWL_MAX_DOCUMENTS_LIMIT + 1), 'MaxDepth'],
    ['MaxDocuments', '', 'MaxDepth'],
  ])(
    'marks only %s invalid when set to %p and does not submit until it is corrected',
    (testSubj, value, otherSubj) => {
      renderForm();
      type(testSubj, value);

      submitUrl();

      expect(getInput(testSubj)).toHaveAttribute('aria-invalid', 'true');
      expect(getInput(otherSubj)).not.toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByText(INVALID_LIMITS_MESSAGE)).toBeInTheDocument();
      expect(onSubmit).not.toHaveBeenCalled();

      type(testSubj, '1');
      submit();

      expect(screen.queryByText(INVALID_LIMITS_MESSAGE)).not.toBeInTheDocument();
      expect(onSubmit).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    ['IncludePaths', 'ExcludePaths', 'includePaths'],
    ['ExcludePaths', 'IncludePaths', 'excludePaths'],
  ])(
    'marks only %s invalid and does not submit until its paths are corrected',
    (testSubj, otherSubj, key) => {
      renderForm();

      type(testSubj, '/docs, blog');
      submitUrl();

      expect(screen.getByText(INVALID_PATHS_MESSAGE)).toBeInTheDocument();
      expect(getInput(testSubj)).toBeInvalid();
      expect(getInput(otherSubj)).not.toBeInvalid();
      expect(onSubmit).not.toHaveBeenCalled();

      type(testSubj, '/docs, /blog');
      submit();

      expect(screen.queryByText(INVALID_PATHS_MESSAGE)).not.toBeInTheDocument();
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ [key]: ['/docs', '/blog'] }));
    }
  );

  it.each([
    ['IndexName', 'Docs', 'docs', INVALID_INDEX_NAME_MESSAGE],
    ['SeedUrls', 'docs.example.com', 'https://docs.example.com', INVALID_URLS_MESSAGE],
    ['SitemapUrls', 'ftp://a.example/sitemap.xml', '', INVALID_URLS_MESSAGE],
  ])(
    'brings an invalid %s into view and does not submit until it is corrected',
    (testSubj, invalidValue, validValue, message) => {
      renderForm();
      expect(getInput(testSubj)).not.toBeVisible();

      type(testSubj, invalidValue);
      submitUrl();

      expect(getInput(testSubj)).toBeVisible();
      expect(getInput(testSubj)).toBeInvalid();
      expect(screen.getAllByText(message)).toHaveLength(1);
      expect(screen.getByText(message)).toBeVisible();
      expect(getInput('Url')).not.toBeInvalid();
      expect(onSubmit).not.toHaveBeenCalled();

      type(testSubj, validValue);
      submit();

      expect(screen.queryByText(message)).not.toBeInTheDocument();
      expect(onSubmit).toHaveBeenCalledTimes(1);
    }
  );

  it("shows the server's answer to the last submission without marking the URL invalid", () => {
    renderForm({ errorMessage: SERVER_ERROR });

    expect(screen.getByText(SERVER_ERROR)).toBeInTheDocument();
    expect(getInput('Url')).not.toBeInvalid();

    type('IndexName', 'Docs');

    expect(screen.getByText(SERVER_ERROR)).toBeInTheDocument();
    expect(screen.getByText(INVALID_INDEX_NAME_MESSAGE)).toBeVisible();
  });

  it("reports one problem at a time: the URL, then the limits, then the paths, then the server's answer", () => {
    renderForm({ errorMessage: SERVER_ERROR });
    type('MaxDepth', String(WEB_CRAWL_MAX_DEPTH_LIMIT + 1));
    type('ExcludePaths', 'tags');

    submitUrl('not a url');

    expect(screen.getByText(INVALID_URL_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText(INVALID_LIMITS_MESSAGE)).not.toBeInTheDocument();

    type('Url', 'https://example.com');

    expect(screen.getByText(INVALID_LIMITS_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText(INVALID_PATHS_MESSAGE)).not.toBeInTheDocument();

    type('MaxDepth', '2');

    expect(screen.getByText(INVALID_PATHS_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText(SERVER_ERROR)).not.toBeInTheDocument();

    type('ExcludePaths', '/tags');

    expect(screen.getByText(SERVER_ERROR)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
