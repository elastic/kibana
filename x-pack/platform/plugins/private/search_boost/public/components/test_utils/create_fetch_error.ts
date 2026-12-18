/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IHttpFetchError } from '@kbn/core-http-browser';

/** An error like the one `http` throws for a failed request. */
export const createFetchError = ({
  response,
  body,
}: Pick<IHttpFetchError, 'response' | 'body'>): IHttpFetchError =>
  Object.assign(new Error('Request failed'), {
    name: 'HttpFetchError',
    request: new Request('http://localhost/internal/search_boost/rules/catalog'),
    req: new Request('http://localhost/internal/search_boost/rules/catalog'),
    response,
    res: response,
    body,
  });
