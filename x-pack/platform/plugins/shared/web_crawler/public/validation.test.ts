/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  WEB_CRAWL_MAX_PATH_RULES,
  WEB_CRAWL_MAX_PATH_RULE_LENGTH,
  WEB_CRAWL_MAX_SEED_URLS,
  WEB_CRAWL_MAX_URL_LENGTH,
} from '../common/constants';
import {
  arePathPrefixesValid,
  areUrlsValid,
  isCrawlableUrl,
  isIntegerInRange,
  parsePathPrefixes,
  parseUrlList,
} from './validation';

const createPaths = (count: number) => Array.from({ length: count }, (_, index) => `/p${index}`);
const createUrls = (count: number) =>
  Array.from({ length: count }, (_, index) => `https://example.com/p${index}`);

describe('isIntegerInRange', () => {
  it('accepts whole numbers from the minimum to the maximum', () => {
    expect(isIntegerInRange(0, 0, 5)).toBe(true);
    expect(isIntegerInRange(5, 0, 5)).toBe(true);
  });

  it.each([-1, 6, 1.5, NaN, Infinity])('rejects %p between 0 and 5', (value) => {
    expect(isIntegerInRange(value, 0, 5)).toBe(false);
  });
});

describe('isCrawlableUrl', () => {
  it.each(['https://example.com/docs?page=2#top', 'http://localhost:8080/path'])(
    'accepts %p',
    (url) => {
      expect(isCrawlableUrl(url)).toBe(true);
    }
  );

  it.each(['', 'example.com', '/docs', 'ftp://example.com', 'file:///etc/hosts', 'https://'])(
    'rejects %p',
    (url) => {
      expect(isCrawlableUrl(url)).toBe(false);
    }
  );
});

describe('parsePathPrefixes', () => {
  it('splits on commas and whitespace, dropping blanks and repeated paths', () => {
    expect(parsePathPrefixes(' , /docs,/blog   /guide,,\n/docs\t/Docs ,')).toEqual([
      '/docs',
      '/blog',
      '/guide',
      '/Docs',
    ]);
    expect(parsePathPrefixes(' ,\n,\t ')).toEqual([]);
  });

  it('keeps entries that are not valid paths, for validation to reject', () => {
    expect(parsePathPrefixes('docs, /blog')).toEqual(['docs', '/blog']);
  });
});

describe('arePathPrefixesValid', () => {
  it('accepts no paths, and paths that start with a slash', () => {
    expect(arePathPrefixesValid([])).toBe(true);
    expect(arePathPrefixesValid(['/', '/docs/guide/', '/a-b_c.d~e%20f'])).toBe(true);
  });

  it.each(['docs', '*', 'https://example.com/docs', './docs', ''])(
    'rejects %p among valid paths',
    (path) => {
      expect(arePathPrefixesValid(['/docs', path])).toBe(false);
    }
  );

  it('accepts as many paths as the server does and rejects one more', () => {
    expect(arePathPrefixesValid(createPaths(WEB_CRAWL_MAX_PATH_RULES))).toBe(true);
    expect(arePathPrefixesValid(createPaths(WEB_CRAWL_MAX_PATH_RULES + 1))).toBe(false);
  });

  it('accepts a path as long as the server does and rejects one character more', () => {
    const longestPath = `/${'a'.repeat(WEB_CRAWL_MAX_PATH_RULE_LENGTH - 1)}`;

    expect(arePathPrefixesValid([longestPath])).toBe(true);
    expect(arePathPrefixesValid(['/docs', `${longestPath}a`])).toBe(false);
  });
});

describe('parseUrlList', () => {
  it('splits on whitespace and on commas in front of a URL, dropping blanks and repeated URLs', () => {
    expect(
      parseUrlList(
        ' ,https://a.example\nhttps://b.example/docs\r\n http://c.example,HTTPS://d.example ,, https://a.example\t,'
      )
    ).toEqual([
      'https://a.example',
      'https://b.example/docs',
      'http://c.example',
      'HTTPS://d.example',
    ]);
    expect(parseUrlList(' , \t\r\n ')).toEqual([]);
  });

  it('keeps the commas inside a URL', () => {
    expect(
      parseUrlList('https://a.example/x,y\nhttps://b.example/?ids=1,2,3, https://c.example/a,b')
    ).toEqual(['https://a.example/x,y', 'https://b.example/?ids=1,2,3', 'https://c.example/a,b']);
  });

  it('keeps entries that are not crawlable URLs, for validation to reject', () => {
    expect(parseUrlList('example.com ftp://a.example')).toEqual(['example.com', 'ftp://a.example']);
  });
});

describe('areUrlsValid', () => {
  it('accepts no URLs, and http and https URLs', () => {
    expect(areUrlsValid([], 0)).toBe(true);
    expect(
      areUrlsValid(['https://example.com/docs?ids=1,2#top', 'http://localhost:8080/sitemap.xml'], 2)
    ).toBe(true);
  });

  it.each(['', 'example.com', '/sitemap.xml', 'ftp://example.com', 'file:///etc/hosts'])(
    'rejects %p among valid URLs',
    (url) => {
      expect(areUrlsValid(['https://a.example', url], WEB_CRAWL_MAX_SEED_URLS)).toBe(false);
    }
  );

  it('refuses a URL whose host holds a comma, which is a list that was not split', () => {
    const urls = parseUrlList('https://a.example,example.org');

    expect(urls).toEqual(['https://a.example,example.org']);
    expect(areUrlsValid(urls, WEB_CRAWL_MAX_SEED_URLS)).toBe(false);
  });

  it('accepts as many URLs as the given limit allows and rejects one more', () => {
    expect(areUrlsValid(createUrls(2), 2)).toBe(true);
    expect(areUrlsValid(createUrls(3), 2)).toBe(false);
  });

  it('accepts a URL as long as the server does and rejects one character more', () => {
    const longestUrl = 'https://example.com/'.padEnd(WEB_CRAWL_MAX_URL_LENGTH, 'a');

    expect(areUrlsValid([longestUrl], 1)).toBe(true);
    expect(areUrlsValid([`${longestUrl}a`], 1)).toBe(false);
  });
});
