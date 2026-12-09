/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { setTimeout as delay } from 'timers/promises';
import {
  createSAMLResponse as createMockedSAMLResponse,
  parseSAMLRequest,
} from '@kbn/mock-idp-utils';
import type { ToolingLog } from '@kbn/tooling-log';
import util from 'util';
import * as cheerio from 'cheerio';
import type { Cookie } from 'tough-cookie';
import { parse as parseCookie } from 'tough-cookie';
import Url from 'url';
import { randomInt } from 'crypto';
import { isValidUrl } from './helper';
import type {
  CloudSamlSessionParams,
  CreateSamlSessionParams,
  CustomRealmSamlSessionParams,
  LocalSamlSessionParams,
  SAMLCallbackParams,
  SAMLResponseValueParams,
  UserProfile,
} from './types';

export class Session {
  readonly cookie;
  readonly email;
  constructor(cookie: Cookie, email: string) {
    this.cookie = cookie;
    this.email = email;
  }

  getCookieValue() {
    return this.cookie.value;
  }
}

const REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_CLOUD_LOGIN_RETRY_BUDGET_MS = 60_000;
const INITIAL_RETRY_DELAY_MS = 2_000;
const MAX_RETRY_DELAY_MS = 30_000;

interface CloudLoginHttpError extends Error {
  kind: 'cloud-login-http';
  status: number;
  retryAfterMs?: number;
}

const isCloudLoginHttpError = (error: unknown): error is CloudLoginHttpError =>
  error instanceof Error && 'kind' in error && error.kind === 'cloud-login-http';

const cloudSessionRejected = (message: string): Error & { cloudSessionRejected: true } =>
  Object.assign(new Error(message), { cloudSessionRejected: true as const });

const isCloudSessionRejected = (error: unknown): boolean =>
  error instanceof Error && 'cloudSessionRejected' in error && error.cloudSessionRejected === true;

const parseRetryAfter = (value: string | null): number | undefined => {
  if (!value) return undefined;
  if (/^\d+$/.test(value.trim())) return Number(value.trim()) * 1_000;
  const retryAt = Date.parse(value);
  return Number.isNaN(retryAt) ? undefined : Math.max(0, retryAt - Date.now());
};

const getCookieFromResponseHeaders = (headers: Headers, body: string, errorMessage: string) => {
  // Headers.getSetCookie() is the Node 22 / undici way to read multi-valued
  // set-cookie headers, jsdom's older polyfill exposes only Headers.get() which
  // returns the first set-cookie value as a string, so we fall back to that.
  const headersWithGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  const setCookies = headersWithGetSetCookie.getSetCookie
    ? headersWithGetSetCookie.getSetCookie()
    : [headers.get('set-cookie')].filter((c): c is string => Boolean(c));
  if (setCookies.length === 0) {
    throw new Error(`${errorMessage}: no 'set-cookie' header, response.data: ${body}`);
  }

  const cookie = parseCookie(setCookies[0]);
  if (!cookie) {
    throw new Error(errorMessage);
  }

  return cookie;
};

const getCloudUrl = (hostname: string, pathname: string) => {
  return Url.format({
    protocol: 'https',
    hostname,
    pathname,
  });
};

