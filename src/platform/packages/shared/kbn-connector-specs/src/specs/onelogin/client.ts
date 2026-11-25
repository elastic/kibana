/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Request plumbing for the OneLogin connector: base URL, bounded retries and error mapping.
 *
 * OneLogin answers in two envelopes: API v2 `{ statusCode, name, message }` and API v1
 * `{ status: { error, code, type, message } }`. Both are turned into one readable message.
 */

import type { AxiosError, AxiosResponse } from 'axios';
import type { ActionContext } from '../../connector_spec';

// Letters, digits and hyphens; no leading or trailing hyphen (DNS label rules).
export const SUBDOMAIN_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export const MAX_ATTEMPTS = 3;
export const REQUEST_TIMEOUT_MS = 60_000;
// Kibana ends a direct execute call at about 120 s; retries and waits stay inside 100 s.
export const TOTAL_BUDGET_MS = 100_000;
export const MAX_RETRY_DELAY_MS = 30_000;
const BACKOFF_MS = [2_000, 5_000, 15_000];
const RETRY_JITTER_MAX_MS = 500;
// A retry is not started unless at least this much of the budget is left for the request.
const MIN_REQUEST_BUDGET_MS = 5_000;
const MAX_VENDOR_MESSAGE_LENGTH = 500;

const READ_RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
// A state-changing call is retried only when OneLogin rejected it before processing it.
const WRITE_RETRY_STATUSES = new Set([429]);

/** Wrapped so tests can replace waiting without fake timers. */
export const clock = {
  now: (): number => Date.now(),
  sleep: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
};

export class OneLoginApiError extends Error {
  public readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'OneLoginApiError';
    this.status = status;
  }
}

export interface OneLoginErrorContext {
  /** The user the call is about, for a "user not found" message. */
  userId?: number;
  /** The OneLogin API credential scope the action needs, for a 401 message. */
  requiredScope?: string;
  /** Values (passwords) that must never appear in an error message. */
  redact?: string[];
}

export interface OneLoginRequest {
  method: 'GET' | 'PUT' | 'DELETE';
  /** Path from the API root, for example `/api/2/users`. */
  path: string;
  params?: Record<string, string | number | boolean | undefined>;
  data?: unknown;
  /** True for calls that change state in OneLogin: retried only on 429. */
  mutating?: boolean;
}

interface OneLoginConfig {
  subdomain?: string;
  apiUrl?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `https://{subdomain}.onelogin.com`, or the configured API URL override. */
export const getBaseUrl = (ctx: ActionContext): string => {
  const config = (ctx.config ?? {}) as OneLoginConfig;
  const apiUrl = config.apiUrl?.trim();
  if (apiUrl) {
    let url: URL;
    try {
      url = new URL(apiUrl);
    } catch {
      throw new Error('OneLogin API URL is not a valid URL.');
    }
    const hasPath = url.pathname !== '/' && url.pathname !== '';
    // http is accepted only for a loopback host (a local test server).
    const schemeAllowed =
      url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
    if (!schemeAllowed || hasPath || url.search || url.hash || url.username) {
      throw new Error(
        'OneLogin API URL must be an https URL without a path, for example https://acme.onelogin.com (http only for localhost).'
      );
    }
    return url.origin;
  }
  const subdomain = (config.subdomain ?? '').trim().toLowerCase();
  if (!SUBDOMAIN_PATTERN.test(subdomain)) {
    throw new Error(
      'OneLogin subdomain must contain only letters, digits and hyphens, for example acme for https://acme.onelogin.com.'
    );
  }
  return `https://${subdomain}.onelogin.com`;
};

/** Reads a response header from an AxiosHeaders instance or a plain object. */
export const getHeader = (headers: unknown, name: string): string | undefined => {
  if (!headers || typeof headers !== 'object') {
    return undefined;
  }
  const getter = (headers as { get?: unknown }).get;
  const value =
    typeof getter === 'function'
      ? getter.call(headers, name)
      : Object.entries(headers as Record<string, unknown>).find(
          ([key]) => key.toLowerCase() === name.toLowerCase()
        )?.[1];
  if (Array.isArray(value)) {
    return value.length > 0 ? String(value[0]) : undefined;
  }
  return value === undefined || value === null || value === '' ? undefined : String(value);
};

const parseSeconds = (value: string | undefined, now: number): number | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    // A value this large is an epoch timestamp rather than a number of seconds to wait.
    return seconds > 1_000_000_000 ? Math.max(0, seconds * 1000 - now) : seconds * 1000;
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
};

