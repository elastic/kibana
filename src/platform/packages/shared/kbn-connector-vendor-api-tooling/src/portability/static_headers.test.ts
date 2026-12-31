/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { withStaticHeaders } from './static_headers';

const request = { method: 'GET', url: 'https://x.test' };

describe('withStaticHeaders', () => {
  it('adds the headers the request does not set', () => {
    expect(
      withStaticHeaders({ ...request, headers: { a: '1' } }, { Accept: 'application/json' })
    ).toEqual({ ...request, headers: { a: '1', Accept: 'application/json' } });
  });

  it("keeps the request's own header, whatever its case", () => {
    const own = { ...request, headers: { accept: 'text/csv' } };
    expect(withStaticHeaders(own, { Accept: 'application/json' })).toEqual(own);
  });

  it('adds no headers when there are none', () => {
    expect(withStaticHeaders(request, {})).toEqual(request);
  });
});
