/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import type { Cookie } from 'tough-cookie';

import type { ApiClientFixture, EsClient, ScoutTestConfig } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';
import { getStateAndNonce } from '@kbn/security-api-integration-helpers/oidc/oidc_tools';
import {
  getSAMLRequestId,
  getSAMLResponse,
} from '@kbn/security-api-integration-helpers/saml/saml_tools';

import type {
  ClientCertificate,
  ClientCertificateHttp2Client,
  ClientCertificateRequest,
} from '../../../scout/api/fixtures/client_certificate';
import {
  apiTest as certificateApiTest,
  requestOverHttp1,
} from '../../../scout/api/fixtures/client_certificate';

/** The client certificate of the `first_client` user, which the `pki1` realm trusts. */
export const CLIENT_CERTIFICATE: ClientCertificate = {
  pfx: readFileSync(require.resolve('@kbn/security-api-integration-helpers/pki/first_client.p12')),
};

/** Scout restricts internal APIs. The XSRF header also marks a request as AJAX. */
export const INTERNAL_API_HEADERS = {
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'kibana',
} as const;

export const HANDSHAKE_URL = '/abc/xyz/handshake?one=two three';
export const LOGIN_SELECTOR_REDIRECT = '/login?next=%2Fabc%2Fxyz%2Fhandshake%3Fone%3Dtwo%2520three';

export const ANONYMOUS_USERNAME = 'anonymous_user';
export const ANONYMOUS_PASSWORD = 'changeme';

export const SAML_PROVIDERS = ['saml1', 'saml2'] as const;
export type SamlProviderName = (typeof SAML_PROVIDERS)[number];

export const SAML_USERNAME = 'a@b.c';
export const SAML_RELAY_STATE = '/app/kibana#/dashboards';
export const OP_ISSUER = 'https://test-op.elastic.co';

export interface ExpectedSession {
  username: string;
  provider: { type: string; name: string };
  /** The realm that authenticated the user, or `null` when it differs between deployments. */
  realm: { name: string; type: string } | null;
  authenticationType: 'token' | 'realm';
}

const CURRENT_USER_KEYS = [
  'username',
  'full_name',
  'email',
  'roles',
  'metadata',
  'enabled',
  'authentication_realm',
  'lookup_realm',
  'authentication_provider',
  'authentication_type',
  'elastic_cloud_user',
];

/**
 * Asserts that `cookie` is a live session cookie, and that it authenticates the `expected` user.
 * `client` reads the session. Pass the `sessionClient` fixture, which presents the client certificate
 * together with the cookie, so a certificate that the PKI realm trusts cannot take over a session.
 * The PKI provider ties a session to the client certificate, so a PKI session has to be read through
 * the `client` that logged in.
 */
export async function assertSession(
  client: LoginClient,
  cookie: Cookie | undefined,
  expected: ExpectedSession
) {
  expect(cookie).toBeDefined();
  expect(cookie!.key).toBe('sid');
  expect(cookie!.value).not.toBe('');
  expect(cookie!.path).toBe('/');
  expect(cookie!.httpOnly).toBe(true);

  const response = await client.get('/internal/security/me', {
    ...INTERNAL_API_HEADERS,
    Cookie: cookie!.cookieString(),
  });
  expect(response.statusCode).toBe(200);
  expect(Object.keys(response.body)).toStrictEqual(expect.arrayContaining(CURRENT_USER_KEYS));
  expect(response.body.username).toBe(expected.username);
  expect(response.body.authentication_provider).toStrictEqual(expected.provider);
  if (expected.realm) {
    expect(response.body.authentication_realm).toStrictEqual(expected.realm);
  }
  expect(response.body.authentication_type).toBe(expected.authenticationType);
}

export const samlSession = (providerName: string, username = SAML_USERNAME): ExpectedSession => ({
  username,
  provider: { type: 'saml', name: providerName },
  realm: { name: providerName, type: 'saml' },
  authenticationType: 'token',
});

export const basicSession = (username: string): ExpectedSession => ({
  username,
  provider: { type: 'basic', name: 'basic1' },
  // The user comes from the reserved realm, which is not available on Cloud.
  realm: null,
  authenticationType: 'realm',
});

export function loginBody(providerType: string, providerName: string, currentURL: string) {
  return { providerType, providerName, currentURL };
}

export interface LoginResponse {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  body: any;
}

/**
 * Sends the requests of a login, with or without a client certificate, so that one spec body can cover
 * both. Unlike `apiClient`, a client that presents a certificate returns the body as text, which
 * is parsed as JSON when it can be.
 */
export interface LoginClient {
  get(path: string, headers?: Record<string, string>): Promise<LoginResponse>;
  post(path: string, body: object, headers?: Record<string, string>): Promise<LoginResponse>;
}

