/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// The emulator accepts any token, so the issued ones are fixed, apart from the scopes they carry.
export const ACCESS_TOKEN = 'contract-emulator-access-token';
export const REFRESH_TOKEN = 'contract-emulator-refresh-token';

/** Space-delimited scopes, as OAuth 2 requests and JWT claims carry them (RFC 6749 §3.3). */
export const parseScopes = (value: unknown): string[] =>
  typeof value === 'string' ? value.split(/\s+/).filter(Boolean) : [];

// The Microsoft identity platform's `<resource>/.default` scope grants the permissions configured
// for the app, which a spec can't tell, so such a token gets the vendor's defaults like one
// requested without a scope.
const isDefaultScope = (scope: string): boolean => scope.endsWith('/.default');

// Tokens granted specific scopes carry them, base64url-encoded, so scope checks can read them.
export const withScopes = (token: string, scopes: readonly string[]): string =>
  scopes.length === 0 || scopes.some(isDefaultScope)
    ? token
    : `${token}.${Buffer.from(JSON.stringify(scopes)).toString('base64url')}`;

export const scopesOf = (token: string, prefix: string): string[] | undefined => {
  if (!token.startsWith(`${prefix}.`)) {
    return undefined;
  }
  try {
    const scopes: unknown = JSON.parse(
      Buffer.from(token.slice(prefix.length + 1), 'base64url').toString('utf8')
    );
    return Array.isArray(scopes) && scopes.every((scope) => typeof scope === 'string')
      ? scopes
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The scopes an access token issued by the emulator was granted; undefined for tokens the emulator
 * didn't issue (e.g. static bearer tokens from connector config) and tokens issued without a
 * scope, which get the vendor's default scopes.
 */
export const grantedScopes = (token: string): readonly string[] | undefined =>
  scopesOf(token, ACCESS_TOKEN);

/**
 * An access token as the emulator's token URLs issue it for `scope` (space-delimited), for code that
 * stands in for a token exchange, such as a connector's `getToken`. Without a scope, or with a
 * Microsoft `<resource>/.default` one, the token gets the vendor's defaults, so it isn't scope
 * checked.
 */
export const issueAccessToken = (scope?: string): string =>
  withScopes(ACCESS_TOKEN, parseScopes(scope));
