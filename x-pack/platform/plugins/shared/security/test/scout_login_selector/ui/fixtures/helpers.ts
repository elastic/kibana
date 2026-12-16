/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaUrl, ScoutPage } from '@kbn/scout';

import type { Credentials } from './page_objects';

const INTERNAL_HEADERS = { 'x-elastic-internal-origin': 'kibana' } as const;

export interface AuthenticationProvider {
  type: string;
  name: string;
}

/** Returns the provider that authenticated the session of the browser page. */
export const getAuthenticationProvider = async (
  page: ScoutPage,
  kbnUrl: KibanaUrl
): Promise<AuthenticationProvider> => {
  const response = await page.request.get(kbnUrl.get('/internal/security/me'), {
    headers: INTERNAL_HEADERS,
  });
  if (!response.ok()) {
    throw new Error(`Failed to get the current user: ${response.status()}`);
  }
  return (await response.json()).authentication_provider;
};

/** HTTP `Authorization` header value for the given credentials. */
export const basicAuthorization = ({ username, password }: Credentials): string =>
  `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