export const withoutCertificate = (apiClient: ApiClientFixture): LoginClient => ({
  get: (path, headers) => apiClient.get(path, { headers }),
  post: (path, body, headers) =>
    apiClient.post(path, {
      headers: { ...INTERNAL_API_HEADERS, ...headers },
      body,
      responseType: 'json',
    }),
});

const parseBody = (text: string) => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

export const withCertificate = (client: ClientCertificateHttp2Client): LoginClient => ({
  get: async (path, headers) => {
    const { statusCode, headers: responseHeaders, body } = await client.get(path, headers);
    return { statusCode, headers: responseHeaders, body: parseBody(body) };
  },
  post: async (path, body, headers) => {
    const response = await client.post(path, body, { ...INTERNAL_API_HEADERS, ...headers });
    return {
      statusCode: response.statusCode,
      headers: response.headers,
      body: parseBody(response.body),
    };
  },
});

/**
 * A client that presents the certificate over HTTP/1.1 with TLS. The login selector runs on an HTTP/2
 * server, which also serves HTTP/1.1 clients, as the FTR suite ran Kibana over HTTP/1.1.
 */
export const withCertificateOverHttp1 = (
  kibanaUrl: string,
  certificate: ClientCertificate
): LoginClient => {
  const send = async (request: ClientCertificateRequest): Promise<LoginResponse> => {
    const { statusCode, headers, body } = await requestOverHttp1(kibanaUrl, certificate, request);
    return { statusCode, headers, body: parseBody(body) };
  };

  return {
    get: (path, headers) => send({ method: 'GET', path, headers }),
    post: (path, body, headers) =>
      send({ method: 'POST', path, body, headers: { ...INTERNAL_API_HEADERS, ...headers } }),
  };
};

/** Returns a client that presents the `first_client` certificate, or the plain `apiClient`. */
export async function createLoginClient(
  fixtures: {
    apiClient: ApiClientFixture;
    connectWithClientCertificate: (
      certificate: ClientCertificate
    ) => Promise<ClientCertificateHttp2Client>;
  },
  withClientCertificate: boolean
): Promise<LoginClient> {
  return withClientCertificate
    ? withCertificate(await fixtures.connectWithClientCertificate(CLIENT_CERTIFICATE))
    : withoutCertificate(fixtures.apiClient);
}

export interface LoginSelectorApiTestFixtures {
  /** A client that presents the client certificate on every request over HTTP/2, for the session checks. */
  sessionClient: LoginClient;
  /** A client that presents the client certificate on every request over HTTP/1.1. */
  http1Client: LoginClient;
}

/**
 * `apiTest` plus the certificate clients. The FTR suite sent the certificate with every session check,
 * so a session of any provider is read together with a certificate that the PKI realm trusts.
 */
export const apiTest = certificateApiTest.extend<LoginSelectorApiTestFixtures>({
  sessionClient: async ({ connectWithClientCertificate }, use) => {
    await use(withCertificate(await connectWithClientCertificate(CLIENT_CERTIFICATE)));
  },
  http1Client: async ({ config }, use) => {
    await use(withCertificateOverHttp1(config.hosts.kibana, CLIENT_CERTIFICATE));
  },
});

/** The login request of `providerName`, which a client with a certificate also sends. */
export function postProviderLogin(client: LoginClient, providerType: string, providerName: string) {
  return client.post(
    '/internal/security/login',
    loginBody(
      providerType,
      providerName,
      'https://kibana.com/login?next=/abc/xyz/handshake?one=two%20three#/workpad'
    )
  );
}

/** Asks the login endpoint to start or finish a login with `providerName`. */
export function postLogin(
  apiClient: ApiClientFixture,
  body: object,
  headers: Record<string, string> = {}
) {
  return apiClient.post('/internal/security/login', {
    headers: { ...INTERNAL_API_HEADERS, ...headers },
    body,
    responseType: 'json',
  });
}

export async function loginWithBasic(
  apiClient: ApiClientFixture,
  config: ScoutTestConfig,
  providerName = 'basic1'
) {
  const response = await postLogin(apiClient, {
    ...loginBody('basic', providerName, '/'),
    params: { username: config.auth.username, password: config.auth.password },
  });
  expect(response).toHaveStatusCode(200);

  return findSessionCookie(response.headers['set-cookie']);
}

type SamlResponseOptions = NonNullable<Parameters<typeof getSAMLResponse>[0]>;

export function createSAMLResponse(config: ScoutTestConfig, options: SamlResponseOptions = {}) {
  return getSAMLResponse({
    destination: new URL('/api/security/saml/callback', config.hosts.kibana).href,
    sessionIndex: String(Math.floor(Math.random() * 1000000)),
    ...options,
  });
}

/** Starts a SAML handshake with `providerName` and returns its cookie, redirect and SAML request id. */
export async function startSamlHandshake(
  apiClient: ApiClientFixture,
  providerName: string,
  currentURL: string,
  cookie?: Cookie
) {
  const response = await postLogin(
    apiClient,
    loginBody('saml', providerName, currentURL),
    cookie ? { Cookie: cookie.cookieString() } : {}
  );
  expect(response).toHaveStatusCode(200);
  expect(response.body.location.startsWith('https://elastic.co/sso/saml')).toBe(true);

  return {
    cookie: findSessionCookie(response.headers['set-cookie']),
    location: response.body.location as string,
    samlRequestId: await getSAMLRequestId(response.body.location),
  };
}