export const createCloudSession = async (params: CreateSamlSessionParams): Promise<string> => {
  const { hostname, email, password, log, onLoginStart } = params;
  const retryBudgetMs = params.retryBudgetMs ?? DEFAULT_CLOUD_LOGIN_RETRY_BUDGET_MS;
  if (!Number.isFinite(retryBudgetMs) || retryBudgetMs <= 0) {
    throw new Error(`Invalid Cloud login retry budget: ${retryBudgetMs}`);
  }
  const cloudLoginUrl = getCloudUrl(hostname, '/api/v1/saas/auth/_login');
  const deadline = Date.now() + retryBudgetMs;
  const finishLogin = onLoginStart?.();
  let attempts = 0;
  try {
    while (true) {
      attempts++;
      const controller = new AbortController();
      const timeoutId = setTimeout(
        () => controller.abort(),
        Math.min(REQUEST_TIMEOUT_MS, Math.max(1, deadline - Date.now()))
      );
      try {
        const sessionResponse = await fetch(cloudLoginUrl, {
          method: 'POST',
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify({ email, password }),
          redirect: 'manual',
          signal: controller.signal,
        });
        if (sessionResponse.status !== 200) {
          const retryAfter = sessionResponse.headers.get('retry-after');
          const requestId = sessionResponse.headers.get('x-request-id');
          await sessionResponse.body?.cancel().catch(() => {});
          throw Object.assign(
            new Error(
              `Failed to create the new cloud session: 'POST ${cloudLoginUrl}' returned ${sessionResponse.status}` +
                (requestId ? `; X-Request-ID: ${requestId}` : '') +
                (retryAfter ? `; Retry-After: ${retryAfter}` : '')
            ),
            {
              kind: 'cloud-login-http' as const,
              status: sessionResponse.status,
              retryAfterMs: parseRetryAfter(retryAfter),
            }
          );
        }

        const data = (await sessionResponse.json()) as Record<string, unknown> | null;
        const token = data?.token;
        if (typeof token === 'string' && token.length > 0) return token;

        const keysToRedact = ['user_id', 'okta_session_id'];
        if (data !== null && typeof data === 'object') {
          Object.keys(data).forEach((key) => {
            if (keysToRedact.includes(key)) data[key] = 'REDACTED';
          });
          log.error(`Error occurred, cloud login response: \n${JSON.stringify(data)}`);
          if (data.mfa_required === true) {
            throw new Error(
              'Failed to create the new cloud session: MFA must be disabled for the test account'
            );
          }
        }
        throw new Error(
          `Failed to create the new cloud session: token is missing in response data\n${JSON.stringify(data)}`
        );
      } catch (error) {
        clearTimeout(timeoutId);
        const retryable = isCloudLoginHttpError(error)
          ? error.status === 429 || error.status >= 500
          : error instanceof TypeError || (error instanceof Error && error.name === 'AbortError');
        if (!retryable) throw error;

        const remainingMs = deadline - Date.now();
        const backoffCapMs = Math.min(
          MAX_RETRY_DELAY_MS,
          INITIAL_RETRY_DELAY_MS * 2 ** Math.min(attempts - 1, 15)
        );
        const jitteredDelayMs = Math.round(backoffCapMs / 2 + (Math.random() * backoffCapMs) / 2);
        const retryAfterMs = isCloudLoginHttpError(error) ? error.retryAfterMs : undefined;
        const waitMs = Math.max(
          jitteredDelayMs,
          retryAfterMs === undefined ? 0 : retryAfterMs + Math.round(Math.random() * 1_000)
        );
        if (waitMs >= remainingMs) {
          log.error(
            `Cloud login retry budget exhausted after ${attempts} attempt(s): ${String(error)}`
          );
          throw error;
        }
        log.warning(`${String(error)}\nWaiting ${waitMs} ms before the next attempt`);
        await delay(waitMs);
      } finally {
        clearTimeout(timeoutId);
      }
    }
  } finally {
    finishLogin?.();
  }
};

export const createSAMLRequest = async (
  kbnUrl: string,
  kbnVersion: string,
  log: ToolingLog,
  providerName: string = 'cloud-saml-kibana'
) => {
  const url = kbnUrl + '/internal/security/login';
  let samlResponse: Response;
  try {
    samlResponse = await fetch(url, {
      method: 'POST',
      headers: {
        'kbn-version': kbnVersion,
        'x-elastic-internal-origin': 'Kibana',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        providerType: 'saml',
        providerName,
        currentURL: kbnUrl + '/login?next=%2F"',
      }),
      redirect: 'manual',
    });
  } catch (ex) {
    log.error('Failed to create SAML request');
    throw ex;
  }

  const bodyText = await samlResponse.text();
  const cookie = getCookieFromResponseHeaders(
    samlResponse.headers,
    bodyText,
    'Failed to parse cookie from SAML response headers'
  );

  let location: string | undefined;
  try {
    location = (JSON.parse(bodyText) as { location?: string }).location;
  } catch {
    // body is not JSON, location stays undefined
  }
  if (!location) {
    throw new Error(`Failed to get location from SAML response data: ${bodyText}`);
  }
  if (!isValidUrl(location)) {
    throw new Error(`Location from Kibana SAML request is not a valid url: ${location}`);
  }
  return { location, sid: cookie.value };
};

