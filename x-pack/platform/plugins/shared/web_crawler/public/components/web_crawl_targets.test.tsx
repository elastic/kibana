/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, renderHook, screen, within } from '@testing-library/react';
import {
  WEB_CRAWL_FILE_EXTENSIONS,
  WEB_CRAWL_MAX_SEED_URLS,
  WEB_CRAWL_MAX_SITEMAP_URLS,
} from '../../common/constants';
import { renderWithWebCrawlerContext } from '../test_utils';
import type { CrawlTargetFields } from './web_crawl_targets';
import { WebCrawlTargets, useCrawlTargetFields } from './web_crawl_targets';

const INVALID_INDEX_NAME_MESSAGE =
  'Enter a valid Elasticsearch index name: lowercase, without spaces or special characters, not starting with a dot, hyphen, underscore or plus, and at most 255 bytes.';
const INVALID_URLS_MESSAGE = 'Enter up to 20 URLs that start with http:// or https://';

const createUrls = (count: number) =>
  Array.from({ length: count }, (_, index) => `https://example.com/p${index}`);

const getToggle = () => screen.getByText('More options');
const getIndexNameInput = () => screen.getByTestId('webCrawlIndexName');
const getSeedUrlsInput = () => screen.getByTestId('webCrawlSeedUrls');
const getSitemapUrlsInput = () => screen.getByTestId('webCrawlSitemapUrls');
const getInputs = () => [getIndexNameInput(), getSeedUrlsInput(), getSitemapUrlsInput()];

