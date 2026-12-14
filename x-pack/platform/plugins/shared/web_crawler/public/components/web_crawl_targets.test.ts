/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { WEB_CRAWL_MAX_SEED_URLS, WEB_CRAWL_MAX_SITEMAP_URLS } from '../../common/constants';
import { useCrawlTargetFields } from './web_crawl_targets';

const createUrls = (count: number) =>
  Array.from({ length: count }, (_, index) => `https://example.com/p${index}`);

describe('useCrawlTargetFields', () => {
  const renderFields = (url?: string) =>
    renderHook((props: { url?: string }) => useCrawlTargetFields(props), {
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
    expect(result.current.targets).toEqual({
      inferenceId: '',
      seedUrls: [],
      sitemapUrls: [],
      fileExtensions: [],
    });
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
    const renderWithEndpoints = () =>
      renderHook(() => useCrawlTargetFields({ inferenceEndpoints }));

    it('asks for the default endpoint until another is chosen', () => {
      const { result } = renderWithEndpoints();

      expect(result.current.inferenceId).toBe('.jina-reader');
      expect(result.current.inferenceEndpoints).toBe(inferenceEndpoints);
      expect(result.current.targets.inferenceId).toBe('.jina-reader');
    });

    it('asks for the endpoint that is chosen', () => {
      const { result } = renderWithEndpoints();

      act(() => result.current.setInferenceId('custom-jina'));

      expect(result.current.inferenceId).toBe('custom-jina');
      expect(result.current.targets.inferenceId).toBe('custom-jina');
    });
  });

  it('suggests the index named after the site of the URL, until an index name is typed', () => {
    const { result, rerender } = renderFields(' https://www.example.com/docs ');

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

  it('trims the index name, keeping the text as typed, and reads a blank one as the default index', () => {
    const { result } = renderFields();

    act(() => result.current.setIndexName('  docs \t'));

    expect(result.current.indexName).toBe('  docs \t');
    expect(result.current.isInvalid).toBe(false);
    expect(result.current.targets.indexName).toBe('docs');

    act(() => result.current.setIndexName(' \n '));

    expect(result.current.isInvalid).toBe(false);
    expect(result.current.targets).toEqual({
      inferenceId: '',
      seedUrls: [],
      sitemapUrls: [],
      fileExtensions: [],
    });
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