/** Retry-After, then X-RateLimit-Reset, then the backoff schedule; jittered and capped. */
export const getRetryDelayMs = (headers: unknown, attempt: number): number => {
  const now = clock.now();
  const fromHeaders =
    parseSeconds(getHeader(headers, 'retry-after'), now) ??
    parseSeconds(getHeader(headers, 'x-ratelimit-reset'), now);
  const base =
    fromHeaders !== undefined && fromHeaders > 0
      ? fromHeaders
      : BACKOFF_MS[Math.min(Math.max(attempt - 1, 0), BACKOFF_MS.length - 1)];
  const jitter = Math.floor(Math.random() * RETRY_JITTER_MAX_MS);
  return Math.min(MAX_RETRY_DELAY_MS, base + jitter);
};

const redactValues = (text: string, redact: string[] = []): string =>
  redact
    .filter((value) => value.length > 0)
    .reduce((acc, v) => acc.split(v).join('[REDACTED]'), text);

/** OneLogin's own message from a v2 or v1 error body. */
export const getVendorMessage = (data: unknown, redact?: string[]): string | undefined => {
  let message: string | undefined;
  if (typeof data === 'string') {
    message = data.trim() || undefined;
  } else if (isRecord(data)) {
    const status = isRecord(data.status) ? data.status : undefined;
    const candidate = [data.message, status?.message, data.error_description, data.error].find(
      (value) => typeof value === 'string' && value.trim() !== ''
    );
    message = typeof candidate === 'string' ? candidate : JSON.stringify(data);
  }
  if (message === undefined) {
    return undefined;
  }
  const safe = redactValues(message, redact);
  return safe.length > MAX_VENDOR_MESSAGE_LENGTH
    ? `${safe.slice(0, MAX_VENDOR_MESSAGE_LENGTH)}...`
    : safe;
};

export const formatOneLoginError = (
  error: unknown,
  errorContext: OneLoginErrorContext = {},
  options: { attempts?: number; mutating?: boolean } = {}
): OneLoginApiError => {
  const { userId, requiredScope, redact } = errorContext;
  const axiosError = error as AxiosError;
  const status = axiosError.response?.status;
  if (status === undefined) {
    const reason = redactValues(axiosError.message ?? String(error), redact);
    return new OneLoginApiError(`OneLogin request failed: ${reason}`);
  }
  const vendor = getVendorMessage(axiosError.response?.data, redact);
  const detail = vendor ? `: ${vendor}` : '';
  const attempts = options.attempts ?? 1;
  const afterAttempts = attempts > 1 ? ` after ${attempts} attempts` : '';

  if (status === 401) {
    const scopeHint = requiredScope ? ` This action needs the ${requiredScope} scope.` : '';
    if (vendor && /insufficient permission/i.test(vendor)) {
      return new OneLoginApiError(
        `OneLogin denied the request (401 Insufficient Permission): the API credential's scope does not allow this action.${scopeHint}`,
        status
      );
    }
    return new OneLoginApiError(
      `OneLogin authentication failed (401)${detail}. Check the client ID, client secret and token URL, and the API credential's scope.${scopeHint} An expired access token is discarded, so running the action again requests a new one.`,
      status
    );
  }
  if (status === 404 && userId !== undefined) {
    return new OneLoginApiError(`User ${userId} was not found in OneLogin (404)`, status);
  }
  if (status === 429) {
    return new OneLoginApiError(
      `OneLogin rate limit reached (429)${afterAttempts}${detail}`,
      status
    );
  }
  if (status >= 500) {
    const outcome = options.mutating
      ? ' The change may or may not have been applied; check the user with getUser before trying again.'
      : '';
    return new OneLoginApiError(
      `OneLogin server error (${status})${afterAttempts}${detail}.${outcome}`,
      status
    );
  }
  const prefix: Record<number, string> = {
    400: 'OneLogin rejected the request',
    403: 'OneLogin denied access to this user',
    404: 'OneLogin resource was not found',
    422: 'OneLogin could not apply the change',
  };
  return new OneLoginApiError(
    `${prefix[status] ?? 'OneLogin request failed'} (${status})${detail}`,
    status
  );
};