describe('useCrawlTargetFields', () => {
  const renderFields = (
    initial?: NonNullable<Parameters<typeof useCrawlTargetFields>[0]>['initial'],
    url?: string
  ) =>
    renderHook((props: { url?: string }) => useCrawlTargetFields({ initial, ...props }), {
      initialProps: { url },
    });

  it('starts blank and valid, asking for the default index and no extra URLs', () => {
    const { result } = renderFields();

    expect(result.current).toMatchObject({
      indexName: '',
      seedUrls: '',
      sitemapUrls: '',
      isIndexNameInvalid: false,
      areSeedUrlsInvalid: false,
      areSitemapUrlsInvalid: false,
      isInvalid: false,
    });
    expect(result.current.targets).toEqual({ seedUrls: [], sitemapUrls: [], fileExtensions: [] });
  });

  it('starts from the targets it is given, with one URL per line and their commas intact', () => {
    const targets = {
      indexName: 'docs',
      seedUrls: ['https://a.example/x,y', 'https://b.example/?ids=1,2'],
      sitemapUrls: ['https://a.example/sitemap,1.xml'],
      fileExtensions: ['pdf', 'docx'],
    };

    const { result } = renderFields(targets);

    expect(result.current.indexName).toBe('docs');
    expect(result.current.seedUrls).toBe('https://a.example/x,y\nhttps://b.example/?ids=1,2');
    expect(result.current.sitemapUrls).toBe('https://a.example/sitemap,1.xml');
    expect(result.current.fileExtensions).toEqual(['pdf', 'docx']);
    expect(result.current.isInvalid).toBe(false);
    expect(result.current.targets).toEqual(targets);
  });

  it('asks for the file types that are chosen', () => {
    const { result } = renderFields();

    act(() => result.current.setFileExtensions(['pdf', 'png']));

    expect(result.current.fileExtensions).toEqual(['pdf', 'png']);
    expect(result.current.isInvalid).toBe(false);
    expect(result.current.targets.fileExtensions).toEqual(['pdf', 'png']);
  });

  describe('inference endpoint', () => {
    const inferenceEndpoints = [
      { inferenceId: '.jina-reader', service: 'elastic' },
      { inferenceId: 'custom-jina', service: 'jinaai' },
    ];
    const renderWithEndpoints = (initial?: { inferenceId?: string }) =>
      renderHook(() => useCrawlTargetFields({ initial, inferenceEndpoints }));

    it('shows the default endpoint without asking for it', () => {
      const { result } = renderWithEndpoints();

      expect(result.current.inferenceId).toBe('.jina-reader');
      expect(result.current.inferenceEndpoints).toBe(inferenceEndpoints);
      expect(result.current.targets.inferenceId).toBeUndefined();
    });

    it('asks for the endpoint that is chosen or given', () => {
      const { result } = renderWithEndpoints();

      act(() => result.current.setInferenceId('custom-jina'));

      expect(result.current.inferenceId).toBe('custom-jina');
      expect(result.current.targets.inferenceId).toBe('custom-jina');
      expect(
        renderWithEndpoints({ inferenceId: 'custom-jina' }).result.current.targets.inferenceId
      ).toBe('custom-jina');
    });

    it('has no endpoint to show while there are none', () => {
      const { result } = renderFields();

      expect(result.current.inferenceId).toBe('');
      expect(result.current.inferenceEndpoints).toEqual([]);
    });
  });

  it('validates the targets it is given', () => {
    const { result } = renderFields({
      indexName: 'Docs',
      seedUrls: createUrls(WEB_CRAWL_MAX_SEED_URLS + 1),
      sitemapUrls: ['ftp://a.example/sitemap.xml'],
    });

    expect(result.current).toMatchObject({
      isIndexNameInvalid: true,
      areSeedUrlsInvalid: true,
      areSitemapUrlsInvalid: true,
      isInvalid: true,
    });
  });

  it('suggests the index named after the site of the URL, until an index name is typed', () => {
    const { result, rerender } = renderFields(undefined, ' https://www.example.com/docs ');

    expect(result.current.indexName).toBe('web-crawl-example.com');
    expect(result.current.targets.indexName).toBe('web-crawl-example.com');

    rerender({ url: 'not a url' });
    expect(result.current.indexName).toBe('');
    expect(result.current.targets.indexName).toBeUndefined();

    rerender({ url: 'https://docs.example.org' });
    expect(result.current.indexName).toBe('web-crawl-docs.example.org');

    act(() => result.current.setIndexName(''));
    rerender({ url: 'https://blog.example.org' });

    expect(result.current.indexName).toBe('');
    expect(result.current.isInvalid).toBe(false);
    expect(result.current.targets.indexName).toBeUndefined();
  });

  it('keeps the index name it is given whatever the URL', () => {
    const { result } = renderFields({ indexName: 'docs' }, 'https://example.com');

    expect(result.current.indexName).toBe('docs');
  });

  it('marks a suggested index name that is too long as invalid', () => {
    const label = 'a'.repeat(62);
    const { result } = renderFields(undefined, `https://${label}.${label}.${label}.${label}`);

    expect(result.current.isIndexNameInvalid).toBe(true);
    expect(result.current.isInvalid).toBe(true);
  });

  it('trims the index name, keeping the text as typed, and reads a blank one as the default index', () => {
    const { result } = renderFields();

    act(() => result.current.setIndexName('  docs \t'));

    expect(result.current.indexName).toBe('  docs \t');
    expect(result.current.isInvalid).toBe(false);
    expect(result.current.targets.indexName).toBe('docs');

    act(() => result.current.setIndexName(' \n '));

    expect(result.current.isInvalid).toBe(false);
    expect(result.current.targets).toEqual({ seedUrls: [], sitemapUrls: [], fileExtensions: [] });
  });

  it('rejects an invalid index name, and only that field, until it is corrected', () => {
    const { result } = renderFields();

    act(() => result.current.setIndexName('  My Docs  '));

    expect(result.current).toMatchObject({
      isIndexNameInvalid: true,
      areSeedUrlsInvalid: false,
      areSitemapUrlsInvalid: false,
      isInvalid: true,
    });

    act(() => result.current.setIndexName('docs'));

    expect(result.current.isInvalid).toBe(false);
  });

  describe.each([
    {
      name: 'start URLs',
      list: 'seedUrls' as const,
      setter: 'setSeedUrls' as const,
      invalid: 'areSeedUrlsInvalid' as const,
      otherInvalid: 'areSitemapUrlsInvalid' as const,
      max: WEB_CRAWL_MAX_SEED_URLS,
    },
    {
      name: 'sitemap URLs',
      list: 'sitemapUrls' as const,
      setter: 'setSitemapUrls' as const,
      invalid: 'areSitemapUrlsInvalid' as const,
      otherInvalid: 'areSeedUrlsInvalid' as const,
      max: WEB_CRAWL_MAX_SITEMAP_URLS,
    },
  ])('$name', ({ list, setter, invalid, otherInvalid, max }) => {
    it('reads the URLs typed, without blanks or duplicates, keeping the commas inside a URL', () => {
      const { result } = renderFields();
      const text = ' https://a.example/x,y\nhttps://b.example/?ids=1,2\n\nhttps://a.example/x,y ';

      act(() => result.current[setter](text));

      expect(result.current[list]).toBe(text);
      expect(result.current.isInvalid).toBe(false);
      expect(result.current.targets[list]).toEqual([
        'https://a.example/x,y',
        'https://b.example/?ids=1,2',
      ]);
    });

    it.each([
      'example.com',
      'https://a.example\nftp://b.example',
      'https://a.example, example.org',
    ])('rejects %p, and only that list, until it is corrected', (value) => {
      const { result } = renderFields();

      act(() => result.current[setter](value));

      expect(result.current).toMatchObject({
        [invalid]: true,
        [otherInvalid]: false,
        isIndexNameInvalid: false,
        isInvalid: true,
      });

      act(() => result.current[setter](''));

      expect(result.current.isInvalid).toBe(false);
      expect(result.current.targets[list]).toEqual([]);
    });

    it('accepts as many distinct URLs as the server does and rejects one more', () => {
      const { result } = renderFields();
      const urls = createUrls(max);

      act(() => result.current[setter]([...urls, ...urls].join('\n')));

      expect(result.current[invalid]).toBe(false);
      expect(result.current.targets[list]).toEqual(urls);

      act(() => result.current[setter](createUrls(max + 1).join('\n')));

      expect(result.current[invalid]).toBe(true);
    });
  });
});

