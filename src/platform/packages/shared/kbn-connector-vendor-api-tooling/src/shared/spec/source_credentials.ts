/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { VendorApiManifest } from '../common/manifest';
import { HttpStatusError } from './http_status_error';
import type { PostJson } from './live_protocol_sources';
import { introspectGraphql, listMcpTools } from './live_protocol_sources';

type FetchText = (url: string) => Promise<string>;
type Authenticated = NonNullable<VendorApiManifest['sources'][string]['authenticated']>;

/** The environment variable the pipeline puts an `authenticated` source's Vault secret in. */
export const credentialVariable = (secret: string): string =>
  `CONNECTOR_VENDOR_API_SECRET_${secret.toUpperCase()}`;

/** The credential of an `authenticated` source is missing, or the vendor refused it. */
export class SourceCredentialError extends Error {
  constructor(
    public readonly reason: 'missing' | 'expired',
    message: string
  ) {
    super(message);
    this.name = 'SourceCredentialError';
  }
}

const headerOf = (
  { header = 'authorization', scheme = 'Bearer' }: Authenticated,
  credential: string
): Record<string, string> => ({
  [header]: scheme === 'none' ? credential : `${scheme} ${credential}`,
});

/**
 * Wraps a fetch so that requests to the origin of an `authenticated` source carry its credential,
 * and no other request does: a spec chooses the URLs it is followed to, through its `$ref`s, and a
 * credential must not go with them. `fetchWith` takes the headers to send.
 */
export const withSourceCredentials = (
  manifest: VendorApiManifest,
  fetchWith: (url: string, headers: Record<string, string>) => Promise<string>,
  env: Readonly<Record<string, string | undefined>> = process.env,
  post?: PostJson
): FetchText => {
  const byOrigin = new Map<string, Authenticated>();
  // The sources that ask the server instead of reading a document, by the URL they ask.
  const live = new Map<string, Authenticated>();
  for (const { url, endpoints = [], authenticated } of Object.values(manifest.sources)) {
    if (authenticated === undefined) continue;
    for (const sourceUrl of [url, ...endpoints]) {
      byOrigin.set(new URL(sourceUrl).origin, authenticated);
    }
    if (authenticated.fetch === 'introspection' || authenticated.fetch === 'tools_list') {
      live.set(url, authenticated);
    }
  }
  return async (url) => {
    const authenticated = byOrigin.get(new URL(url).origin);
    if (authenticated === undefined) {
      return fetchWith(url, {});
    }
    const liveSource = live.get(url);
    if (liveSource !== undefined && post === undefined) {
      throw new Error(`${url} is fetched with a request of its own, so it needs a post`);
    }
    const variable = credentialVariable(authenticated.secret);
    const credential = env[variable];
    if (!credential) {
      throw new SourceCredentialError(
        'missing',
        `credential missing: ${variable} is not set, so ${url} can't be fetched`
      );
    }
    try {
      const headers = headerOf(authenticated, credential);
      if (liveSource === undefined || post === undefined) {
        return await fetchWith(url, headers);
      }
      return await (liveSource.fetch === 'introspection' ? introspectGraphql : listMcpTools)(
        url,
        headers,
        post
      );
    } catch (error) {
      if (error instanceof HttpStatusError && (error.status === 401 || error.status === 403)) {
        throw new SourceCredentialError(
          'expired',
          `credential expired: ${url} answered ${error.message} to the credential in ${variable}`
        );
      }
      throw error;
    }
  };
};

/** The secrets the `authenticated` sources of a manifest name, for the pipeline to read from Vault. */
export const secretsOf = (manifest: VendorApiManifest): string[] =>
  Object.values(manifest.sources).flatMap(({ authenticated }) =>
    authenticated === undefined ? [] : [authenticated.secret]
  );
