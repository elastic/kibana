/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';

/** Returns the `User-Agent` header of a request, when it has one. */
export const getUserAgent = (request: KibanaRequest): string | undefined => {
  const { 'user-agent': userAgent } = request.headers;
  return Array.isArray(userAgent) ? userAgent[0] : userAgent;
};