export const createSAMLResponse = async (params: SAMLResponseValueParams) => {
  const { location, ecSession, email, kbnHost, log } = params;
  let samlResponse: Response;
  try {
    samlResponse = await fetch(location, {
      headers: {
        Cookie: `ec_session=${ecSession}`,
      },
      redirect: 'manual',
    });
  } catch (err) {
    log.error(`Create SAML Response (${location}) failed: ${err.message}`);
    throw err;
  }

  const responseStatus = samlResponse.status;
  const requestId = samlResponse.headers.get('x-request-id') || 'not found';
  if (!samlResponse.ok) {
    const locationHeader = samlResponse.headers.get('location');
    const message =
      `Create SAML Response (${location}) failed with status code ${responseStatus}: ${await samlResponse.text()}.\nX-Request-ID: ${requestId}` +
      (locationHeader ? `\nLocation: ${locationHeader}` : '');
    log.error(message);
    if (
      responseStatus === 401 ||
      responseStatus === 403 ||
      (responseStatus >= 300 && responseStatus < 400)
    ) {
      throw cloudSessionRejected(message);
    }
    throw new Error(message);
  }

  const value = cheerio
    .load(await samlResponse.text())('input')
    .attr('value');

  if (!value) {
    const hostname = new URL(location).hostname;
    throw cloudSessionRejected(
      `Failed to parse SAML response value.\nMost likely the '${email}' user has no access to the cloud deployment.
Login to ${hostname} with the user from '.ftr/role_users.json' file and try to load
${kbnHost} in the same window.`
    );
  }

  return value;
};

export const finishSAMLHandshake = async ({
  kbnHost,
  samlResponse,
  sid,
  log,
  maxRetryCount = 3,
}: SAMLCallbackParams) => {
  const encodedResponse = encodeURIComponent(samlResponse);
  const url = kbnHost + '/api/security/saml/callback';
  const requestInit: RequestInit = {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...(sid ? { Cookie: `sid=${sid}` } : {}),
    },
    body: `SAMLResponse=${encodedResponse}`,
    redirect: 'manual',
  };

  let attemptsLeft = maxRetryCount + 1;
  while (attemptsLeft > 0) {
    try {
      const authResponse = await fetch(url, requestInit);
      // SAML callback should return 302
      if (authResponse.status === 302) {
        return getCookieFromResponseHeaders(
          authResponse.headers,
          await authResponse.text(),
          'Failed to get cookie from SAML callback response'
        );
      }

      throw new Error(`SAML callback failed: expected 302, got ${authResponse.status}`, {
        cause: {
          status: authResponse.status, // use response status to retry on 5xx errors
        },
      });
    } catch (ex) {
      // retry for 5xx errors
      if (ex?.cause?.status >= 500) {
        if (--attemptsLeft > 0) {
          // randomize delay to avoid retrying API call in parallel workers concurrently
          const attemptDelay = randomInt(500, 2_500);
          // log only error message
          log.error(`${ex.message}\nWaiting ${attemptDelay} ms before the next attempt`);
          await delay(attemptDelay);
        } else {
          throw new Error(`Retry failed after ${maxRetryCount + 1} attempts: ${ex.message}`);
        }
      } else {
        // exit for non 5xx errors
        // Logging the `Cookie: sid=xxxx` header is safe here since it’s an intermediate, non-authenticated cookie that cannot be reused if leaked.
        log.error(`Request sent: ${util.inspect({ url, ...requestInit })}`);
        throw ex;
      }
    }
  }

  // should never be reached
  throw new Error(`Failed to complete SAML handshake callback`);
};

export const getSecurityProfile = async ({
  kbnHost,
  cookie,
  log,
}: {
  kbnHost: string;
  cookie: Cookie;
  log: ToolingLog;
}) => {
  const url = kbnHost + '/internal/security/me';
  let meResponse: Response;
  try {
    meResponse = await fetch(url, {
      headers: {
        Cookie: cookie.cookieString(),
        'x-elastic-internal-origin': 'Kibana',
        'content-type': 'application/json',
      },
    });
  } catch (ex) {
    log.error('Failed to fetch user profile data');
    throw ex;
  }

  if (!meResponse.ok) {
    throw new Error(`${meResponse.status}:${await meResponse.text()}`);
  }

  return (await meResponse.json()) as UserProfile;
};

