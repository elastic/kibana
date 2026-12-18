/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { matchedFilterValues, pageOfUrl } from './page_url';

/**
 * The URLs the page filter's runtime field and ES|QL expression were run against in Elasticsearch,
 * with what both returned: these must be the same as `pageOfUrl`'s.
 */
const CASES: ReadonlyArray<readonly [string, string]> = [
  [
    'https://shop.example.com/landing?utm_campaign=c1&gclid=123',
    'https://shop.example.com/landing',
  ],
  ['https://shop.example.com/landing', 'https://shop.example.com/landing'],
  ['https://shop.example.com/products/42?ref=home', 'https://shop.example.com/products/42'],
  ['https://shop.example.com/app#/orders/7?tab=items', 'https://shop.example.com/app#/orders/7'],
  ['https://shop.example.com/app/#/', 'https://shop.example.com/app/#/'],
  ['https://shop.example.com/docs#install', 'https://shop.example.com/docs'],
  ['https://shop.example.com/docs?x=1#install', 'https://shop.example.com/docs'],
  ['https://shop.example.com/a?x=1#/r?y=2', 'https://shop.example.com/a#/r'],
  ['https://shop.example.com/a#/r?y#x', 'https://shop.example.com/a#/r#x'],
  ['https://shop.example.com/a#/r#/s', 'https://shop.example.com/a#/r#/s'],
  ['https://shop.example.com/a#', 'https://shop.example.com/a'],
];

describe('pageOfUrl', () => {
  it.each(CASES)('reads %s as %s', (url, page) => {
    expect(pageOfUrl(url)).toBe(page);
  });
});

describe('matchedFilterValues', () => {
  it('keeps optional route parameters exact without mistaking a saved URL for a template', () => {
    expect(
      matchedFilterValues('pageUrl', [
        '/products/:id?',
        '/:lang?/products/:id?',
        '/products/:id?tab=details',
        '/cart?next=/products/:id?',
        'https://shop.example/products/:id?',
      ])
    ).toEqual([
      '/products/:id?',
      '/:lang?/products/:id?',
      '/products/:id',
      '/cart',
      'https://shop.example/products/:id',
    ]);
  });

  it('matches a page saved with its query string as the page, and leaves a route as it is', () => {
    expect(
      matchedFilterValues('pageUrl', ['https://shop.example/landing?utm_source=email', '/x/{id}'])
    ).toEqual(['https://shop.example/landing', '/x/{id}']);
  });

  it('matches the values of the other filters as they are', () => {
    expect(matchedFilterValues('browser', ['Chrome?'])).toEqual(['Chrome?']);
  });
});
