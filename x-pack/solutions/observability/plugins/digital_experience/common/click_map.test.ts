/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  GROUP_BY_PATTERN,
  hrefMatchesPage,
  pathFromHref,
  percentOf,
  viewportBand,
} from './click_map';

describe('pathFromHref', () => {
  it('reads the path of a URL and of a hash route, without the query', () => {
    expect(pathFromHref('https://shop.example/checkout/payment?step=2')).toBe('/checkout/payment');
    expect(pathFromHref('https://shop.example/app#/cart/items?x=1')).toBe('/cart/items');
    expect(pathFromHref('https://shop.example')).toBe('/');
  });
});

describe('hrefMatchesPage', () => {
  it('matches a static route', () => {
    expect(hrefMatchesPage('https://shop.example/checkout/payment', '/checkout/payment')).toBe(true);
    expect(hrefMatchesPage('https://shop.example/checkout/shipping', '/checkout/payment')).toBe(
      false
    );
  });

  it('matches a templated route per segment', () => {
    expect(hrefMatchesPage('https://shop.example/products/red-shoe', '/products/{slug}')).toBe(true);
    expect(hrefMatchesPage('https://shop.example/products/a/b', '/products/{slug}')).toBe(false);
    expect(hrefMatchesPage('https://shop.example/articles/2026/12/hi', '/articles/{year}/{month}/{slug}')).toBe(true);
  });

  it('does not let route characters act as a pattern', () => {
    expect(hrefMatchesPage('https://shop.example/aXb', '/a.b')).toBe(false);
  });
});

describe('viewportBand', () => {
  it('is the widths within 15% of the backdrop', () => {
    expect(viewportBand(1000)).toEqual({ gte: 850, lte: 1150 });
  });
});

describe('percentOf', () => {
  it('is the share with one decimal', () => {
    expect(percentOf(1, 3)).toBe(33.3);
    expect(percentOf(3, 3)).toBe(100);
  });

  it('is 0 without a total', () => {
    expect(percentOf(0, 0)).toBe(0);
  });
});

describe('GROUP_BY_PATTERN', () => {
  it.each(['css_selector', 'tag_name', 'attribute:action', 'attribute:data-step_2'])('accepts %s', (value) => {
    expect(GROUP_BY_PATTERN.test(value)).toBe(true);
  });

  it.each(['', 'attribute:', 'attribute:a.b', 'attribute:a b', 'other', 'attribute:*'])('rejects %s', (value) => {
    expect(GROUP_BY_PATTERN.test(value)).toBe(false);
  });
});
