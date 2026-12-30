/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { type HTTPAuthorizationHeader, isUiamCredential } from '@kbn/core-security-server';

/**
 * Whether an `Authorization` header carries a UIAM API key. UIAM issues other credentials too,
 * such as access tokens, which use the `Bearer` scheme.
 * @param authorization The parsed `Authorization` header.
 * @returns `true` when the header uses the `ApiKey` scheme with UIAM credentials.
 */
export const isUiamApiKey = (authorization: HTTPAuthorizationHeader): boolean =>
  authorization.scheme.toLowerCase() === 'apikey' && isUiamCredential(authorization);
