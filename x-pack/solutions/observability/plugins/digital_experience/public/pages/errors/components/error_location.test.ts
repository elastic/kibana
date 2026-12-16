/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errorLocation } from './error_location';

describe('errorLocation', () => {
  it.each([
    'TypeError: failed\n    at checkout (https://shop.test/static/app.js?v=1:4:21)',
    'checkout@https://shop.test/static/app.js#main:4:21\nnext@https://shop.test/cart.js:1:2',
  ])('shows the first function and file without the URL in %s', (stacktrace) => {
    expect(errorLocation(stacktrace)).toBe('checkout · app.js:4:21');
  });

  it('shows an anonymous frame without a function name', () => {
    expect(errorLocation('at https://shop.test/static/app.js:8:2')).toBe('app.js:8:2');
  });

  it.each([null, '', 'TypeError: missing value\n    at <anonymous>'])(
    'omits the location when there is no source position in %s',
    (stacktrace) => {
      expect(errorLocation(stacktrace)).toBeUndefined();
    }
  );
});
