/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScopeableRequest } from '@kbn/core-elasticsearch-server';

import { HTTPAuthorizationHeader } from '../authentication';

const UIAM_CREDENTIALS_PREFIX = 'essu_';

/**
 * Checks if the given authorization credentials are UIAM credentials.
 *
 * @param credential The HTTP authorization header or access token to check.
 * @returns True if the credentials start with UIAM_CREDENTIALS_PREFIX, false otherwise.
 */
export function isUiamCredential(credential: HTTPAuthorizationHeader | string) {
  return (
    credential instanceof HTTPAuthorizationHeader ? credential.credentials : credential
  ).startsWith(UIAM_CREDENTIALS_PREFIX);
}

/**
 * Checks if the given authorization header carries a UIAM bearer token (`Bearer essu_...`), as
 * opposed to a UIAM API key or a non-UIAM credential.
 *
 * @param credential The HTTP authorization header to check.
 * @returns True if the header uses the `Bearer` scheme with UIAM credentials, false otherwise.
 */
export function isUiamBearerCredential(credential: HTTPAuthorizationHeader) {
  return credential.scheme.toLowerCase() === 'bearer' && isUiamCredential(credential);
}

/**
 * Checks if the given request carries UIAM credentials in its `Authorization` header.
 *
 * @param request The request to check.
 * @returns True if the request's `Authorization` header carries UIAM credentials, false otherwise.
 */
export function hasUiamCredential(request: ScopeableRequest): boolean {
  const authorization = HTTPAuthorizationHeader.parseFromRequest(request);
  return authorization !== null && isUiamCredential(authorization);
}