export const createCloudSAMLSession = async (params: CloudSamlSessionParams) => {
  const { hostname, email, password, kbnHost, kbnVersion, log, sessionCache } = params;
  const cacheKey = { hostname, email };

  // Only Cloud authentication rejection invalidates a cached token. Transient Cloud and Kibana
  // failures leave it available for the next test.
  const createSessionFromCachedToken = async (ecSession: string) => {
    const { location, sid } = await createSAMLRequest(kbnHost, kbnVersion, log);

    let samlResponse: string;
    try {
      samlResponse = await createSAMLResponse({ location, ecSession, email, kbnHost, log });
    } catch (err) {
      if (!isCloudSessionRejected(err)) throw err;
      log.warning(
        `Cached cloud session for '${email}' did not work, creating the new one: ${err.message}`
      );
      return undefined;
    }

    const cookie = await finishSAMLHandshake({ kbnHost, samlResponse, sid, log });
    return new Session(cookie, email);
  };

  const cachedSession = params.forceNewSession ? undefined : await sessionCache?.get(cacheKey);
  if (cachedSession) {
    const session = await createSessionFromCachedToken(cachedSession);
    if (session) {
      return session;
    }

    const refreshedToken = await sessionCache?.get(cacheKey);
    if (refreshedToken && refreshedToken !== cachedSession) {
      const refreshedSession = await createSessionFromCachedToken(refreshedToken);
      if (refreshedSession) return refreshedSession;
    }
  }

  const ecSession = await createCloudSession({
    hostname,
    email,
    password,
    log,
    retryBudgetMs: params.cloudLoginRetryBudgetMs,
    onLoginStart: params.onCloudLoginStart,
  });
  await sessionCache?.set(cacheKey, ecSession);

  const { location, sid } = await createSAMLRequest(kbnHost, kbnVersion, log);
  const samlResponse = await createSAMLResponse({ location, ecSession, email, kbnHost, log });
  const cookie = await finishSAMLHandshake({ kbnHost, samlResponse, sid, log });
  return new Session(cookie, email);
};

export const createLocalSAMLSession = async (params: LocalSamlSessionParams) => {
  const { username, email, fullname, role, kbnHost, serverless, log } = params;
  const samlResponse = await createMockedSAMLResponse({
    username,
    full_name: fullname,
    email,
    roles: [role],
    serverless,
  });
  const cookie = await finishSAMLHandshake({ kbnHost, samlResponse, log });
  return new Session(cookie, email);
};

/**
 * Creates a Cloud session through a custom SAML realm that trusts the mock IdP. The login is
 * SP-initiated because Kibana stops at the first SAML provider that fails an IdP-initiated login.
 */
export const createCustomRealmSAMLSession = async (params: CustomRealmSamlSessionParams) => {
  const { providerName, username, email, fullname, role, kbnHost, kbnVersion, log } = params;
  const { location, sid } = await createSAMLRequest(kbnHost, kbnVersion, log, providerName);

  const authnRequest = await parseSAMLRequest(location);
  if (!authnRequest) {
    throw new Error(
      `Failed to parse SAML AuthnRequest from '${providerName}' redirect: ${location}`
    );
  }

  const samlResponse = await createMockedSAMLResponse({
    authnRequestId: authnRequest.requestId,
    acsUrl: authnRequest.acsUrl ?? `${kbnHost}/api/security/saml/callback`,
    username,
    full_name: fullname,
    email,
    roles: [role],
  });

  try {
    const cookie = await finishSAMLHandshake({ kbnHost, samlResponse, sid, log });
    return new Session(cookie, email);
  } catch (ex) {
    if (ex?.cause?.status === 401) {
      throw new Error(
        `${ex.message}\nThe '${providerName}' SAML realm rejected the mock IdP response. Make sure the IdP metadata ` +
          `configured for the realm contains the certificate from '@kbn/dev-utils' (certs/kibana.crt) used to sign it.`,
        { cause: ex }
      );
    }
    throw ex;
  }
};
