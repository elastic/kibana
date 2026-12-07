/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Immutable } from '@kbn/security-solution-endpoint-common';
import { cloneHttpFetchQuery } from './clone_http_fetch_query';
import type { HttpFetchQuery } from '@kbn/core/public';

describe('cloneHttpFetchQuery', () => {
  it('can clone complex queries', () => {
    const query: Immutable<HttpFetchQuery> = {
      a: 'a',
      '1': 1,
      undefined,
      array: [1, 2],
    };
    expect(cloneHttpFetchQuery(query)).toMatchInlineSnapshot(`
      Object {
        "1": 1,
        "a": "a",
        "array": Array [
          1,
          2,
        ],
        "undefined": undefined,
      }
    `);
  });
});