const compactParams = (
  params: OneLoginRequest['params']
): Record<string, string | number | boolean> | undefined => {
  if (!params) {
    return undefined;
  }
  const entries = Object.entries(params).filter(([, value]) => value !== undefined) as Array<
    [string, string | number | boolean]
  >;
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
};

/**
 * Sends one OneLogin API call. Reads are retried on 429 and 5xx, state-changing calls only on
 * 429, at most MAX_ATTEMPTS times in total and within TOTAL_BUDGET_MS. Other errors are thrown
 * at once as a OneLoginApiError with OneLogin's message.
 */
export const oneLoginRequest = async <T = unknown>(
  ctx: ActionContext,
  request: OneLoginRequest,
  errorContext: OneLoginErrorContext = {}
): Promise<AxiosResponse<T>> => {
  const baseUrl = getBaseUrl(ctx);
  const retryStatuses = request.mutating ? WRITE_RETRY_STATUSES : READ_RETRY_STATUSES;
  const deadline = clock.now() + TOTAL_BUDGET_MS;
  const params = compactParams(request.params);

  for (let attempt = 1; ; attempt++) {
    const remaining = Math.max(1, deadline - clock.now());
    try {
      return await ctx.client.request<T>({
        method: request.method,
        url: `${baseUrl}${request.path}`,
        ...(params ? { params } : {}),
        ...(request.data !== undefined ? { data: request.data } : {}),
        timeout: Math.min(REQUEST_TIMEOUT_MS, remaining),
      });
    } catch (error) {
      const response = (error as AxiosError).response;
      const status = response?.status;
      const failure = () =>
        formatOneLoginError(error, errorContext, { attempts: attempt, mutating: request.mutating });
      if (status === undefined || !retryStatuses.has(status) || attempt >= MAX_ATTEMPTS) {
        throw failure();
      }
      const delayMs = getRetryDelayMs(response?.headers, attempt);
      if (clock.now() + delayMs > deadline - MIN_REQUEST_BUDGET_MS) {
        throw failure();
      }
      ctx.log.debug(
        `OneLogin ${request.method} ${
          request.path
        } returned ${status}; retrying in ${delayMs} ms (attempt ${attempt + 1} of ${MAX_ATTEMPTS})`
      );
      await clock.sleep(delayMs);
    }
  }
};

/** API v1 can answer 200 with `status.error: true`; treat that as a failure. */
export const assertV1Success = (data: unknown, errorContext: OneLoginErrorContext = {}): string => {
  const status = isRecord(data) && isRecord(data.status) ? data.status : undefined;
  const message =
    typeof status?.message === 'string' && status.message !== '' ? status.message : 'Success';
  if (status?.error === true) {
    const code = typeof status.code === 'number' ? status.code : 200;
    throw new OneLoginApiError(
      `OneLogin rejected the request (${code}): ${redactValues(message, errorContext.redact)}`,
      code
    );
  }
  return message;
};

export const userPath = (userId: number, suffix = ''): string =>
  `/api/2/users/${encodeURIComponent(String(userId))}${suffix}`;

export const userPathV1 = (userId: number, suffix: string): string =>
  `/api/1/users/${encodeURIComponent(String(userId))}${suffix}`;
