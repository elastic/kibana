/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import {
  WEB_CRAWL_DEFAULT_MAX_DEPTH,
  WEB_CRAWL_DEFAULT_MAX_DOCUMENTS,
  WEB_CRAWL_MAX_DEPTH_LIMIT,
  WEB_CRAWL_MAX_DOCUMENTS_LIMIT,
} from '../../common/constants';
import { renderWithWebCrawlerContext } from '../test_utils';
import { WebCrawlForm } from './web_crawl_form';
import { INVALID_PATHS_MESSAGE } from './web_crawl_path_rules';

const INVALID_URL_MESSAGE = 'Enter a valid URL, such as example.com';
const INVALID_LIMIT_MESSAGES: Record<string, string> = {
  MaxDepth: `Enter a whole number from 0 to ${WEB_CRAWL_MAX_DEPTH_LIMIT}.`,
  MaxDocuments: `Enter a whole number from 1 to ${WEB_CRAWL_MAX_DOCUMENTS_LIMIT}.`,
};
const SERVER_ERROR = 'example.com is already being crawled';

describe('WebCrawlForm', () => {
  const onSubmit = jest.fn();

  const renderForm = (props: Partial<React.ComponentProps<typeof WebCrawlForm>> = {}) =>
    renderWithWebCrawlerContext(
      <WebCrawlForm
        onSubmit={onSubmit}
        isStarting={false}
        inferenceEndpoints={[{ inferenceId: '.jina-reader', service: 'elastic' }]}
        {...props}
      />
    );

  const getInput = (testSubj: string) => screen.getByTestId(`webCrawl${testSubj}`);
  const type = (testSubj: string, value: string) =>
    fireEvent.change(getInput(testSubj), { target: { value } });
  const submit = () => fireEvent.click(getInput('Submit'));
  const submitUrl = (url = 'https://example.com') => {
    type('Url', url);
    submit();
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    ['there is no inference endpoint', []],
    ['the inference endpoints are not known', undefined],
  ])('cannot start a crawl while %s', (_, inferenceEndpoints) => {
    renderForm({ inferenceEndpoints });
    type('Url', 'https://example.com');

    expect(getInput('Submit')).toBeDisabled();
    fireEvent.submit(getInput('Url'));

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('asks for the default inference endpoint until another is chosen', () => {
    renderForm({
      inferenceEndpoints: [
        { inferenceId: '.jina-reader', service: 'elastic' },
        { inferenceId: 'custom-jina', service: 'jinaai' },
      ],
    });
    type('Url', 'https://example.com');

    expect(getInput('Submit')).toBeEnabled();
    fireEvent.submit(getInput('Url'));
    expect(onSubmit.mock.calls[0][0].inferenceId).toBe('.jina-reader');

    type('InferenceEndpoint', 'custom-jina');
    fireEvent.submit(getInput('Url'));

    expect(onSubmit.mock.calls[1][0].inferenceId).toBe('custom-jina');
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
      inferenceId: '.jina-reader',
      seedUrls: [],
      sitemapUrls: [],
      fileExtensions: [],
    });
  });

  it('hands everything the user entered to the caller, trimmed and as lists, and keeps it', () => {
    renderForm();
    type('MaxDepth', '0');
    type('MaxDocuments', '40');
    type('IncludePaths', '  /docs,/blog   /guide,, /docs ,');
    type('ExcludePaths', '/docs/archive');
    const indexSearch = within(getInput('IndexName')).getByRole('combobox');
    fireEvent.change(indexSearch, { target: { value: '  web-crawl_docs.v2 \t' } });
    fireEvent.blur(indexSearch);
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
      inferenceId: '.jina-reader',
      seedUrls: ['https://a.example/x,y', 'https://b.example/?ids=1,2'],
      sitemapUrls: ['https://example.com/sitemap,1.xml'],
      fileExtensions: [],
    });
    expect(getInput('Url')).toHaveValue(' https://example.com/docs ');
    expect(getInput('IncludePaths')).toHaveValue('  /docs,/blog   /guide,, /docs ,');
    // Valid targets stay tucked away.
    expect(getInput('IndexName')).not.toBeVisible();
  });

  it('adds https:// to a URL without a scheme', () => {
    renderForm();

    submitUrl(' example.com/docs ');

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://example.com/docs',
        indexName: 'web-crawl-example.com',
      })
    );
  });

  it('warns about the mappings of an index that already exists', () => {
    renderForm({ existingIndices: ['web-crawl-example.com'] });

    type('Url', 'example.org');
    expect(screen.queryByTestId('webCrawlExistingIndexWarning')).not.toBeInTheDocument();

    type('Url', 'example.com');
    expect(screen.getByTestId('webCrawlExistingIndexWarning')).toBeInTheDocument();
  });

  it.each(['not a url', '   ', 'file:///etc/hosts'])(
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

  it("shows every field's problem under that field, next to the server's answer", () => {
    renderForm({ errorMessage: SERVER_ERROR });
    type('MaxDepth', String(WEB_CRAWL_MAX_DEPTH_LIMIT + 1));
    type('MaxDocuments', '0');
    type('IncludePaths', 'docs');
    type('ExcludePaths', 'tags');

    submitUrl('not a url');

    expect(screen.getAllByText(INVALID_URL_MESSAGE)).toHaveLength(1);
    expect(screen.getAllByText(INVALID_LIMIT_MESSAGES.MaxDepth)).toHaveLength(1);
    expect(screen.getAllByText(INVALID_LIMIT_MESSAGES.MaxDocuments)).toHaveLength(1);
    expect(screen.getAllByText(INVALID_PATHS_MESSAGE)).toHaveLength(2);
    for (const testSubj of ['Url', 'MaxDepth', 'MaxDocuments', 'IncludePaths', 'ExcludePaths']) {
      expect(getInput(testSubj)).toHaveAttribute('aria-describedby');
    }
    expect(screen.getByTestId('webCrawlStartError')).toHaveTextContent(SERVER_ERROR);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
