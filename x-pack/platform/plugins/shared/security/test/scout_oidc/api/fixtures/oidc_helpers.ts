/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import type { ScoutTestConfig } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

/**
 * Scout restricts internal APIs. Unlike `INTERNAL_API_HEADERS`, this does not send `kbn-xsrf`,
 * which also marks a request as AJAX.
 */
export const INTERNAL_ORIGIN_HEADER = { 'x-elastic-internal-origin': 'kibana' } as const;

/** Headers for `internal/*` routes. The XSRF header also marks a request as AJAX. */
export const INTERNAL_API_HEADERS = { 'kbn-xsrf': 'scout', ...INTERNAL_ORIGIN_HEADER } as const;

/**
 * How the servers under test are set up. The modules run the same specs against three sets, and each
 * module's Playwright config sets `SCOUT_OIDC_VARIANT` before the specs load:
 * - `http2` (`scout_oidc`, the default): TLS with HTTP/2 and the current provider format.
 * - `http` (`scout_oidc_http`): plain HTTP and the current provider format.
 * - `legacy` (`scout_oidc_legacy_providers`): plain HTTP and the legacy `xpack.security.authProviders`
 *   format, which names each provider after its type.
 * Scout builds a test ID from the file path and the title, so the label keeps the runs apart.
 */
const OIDC_VARIANTS = {
  http2: { label: 'HTTP/2', provider: 'oidc1' },
  http: { label: 'HTTP', provider: 'oidc1' },
  legacy: { label: 'HTTP, legacy providers format', provider: 'oidc' },
} as const;

const variant =
  process.env.SCOUT_OIDC_VARIANT === 'http' || process.env.SCOUT_OIDC_VARIANT === 'legacy'
    ? process.env.SCOUT_OIDC_VARIANT
    : 'http2';

/** What the spec titles name. */
export const OIDC_LABEL = OIDC_VARIANTS[variant].label;

/**
 * The name of the first OIDC provider, which serves realm `oidc1`. The current format names it after its
 * realm, and the legacy format after its type.
 */
export const OIDC_PROVIDER = OIDC_VARIANTS[variant].provider;

/** Asserts that Kibana runs over the protocol that the spec titles name, so the label cannot drift. */
export function assertRunsOverTitledProtocol(config: ScoutTestConfig) {
  expect(new URL(config.hosts.kibana).protocol === 'https:').toBe(variant === 'http2');
}

export const HANDSHAKE_URL = '/abc/xyz/handshake?one=two three';
// The hint names no provider, so the handshake picks the first OIDC provider.
export const HANDSHAKE_URL_WITH_HINT = `${HANDSHAKE_URL}&auth_provider_hint=no_such_provider&auth_url_hash=%23%2Fworkpad`;

export const OP_ISSUER = 'https://test-op.elastic.co';
export const OP_2_ISSUER = 'https://test-op-2.elastic.co';

/** Asserts that `location` redirects to the authorize endpoint of `issuer` with every required parameter. */
export function assertAuthorizeRedirect(location: string | string[] | undefined, issuer: string) {
  const redirectURL = new URL(location as string);
  expect(redirectURL.href.startsWith(`${issuer}/oauth2/v1/authorize`)).toBe(true);
  for (const parameter of [
    'scope',
    'response_type',
    'client_id',
    'redirect_uri',
    'state',
    'nonce',
  ]) {
    expect(redirectURL.searchParams.get(parameter)?.length ?? 0).toBeGreaterThan(0);
  }
}

/** Asserts that `cookie` is a live `sid` cookie. */
export function assertSessionCookie(cookie: Cookie) {
  expect(cookie.key).toBe('sid');
  expect(cookie.value).not.toBe('');
  expect(cookie.path).toBe('/');
  expect(cookie.httpOnly).toBe(true);
}