/**
 * Posts a signed SAML response for the realm `providerName` to the callback. Pass `relayState` to send
 * the form encoded body that an IdP sends, and omit `inResponseTo` to imitate IdP initiated login.
 */
export async function postSamlCallback(
  apiClient: ApiClientFixture,
  config: ScoutTestConfig,
  options: {
    providerName: string;
    cookie?: Cookie;
    inResponseTo?: string;
    relayState?: string;
    responseType?: 'json' | 'text';
  }
) {
  const SAMLResponse = await createSAMLResponse(config, {
    issuer: `http://www.elastic.co/${options.providerName}`,
    ...(options.inResponseTo ? { inResponseTo: options.inResponseTo } : {}),
  });
  const cookieHeaders: Record<string, string> = options.cookie
    ? { Cookie: options.cookie.cookieString() }
    : {};

  return options.relayState === undefined
    ? apiClient.post('/api/security/saml/callback', {
        headers: cookieHeaders,
        body: { SAMLResponse },
        responseType: options.responseType,
      })
    : apiClient.post('/api/security/saml/callback', {
        headers: { ...cookieHeaders, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ SAMLResponse, RelayState: options.relayState }).toString(),
        responseType: options.responseType,
      });
}

/** Imitates IdP initiated login and returns the response, whose redirect depends on the realm. */
export async function loginIdPInitiated(
  apiClient: ApiClientFixture,
  config: ScoutTestConfig,
  options: { providerName: string; cookie?: Cookie; relayState?: string }
) {
  const response = await postSamlCallback(apiClient, config, options);
  expect(response).toHaveStatusCode(302);

  return { response, cookie: findSessionCookie(response.headers['set-cookie']) };
}

/** Finishes a SAML handshake that was started with `startSamlHandshake`. */
export async function finishSamlHandshake(
  apiClient: ApiClientFixture,
  config: ScoutTestConfig,
  handshake: { cookie: Cookie; samlRequestId?: string },
  providerName: string
) {
  const response = await postSamlCallback(apiClient, config, {
    providerName,
    cookie: handshake.cookie,
    inResponseTo: handshake.samlRequestId,
  });
  expect(response).toHaveStatusCode(302);

  return { response, cookie: findSessionCookie(response.headers['set-cookie']) };
}

/** Starts an OpenID Connect handshake with `oidc1`, and tells the mock provider which nonce to expect. */
export async function startOidcHandshake(apiClient: ApiClientFixture, currentURL: string) {
  const response = await postLogin(apiClient, loginBody('oidc', 'oidc1', currentURL));
  expect(response).toHaveStatusCode(200);

  const { state, nonce } = getStateAndNonce(response.body.location);
  await setupMockOidcProvider(apiClient, nonce);

  return {
    cookie: findSessionCookie(response.headers['set-cookie']),
    location: response.body.location as string,
    state,
  };
}

/** Sets the nonce in the mock OpenID Connect provider so that it can generate the ID tokens. */
export async function setupMockOidcProvider(apiClient: ApiClientFixture, nonce: string) {
  const response = await apiClient.post('/api/oidc_provider/setup', {
    headers: INTERNAL_API_HEADERS,
    body: { nonce },
  });
  expect(response).toHaveStatusCode(200);
}

export function getOidcCallback(
  apiClient: ApiClientFixture,
  options: { code: string; state: string; cookie: Cookie; responseType?: 'text' }
) {
  return apiClient.get(`/api/security/oidc/callback?code=${options.code}&state=${options.state}`, {
    headers: { Cookie: options.cookie.cookieString() },
    responseType: options.responseType,
  });
}

/**
 * The ids of every session document, which lag behind writes until the session index is refreshed.
 * The search reads up to the largest window that Elasticsearch allows by default (`index.max_result_window`),
 * so a reused server with many sessions that earlier runs left behind is still read completely.
 */
export async function getSessionIds(esClient: EsClient) {
  const result = await esClient.search({
    index: '.kibana_security_session*',
    size: 10_000,
    _source: false,
    ignore_unavailable: true,
    expand_wildcards: 'all',
  });

  return result.hits.hits.map((hit) => hit._id as string);
}

export async function createAnonymousUser(esClient: EsClient) {
  await esClient.security.putUser({
    username: ANONYMOUS_USERNAME,
    password: ANONYMOUS_PASSWORD,
    roles: [],
    full_name: 'Guest',
  });
}

export async function deleteAnonymousUser(esClient: EsClient) {
  await esClient.security.deleteUser({ username: ANONYMOUS_USERNAME }, { ignore: [404] });
}
