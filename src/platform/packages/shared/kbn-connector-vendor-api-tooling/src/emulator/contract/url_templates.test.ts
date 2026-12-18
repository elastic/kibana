/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */


import { splitUrlOrigin } from './url_templates';

describe('splitUrlOrigin', () => {
  it.each([
    ['https://api.example.com/v1/items', 'https://api.example.com', '/v1/items'],
    ['HTTP://{host}.example.com', 'HTTP://{host}.example.com', ''],
    ['https://example.com?x=1', 'https://example.com', '?x=1'],
  ])('splits %s into its origin and the rest', (url, origin, path) => {
    expect(splitUrlOrigin(url)).toEqual({ origin, path });
  });

  it.each(['/v1/items', '//example.com/v1', 'example.com/v1', ''])(
    'finds no origin in %p',
    (url) => {
      expect(splitUrlOrigin(url)).toEqual({ path: url });
    }
  );

  it('keeps the rest of a URL that spans lines', () => {
    expect(splitUrlOrigin('https://example.com/a\nb')).toEqual({
      origin: 'https://example.com',
      path: '/a\nb',
    });
  });

  it('stays fast on a long input that has no path', () => {
    const start = Date.now();
    splitUrlOrigin(`a://${'"'.repeat(100000)}\n`);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