describe('WebCrawlTargets', () => {
  const setIndexName = jest.fn();
  const setSeedUrls = jest.fn();
  const setSitemapUrls = jest.fn();
  const setFileExtensions = jest.fn();
  const setInferenceId = jest.fn();

  const renderTargets = (
    fields: Partial<CrawlTargetFields> = {},
    props: { isDisabled?: boolean; compressed?: boolean; indexManagementUrl?: string } = {}
  ) =>
    renderWithWebCrawlerContext(
      <WebCrawlTargets
        fields={{
          indexName: '',
          inferenceId: '',
          inferenceEndpoints: [],
          seedUrls: '',
          sitemapUrls: '',
          fileExtensions: [],
          setIndexName,
          setInferenceId,
          setSeedUrls,
          setSitemapUrls,
          setFileExtensions,
          isIndexNameInvalid: false,
          areSeedUrlsInvalid: false,
          areSitemapUrlsInvalid: false,
          isInvalid: false,
          targets: { seedUrls: [], sitemapUrls: [], fileExtensions: [] },
          ...fields,
        }}
        {...props}
      />
    );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('links to where an index with other mappings can be created, when that is known', () => {
    const { unmount } = renderTargets();
    expect(screen.queryByTestId('webCrawlCreateIndexLink')).not.toBeInTheDocument();
    unmount();

    renderTargets({}, { indexManagementUrl: '/app/indices' });

    expect(screen.getByTestId('webCrawlCreateIndexLink')).toHaveAttribute('href', '/app/indices');
  });

  it('keeps its inputs out of sight until it is opened', () => {
    renderTargets();

    for (const input of getInputs()) {
      expect(screen.getByTestId('webCrawlTargets')).toContainElement(input);
      expect(input).not.toBeVisible();
    }

    fireEvent.click(getToggle());

    for (const input of getInputs()) {
      expect(input).toBeVisible();
    }

    fireEvent.click(getToggle());

    expect(getIndexNameInput()).not.toBeVisible();
  });

  it('renders three enabled, valid inputs with an accessible name, showing the text as typed', () => {
    renderTargets({
      indexName: ' Docs ',
      seedUrls: 'https://a.example\nhttps://b.example ',
      sitemapUrls: ' https://a.example/sitemap.xml',
    });
    fireEvent.click(getToggle());

    expect(screen.getByRole('textbox', { name: 'Index' })).toBe(getIndexNameInput());
    expect(screen.getByRole('textbox', { name: 'More start URLs' })).toBe(getSeedUrlsInput());
    expect(screen.getByRole('textbox', { name: 'Sitemap URLs' })).toBe(getSitemapUrlsInput());
    expect(getIndexNameInput()).toHaveValue(' Docs ');
    expect(getSeedUrlsInput()).toHaveValue('https://a.example\nhttps://b.example ');
    expect(getSitemapUrlsInput()).toHaveValue(' https://a.example/sitemap.xml');
    for (const input of getInputs()) {
      expect(input).toBeEnabled();
      expect(input).not.toBeInvalid();
      expect(input.className).not.toMatch(/compressed/);
    }
    expect(screen.queryByText(INVALID_INDEX_NAME_MESSAGE)).not.toBeInTheDocument();
    expect(screen.queryByText(INVALID_URLS_MESSAGE)).not.toBeInTheDocument();
  });

  it('reports the text typed into each input to its own setter', () => {
    renderTargets();

    fireEvent.change(getIndexNameInput(), { target: { value: ' My Docs ' } });

    expect(setIndexName).toHaveBeenCalledWith(' My Docs ');
    expect(setSeedUrls).not.toHaveBeenCalled();
    expect(setSitemapUrls).not.toHaveBeenCalled();

    fireEvent.change(getSeedUrlsInput(), { target: { value: 'https://a.example, b ' } });
    fireEvent.change(getSitemapUrlsInput(), { target: { value: 'https://a.example/sitemap.xml' } });

    expect(setSeedUrls).toHaveBeenCalledWith('https://a.example, b ');
    expect(setSitemapUrls).toHaveBeenCalledWith('https://a.example/sitemap.xml');
    expect(setIndexName).toHaveBeenCalledTimes(1);
  });

  it('offers the inference endpoints only when there are any, and reports the chosen one', () => {
    const { unmount } = renderTargets();
    expect(screen.queryByTestId('webCrawlInferenceEndpoint')).not.toBeInTheDocument();
    unmount();

    renderTargets({
      inferenceId: '.jina-reader',
      inferenceEndpoints: [
        { inferenceId: '.jina-reader', service: 'elastic' },
        { inferenceId: 'custom-jina', service: 'jinaai' },
      ],
    });
    fireEvent.click(getToggle());

    const select = screen.getByRole('combobox', { name: 'Inference endpoint' });
    expect(select).toBe(screen.getByTestId('webCrawlInferenceEndpoint'));
    expect(select).toHaveValue('.jina-reader');
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual(['.jina-reader (elastic)', 'custom-jina (jinaai)']);

    fireEvent.change(select, { target: { value: 'custom-jina' } });

    expect(setInferenceId).toHaveBeenCalledWith('custom-jina');
  });

  it('lists the file types a crawl can read, and reports the chosen ones', () => {
    renderTargets({ fileExtensions: ['pdf'] });
    fireEvent.click(getToggle());

    const fileTypes = screen.getByTestId('webCrawlFileExtensions');
    expect(within(fileTypes).getByText('pdf')).toBeVisible();

    fireEvent.click(within(fileTypes).getByRole('combobox', { name: 'File types' }));
    // The list is virtualized, so only its first options are rendered.
    expect(
      screen
        .getAllByRole('option')
        .slice(0, 4)
        .map((option) => option.textContent)
    ).toEqual(WEB_CRAWL_FILE_EXTENSIONS.slice(1, 5));
    fireEvent.click(screen.getByRole('option', { name: 'docx' }));

    expect(setFileExtensions).toHaveBeenCalledWith(['pdf', 'docx']);
  });

  it('disables and compresses every input when asked to, and can still be opened', () => {
    renderTargets({}, { isDisabled: true, compressed: true });

    fireEvent.click(getToggle());

    for (const input of getInputs()) {
      expect(input).toBeVisible();
      expect(input).toBeDisabled();
      expect(input.className).toMatch(/compressed/);
    }
  });

  it.each([
    ['isIndexNameInvalid' as const, 'webCrawlIndexName', INVALID_INDEX_NAME_MESSAGE],
    ['areSeedUrlsInvalid' as const, 'webCrawlSeedUrls', INVALID_URLS_MESSAGE],
    ['areSitemapUrlsInvalid' as const, 'webCrawlSitemapUrls', INVALID_URLS_MESSAGE],
  ])('opens to show the error of %s under that input only', (invalid, testSubj, message) => {
    renderTargets({ [invalid]: true, isInvalid: true });

    expect(screen.getAllByText(/^(Enter a valid|Enter up to)/)).toHaveLength(1);
    expect(screen.getByText(message)).toBeVisible();
    expect(screen.getByTestId(testSubj)).toBeVisible();
    expect(getInputs().filter((input) => input.getAttribute('aria-invalid') === 'true')).toEqual([
      screen.getByTestId(testSubj),
    ]);
  });

  describe('with the fields of useCrawlTargetFields', () => {
    const Harness = () => <WebCrawlTargets fields={useCrawlTargetFields()} />;

    it('opens when a field turns invalid while closed, and cannot be closed until it is corrected', () => {
      renderWithWebCrawlerContext(<Harness />);
      expect(getIndexNameInput()).not.toBeVisible();

      fireEvent.change(getIndexNameInput(), { target: { value: 'Docs' } });

      expect(getIndexNameInput()).toBeVisible();
      expect(getIndexNameInput()).toBeInvalid();
      expect(screen.getByText(INVALID_INDEX_NAME_MESSAGE)).toBeVisible();

      fireEvent.click(getToggle());

      expect(getIndexNameInput()).toBeVisible();

      fireEvent.change(getIndexNameInput(), { target: { value: 'docs' } });

      expect(screen.queryByText(INVALID_INDEX_NAME_MESSAGE)).not.toBeInTheDocument();
      expect(getIndexNameInput()).not.toBeVisible();
    });

    it('stays open once an invalid field of an opened accordion is corrected', () => {
      renderWithWebCrawlerContext(<Harness />);
      fireEvent.click(getToggle());

      fireEvent.change(getSeedUrlsInput(), { target: { value: 'example.com' } });

      expect(screen.getByText(INVALID_URLS_MESSAGE)).toBeVisible();
      expect(getSeedUrlsInput()).toBeInvalid();

      fireEvent.change(getSeedUrlsInput(), {
        target: { value: 'https://a.example\nhttps://b.example' },
      });

      expect(screen.queryByText(INVALID_URLS_MESSAGE)).not.toBeInTheDocument();
      expect(getSeedUrlsInput()).toBeVisible();
      expect(getSeedUrlsInput()).toHaveValue('https://a.example\nhttps://b.example');

      fireEvent.click(getToggle());

      expect(getSeedUrlsInput()).not.toBeVisible();
    });
  });
});
