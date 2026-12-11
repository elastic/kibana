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
import { withCloudLoginLock } from './cloud_login_lock';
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
// A rate limited endpoint is not helped by quick retries, so the first wait is not short.
const INITIAL_RETRY_DELAY_MS = 5_000;
const MAX_RETRY_DELAY_MS = 30_000;
/**
 * The least time a retry is given, raised to the slowest attempt so far: Cloud takes as long to
 * reject a request as to serve one, around 20 seconds while rate limiting, and an attempt that
 * cannot finish only spends the budget and reports its own timeout.
 */
const MIN_ATTEMPT_MS = 5_000;

interface CloudHttpError extends Error {
  kind: 'cloud-http';
  status: number;
  retryAfterMs?: number;
}

const isCloudHttpError = (error: unknown): error is CloudHttpError =>
  error instanceof Error && 'kind' in error && error.kind === 'cloud-http';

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

/** A failure to reach the server or to finish the request, as opposed to an error in our code. */
const isNetworkError = (error: unknown): boolean =>
  error instanceof Error &&
  (error.name === 'AbortError' ||
    (error instanceof TypeError && /fetch failed|terminated/.test(error.message)));

const isRetryable = (error: unknown): boolean =>
  isCloudHttpError(error) ? error.status === 429 || error.status >= 500 : isNetworkError(error);

/**
 * Runs a request to Elastic Cloud and repeats it while Cloud is rate limiting or failing,
 * until 'deadline'. Waits get longer with every attempt and are randomized, so that test processes
 * started together do not retry together. Anything else, such as a rejected password or session,
 * is thrown right away.
 */
const retryCloudRequest = async <T>({
  deadline,
  log,
  request,
}: {
  deadline: number;
  log: ToolingLog;
  request: (signal: AbortSignal) => Promise<T>;
}): Promise<T> => {
  let attempts = 0;
  let slowestAttemptMs = 0;
  while (true) {
    attempts++;
    const startedAt = Date.now();
    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      Math.min(REQUEST_TIMEOUT_MS, Math.max(1, deadline - startedAt))
    );
    try {
      return await request(controller.signal);
    } catch (error) {
      if (!isRetryable(error)) throw error;

      slowestAttemptMs = Math.max(slowestAttemptMs, Date.now() - startedAt);
      const minAttemptMs = Math.min(Math.max(MIN_ATTEMPT_MS, slowestAttemptMs), REQUEST_TIMEOUT_MS);
      const remainingMs = deadline - Date.now();
      const backoffCapMs = Math.min(
        MAX_RETRY_DELAY_MS,
        INITIAL_RETRY_DELAY_MS * 2 ** Math.min(attempts - 1, 15)
      );
      const jitteredDelayMs = Math.round(backoffCapMs / 2 + (Math.random() * backoffCapMs) / 2);
      const retryAfterMs = isCloudHttpError(error) ? error.retryAfterMs : undefined;
      // The wait Cloud asked for is kept in full. Our own backoff is shortened to leave time for
      // the attempt, so a short Retry-After does not end the budget with time left.
      const askedWaitMs =
        retryAfterMs === undefined ? 0 : retryAfterMs + Math.round(Math.random() * 1_000);
      const waitMs = Math.max(askedWaitMs, Math.min(jitteredDelayMs, remainingMs - minAttemptMs));
      if (waitMs <= 0 || waitMs + minAttemptMs > remainingMs) {
        log.error(
          `Cloud request retry budget exhausted after ${attempts} attempt(s): ${describeError(error)}`
        );
        throw error;
      }
      log.warning(
        `${describeError(error)}\nAttempt ${attempts} failed, waiting ${waitMs} ms before the next one ` +
          `(${retryAfterMs === undefined ? 'backoff' : 'Retry-After'}), ${remainingMs} ms of the retry budget left`
      );
      await delay(waitMs);
    } finally {
      clearTimeout(timeoutId);
    }
  }
};

/** The error message, with the code of the underlying network failure when there is one. */
const describeError = (error: unknown): string => {
  const cause = error instanceof Error ? error.cause : undefined;
  const code = cause instanceof Error && 'code' in cause ? String(cause.code) : undefined;
  return code ? `${String(error)} (${code})` : String(error);
};

