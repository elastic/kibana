/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { HTTPAuthorizationHeader } from '@kbn/core-security-server';

import { isUiamApiKey } from './is_uiam_api_key';

describe('isUiamApiKey', () => {
  it.each([
    ['a UIAM API key', 'ApiKey', 'essu_key', true],
    ['a UIAM API key with a lower-case scheme', 'apikey', 'essu_key', true],
    ['a Stack API key', 'ApiKey', 'c3RhY2s6a2V5', false],
    ['a UIAM access token', 'Bearer', 'essu_token', false],
    ['Basic credentials', 'Basic', 'dXNlcjpwYXNzd29yZA==', false],
  ])('classifies %s', (_, scheme, credentials, expected) => {
    expect(isUiamApiKey(new HTTPAuthorizationHeader(scheme, credentials))).toBe(expected);
  });
});