const cloudHttpError = (message: string, response: Response): CloudHttpError => {
  const retryAfter = response.headers.get('retry-after');
  const requestId = response.headers.get('x-request-id');
  const isRateLimitedOrDown = response.status === 429 || response.status >= 500;
  return Object.assign(
    new Error(
      message +
        (requestId ? `; X-Request-ID: ${requestId}` : '') +
        // Say so when it is missing, to know whether Cloud tells us how long to wait
        (retryAfter
          ? `; Retry-After: ${retryAfter}`
          : isRateLimitedOrDown
            ? '; Retry-After: not sent'
            : '')
    ),
    {
      kind: 'cloud-http' as const,
      status: response.status,
      retryAfterMs: parseRetryAfter(retryAfter),
    }
  );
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
  const { hostname, email, password, log } = params;
  const retryBudgetMs = params.retryBudgetMs ?? DEFAULT_CLOUD_LOGIN_RETRY_BUDGET_MS;
  if (!Number.isFinite(retryBudgetMs) || retryBudgetMs <= 0) {
    throw new Error(`Invalid Cloud login retry budget: ${retryBudgetMs}`);
  }
  const cloudLoginUrl = getCloudUrl(hostname, '/api/v1/saas/auth/_login');

  return retryCloudRequest({
    deadline: params.deadline ?? Date.now() + retryBudgetMs,
    log,
    request: async (signal) => {
      const sessionResponse = await fetch(cloudLoginUrl, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
        redirect: 'manual',
        signal,
      });
      if (sessionResponse.status !== 200) {
        await sessionResponse.body?.cancel().catch(() => {});
        throw cloudHttpError(
          `Failed to create the new cloud session: 'POST ${cloudLoginUrl}' returned ${sessionResponse.status}`,
          sessionResponse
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
    },
  });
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

  const value = await retryCloudRequest({
    deadline: params.deadline ?? Date.now() + DEFAULT_CLOUD_LOGIN_RETRY_BUDGET_MS,
    log,
    request: async (signal) => {
      let samlResponse: Response;
      try {
        samlResponse = await fetch(location, {
          headers: {
            Cookie: `ec_session=${ecSession}`,
          },
          redirect: 'manual',
          signal,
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
        if (responseStatus === 429 || responseStatus >= 500) {
          throw cloudHttpError(message, samlResponse);
        }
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

      return cheerio
        .load(await samlResponse.text())('input')
        .attr('value');
    },
  });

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

/**
 * Logs in to Elastic Cloud and trades the token it returns for a Kibana session.
 *
 * Two credentials are at play. The Cloud session token, sent as the `ec_session` cookie, is what
 * Elastic Cloud issues for the user's email and password. It serves one request, fetching a SAML
 * assertion, since Elastic Cloud is the identity provider for the deployment, and it is shared
 * between test processes through the disk cache because the login behind it is rate limited. The
 * Kibana session cookie (`sid`) comes out of the SAML handshake and is never cached on disk, so one
 * Cloud session token yields as many independent Kibana sessions as there are handshakes.
 */
export const createCloudSAMLSession = async (params: CloudSamlSessionParams) => {
  const { hostname, email, password, kbnHost, kbnVersion, log, sessionCache } = params;
  const cacheKey = { hostname, email };
  // One budget for the whole session: a login and the SAML response that follows it are requests to
  // the same rate limited Cloud host, and together they must fit in the time a test has for them.
  const deadline =
    Date.now() + (params.cloudLoginRetryBudgetMs ?? DEFAULT_CLOUD_LOGIN_RETRY_BUDGET_MS);

  const createSessionFromToken = async (ecSession: string) => {
    const { location, sid } = await createSAMLRequest(kbnHost, kbnVersion, log);
    const samlResponse = await createSAMLResponse({
      location,
      ecSession,
      email,
      kbnHost,
      log,
      deadline,
    });
    const cookie = await finishSAMLHandshake({ kbnHost, samlResponse, sid, log });
    return new Session(cookie, email);
  };

  // Tokens Cloud has rejected during this call, so that it is not worth trying them again.
  const rejectedTokens = new Set<string>();

  /**
   * Returns nothing when the token is missing or Cloud rejects it, so that the caller can go and
   * get another one. Only an authentication rejection discards a token, transient Cloud and Kibana
   * failures leave it in the cache for the next test.
   */
  const trySessionFromToken = async (ecSession: string | undefined) => {
    if (!ecSession || rejectedTokens.has(ecSession)) return undefined;
    try {
      return await createSessionFromToken(ecSession);
    } catch (err) {
      if (!isCloudSessionRejected(err)) throw err;
      rejectedTokens.add(ecSession);
      log.warning(
        `Cached cloud session for '${email}' did not work, creating the new one: ${err.message}`
      );
      return undefined;
    }
  };

  const logIn = async () => {
    const ecSession = await createCloudSession({
      hostname,
      email,
      password,
      log,
      retryBudgetMs: params.cloudLoginRetryBudgetMs,
      deadline,
    });
    await sessionCache?.set(cacheKey, ecSession);
    return ecSession;
  };

  const cachedToken = await sessionCache?.get(cacheKey);
  const cachedSession = await trySessionFromToken(cachedToken);
  if (cachedSession) return cachedSession;

  if (cachedToken) {
    // another worker may have replaced the rejected token while we were trying it
    const refreshedSession = await trySessionFromToken(await sessionCache?.get(cacheKey));
    if (refreshedSession) return refreshedSession;
  }

  if (!sessionCache) return createSessionFromToken(await logIn());

  // Workers miss the cache together, and without the lock they would all log in as this user at
  // once and rate limit each other. One of them logs in while the rest wait for the token it
  // caches. The lock covers the login only, so the handshakes that follow still run in parallel.
  const lock = { dir: sessionCache.dir, key: `${hostname}|${email}`, deadline, log };
  const sharedToken = await withCloudLoginLock(lock, async () => {
    const token = await sessionCache.get(cacheKey);
    return token && !rejectedTokens.has(token) ? token : logIn();
  });

  const sharedSession = await trySessionFromToken(sharedToken);
  if (sharedSession) return sharedSession;

  // the token the other worker shared was rejected too, log in for ourselves
  return createSessionFromToken(await withCloudLoginLock(lock, logIn));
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
