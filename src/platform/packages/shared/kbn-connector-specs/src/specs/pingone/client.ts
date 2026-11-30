/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError, AxiosResponse, RawAxiosRequestHeaders } from 'axios';
import type { ActionContext } from '../../connector_spec';
import {
  API_PREFIX,
  DEFAULT_API_URL,
  NEXT_LINK_MAX,
  PERMISSIONS,
  REQUEST_TIMEOUT_MS,
  UUID_PATTERN,
  VENDOR,
} from './constants';

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';
export type Params = Record<string, string | number | undefined>;

/** Hosts on the same machine (local test servers): the only hosts that may use plain http. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** True for https, or plain http on a loopback host. */
export const isAllowedScheme = (url: URL): boolean => {
  if (url.protocol !== 'https:') {
    return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
  }
  return true;
};

/** Returns why an API URL cannot be used, or undefined when it is a usable API origin. */
export const apiUrlProblem = (raw: string): string | undefined => {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return `${VENDOR} API URL is not a valid URL: ${raw}`;
  }
  if (!isAllowedScheme(parsed)) {
    return `${VENDOR} API URL must use https.`;
  }
  if (parsed.username || parsed.password) {
    return `${VENDOR} API URL must not contain a user name or password.`;
  }
  const example = `for example ${parsed.protocol}//${parsed.host}`;
  // A parsed URL holds "?" only in its query and "#" only in its fragment, even an empty one.
  if (raw.includes('?') || raw.includes('#')) {
    return `${VENDOR} API URL must not have a query string or fragment. Give only the API address, ${example}.`;
  }
  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    return `${VENDOR} API URL must not have a path (${parsed.pathname}); the connector adds ${API_PREFIX}. Give only the API address, ${example}.`;
  }
  return undefined;
};

/** Returns why a token URL cannot be used, or undefined when it is usable. */
export const tokenUrlProblem = (raw: string): string | undefined => {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return `${VENDOR} token URL is not a valid URL`;
  }
  if (!isAllowedScheme(parsed)) return `${VENDOR} token URL must use https.`;
  if (parsed.username || parsed.password || raw.includes('?') || raw.includes('#')) {
    return `${VENDOR} token URL must not contain a user name, password, query string or fragment.`;
  }
  if (!/\/as\/token\/?$/.test(parsed.pathname)) {
    return `${VENDOR} token URL must end in /as/token, for example https://auth.pingone.com/your-environment-id/as/token.`;
  }
  return undefined;
};

/** The region API origin from the connector config; Kibana's allowed hosts list checks the host. */
export const getApiOrigin = (ctx: ActionContext): string => {
  const raw =
    (typeof ctx.config?.apiUrl === 'string' ? ctx.config.apiUrl.trim() : '') || DEFAULT_API_URL;
  const problem = apiUrlProblem(raw);
  if (problem) throw new Error(problem);
  return new URL(raw).origin;
};

/** The configured environment ID, checked again here because every path starts with it. */
export const getEnvironmentId = (ctx: ActionContext): string => {
  const raw = typeof ctx.config?.environmentId === 'string' ? ctx.config.environmentId.trim() : '';
  if (!UUID_PATTERN.test(raw)) {
    throw new Error(`${VENDOR} environment ID must be a UUID; check the connector settings.`);
  }
  return raw;
};

/** Path below /v1 of the configured environment, with an optional user path appended. */
export const environmentPath = (ctx: ActionContext): string =>
  `/environments/${encodeURIComponent(getEnvironmentId(ctx))}`;

export const userPath = (ctx: ActionContext, userId: string): string =>
  `${environmentPath(ctx)}/users/${encodeURIComponent(userId)}`;

export const getHeader = (
  response: AxiosResponse | undefined,
  name: string
): string | undefined => {
  const headers = (response?.headers ?? {}) as Record<string, unknown>;
  const value = headers[name.toLowerCase()] ?? headers[name];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
};

interface VendorErrorBody {
  code?: string;
  message?: string;
  details?: Array<{ code?: string; target?: string; message?: string }>;
}

const truncate = (text: string, max = 1000): string =>
  text.length > max ? `${text.slice(0, max)}...` : text;

/** The top-level code and every detail code of PingOne's error envelope. */
export const errorCodes = (data: unknown): string[] => {
  if (!data || typeof data !== 'object') return [];
  const body = data as VendorErrorBody;
  const details = Array.isArray(body.details) ? body.details : [];
  return [body.code, ...details.map((detail) => detail?.code)].filter(
    (code): code is string => typeof code === 'string' && code !== ''
  );
};

/** Reads `{ code, message, details[] }`, PingOne's error envelope. */
export const describeError = (data: unknown): string => {
  if (data === undefined || data === null || data === '') return 'no details';
  if (typeof data === 'string') return truncate(data);
  const body = data as VendorErrorBody;
  if (body.code || body.message) {
    const details = (Array.isArray(body.details) ? body.details : [])
      .map((detail) => [detail?.code, detail?.target, detail?.message].filter(Boolean).join(' '))
      .filter(Boolean);
    const head = [body.code, body.message].filter(Boolean).join(' ');
    return truncate(details.length > 0 ? `${head} (${details.join('; ')})` : head);
  }
  return truncate(JSON.stringify(data));
};

/** Added to a failed state-changing request whose outcome is unknown (no answer read, or a 5xx). */
const MAYBE_APPLIED = 'The change may already have been applied; check before repeating it.';
const DISABLED_HINT =
  'ACCOUNT_NOT_USABLE means the user is disabled: unlocking or forcing a password change does not enable a user; run enableUser first.';
const MEMBERSHIP_ACTIONS = new Set(['addUserToGroup', 'removeUserFromGroup']);

const statusMessage = (
  action: string,
  status: number,
  data: unknown,
  retryAfter: string | undefined,
  notFound: string | undefined,
  environmentId: string | undefined
): string => {
  const detail = describeError(data);
  // The detail as a sentence: PingOne messages usually end with a period already.
  const sentence = /[.!?]$/.test(detail) ? detail : `${detail}.`;
  const codes = errorCodes(data);
  switch (status) {
    case 400:
      return `${VENDOR} rejected the request (400): ${sentence}${
        codes.includes('ACCOUNT_NOT_USABLE') ? ` ${DISABLED_HINT}` : ''
      }`;
    case 401:
      if (codes.includes('ACCESS_FAILED') && MEMBERSHIP_ACTIONS.has(action)) {
        return `${VENDOR} refused ${action} (401 ACCESS_FAILED): ${sentence} ${VENDOR} does not allow this membership change for the acting identity, for example an administrator changing its own membership of a group that carries admin roles.`;
      }
      return `${VENDOR} rejected the access token (401): ${sentence} Check the client ID and secret, that the token URL and API URL are in the same region and environment, and that the worker application is enabled.`;
    case 403:
      return `${VENDOR} ${action} is not allowed (403): ${sentence} The worker application's role needs ${
        PERMISSIONS[action] ?? 'the permission of this action'
      } on this user's population.`;
    case 404:
      return `${VENDOR} could not find ${notFound ?? 'the resource'}${
        environmentId ? ` in environment ${environmentId}` : ''
      } (404): ${detail}`;
    case 429:
      return `${VENDOR} rate limit reached for ${action} (429): ${sentence} ${
        retryAfter ? `Retry after ${retryAfter} seconds.` : 'Try again later.'
      }`;
    default:
      return `${VENDOR} ${action} failed (${status}): ${detail}`;
  }
};

/** Why a request got no HTTP answer: a timeout, a response over the size limit, or the network error. */
const failureReason = (err: AxiosError, timeoutMs: number): string => {
  if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
    return `timed out after ${Math.round(timeoutMs / 1000)} s`;
  }
  if (/maxContentLength/i.test(err.message ?? '')) {
    return `the response is larger than the Kibana limit (xpack.actions.maxResponseContentLength): ${err.message}`;
  }
  return err.message;
};

export interface PingOneError extends Error {
  status?: number;
  statusCode?: number;
  vendorCodes?: string[];
  headers?: Record<string, unknown>;
  response?: { status: number; headers: Record<string, unknown> };
}

export interface ErrorContext {
  action: string;
  notFound?: string;
  environmentId?: string;
  timeoutMs?: number;
  mutating?: boolean;
}

/** Maps an HTTP failure to the connector's message, keeping the HTTP status and response headers. */
export const toPingOneError = (error: unknown, ectx: ErrorContext): PingOneError => {
  const err = error as AxiosError;
  if (!err?.isAxiosError && !err?.response) {
    return error instanceof Error ? error : new Error(String(error));
  }
  const status = err.response?.status;
  const unknownOutcome = ectx.mutating === true && (status === undefined || status >= 500);
  const suffix = unknownOutcome ? ` ${MAYBE_APPLIED}` : '';
  if (status === undefined) {
    return new Error(
      `${VENDOR} ${ectx.action} request failed: ${failureReason(
        err,
        ectx.timeoutMs ?? REQUEST_TIMEOUT_MS
      )}.${suffix}`
    );
  }
  const data = err.response?.data;
  const message = statusMessage(
    ectx.action,
    status,
    data,
    getHeader(err.response, 'retry-after'),
    ectx.notFound,
    ectx.environmentId
  );
  // The Kibana action executor reads error.response.status and error.response.headers (Retry-After).
  // Only the status, the vendor codes and a copy of the response headers are kept: never the request
  // config, which holds the access token.
  const headers = { ...((err.response?.headers ?? {}) as Record<string, unknown>) };
  return Object.assign(new Error(`${message}${suffix}`), {
    status,
    statusCode: status,
    vendorCodes: errorCodes(data),
    headers,
    response: { status, headers },
  });
};

/** The HTTP status of an error thrown by pingRequest, when PingOne answered. */
export const errorStatus = (error: unknown): number | undefined =>
  (error as PingOneError)?.response?.status;

/**
 * The timeout of a request: the wanted one, but never more than the {{kib}} setting the client was
 * built with (`xpack.actions.responseTimeout`), so a deployment that cancels slow requests sooner
 * keeps doing so.
 */
export const effectiveTimeout = (wantedMs: number, configuredMs: number | undefined): number =>
  typeof configuredMs === 'number' && configuredMs > 0
    ? Math.min(wantedMs, configuredMs)
    : wantedMs;

export interface PingOneRequest {
  action: string;
  method: HttpMethod;
  /** Path below /v1 with every caller value already encoded. */
  path?: string;
  /** An absolute URL checked by checkNextLink, sent unchanged. */
  url?: string;
  params?: Params;
  data?: unknown;
  headers?: RawAxiosRequestHeaders;
  mutating: boolean;
  /** Label for a 404, for example "user 1b2c...". */
  notFound?: string;
}

/** The query to send, without empty values; undefined when nothing is left. */
const dropEmpty = (params: Params = {}): Record<string, string | number> | undefined => {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
};

/**
 * Sends one request, with no retry and no redirect: a failure is thrown once with the HTTP status
 * and the response headers (Retry-After included), so the caller decides what to do next.
 */
export const pingRequest = async <T = unknown>(
  ctx: ActionContext,
  req: PingOneRequest
): Promise<AxiosResponse<T>> => {
  const environmentId = getEnvironmentId(ctx);
  const url = req.url ?? `${getApiOrigin(ctx)}${API_PREFIX}${req.path ?? ''}`;
  const timeoutMs = effectiveTimeout(REQUEST_TIMEOUT_MS, ctx.client.defaults?.timeout);
  try {
    return await ctx.client.request<T>({
      method: req.method,
      url,
      params: req.url ? undefined : dropEmpty(req.params),
      data: req.data,
      headers: req.headers,
      timeout: timeoutMs,
      // PingOne does not redirect API calls: a 3xx fails with its status, so the token goes nowhere else.
      maxRedirects: 0,
    });
  } catch (error) {
    throw toPingOneError(error, {
      action: req.action,
      notFound: req.notFound,
      environmentId,
      timeoutMs,
      mutating: req.mutating,
    });
  }
};

/** The query parameters PingOne puts in a next link (paging and expansion); no other key is followed. */
const NEXT_LINK_QUERY_KEYS = new Set(['cursor', 'limit', 'expand']);

/**
 * Checks a caller-supplied nextLink: it must be on the configured API host and on the action's own
 * path, so the access token is never sent anywhere else, its query may hold only PingOne's
 * paging parameters, so a caller cannot change the search, it must carry a nonempty cursor to
 * continue from, and it is no longer than the nextLink input allows. It does not prove that PingOne
 * issued the link. Returns the absolute URL to request.
 */
export const checkNextLink = (ctx: ActionContext, nextLink: string, path: string): string => {
  const origin = getApiOrigin(ctx);
  if (nextLink.trim().length > NEXT_LINK_MAX) {
    throw new Error(
      `nextLink must not be longer than ${NEXT_LINK_MAX} characters; pass the next value returned by this action unchanged`
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(nextLink.trim());
  } catch {
    throw new Error(
      'nextLink is not a valid absolute URL; pass the next value returned by this action'
    );
  }
  if (parsed.username || parsed.password) {
    throw new Error('nextLink must not contain a user name or password');
  }
  if (parsed.origin !== origin || parsed.pathname !== `${API_PREFIX}${path}`) {
    throw new Error(
      `nextLink must point to ${origin}${API_PREFIX}${path}; pass the next value returned by this action for the same user`
    );
  }
  const unknownKeys = [...new Set(parsed.searchParams.keys())].filter(
    (key) => !NEXT_LINK_QUERY_KEYS.has(key)
  );
  if (unknownKeys.length > 0) {
    throw new Error(
      `nextLink may carry only the cursor, limit and expand parameters, not ${unknownKeys
        .map((key) => (key === '' ? 'an empty name' : truncate(key, 50)))
        .join(', ')}; pass the next value returned by this action unchanged`
    );
  }
  if (!parsed.searchParams.get('cursor')?.trim()) {
    throw new Error(
      'nextLink must carry a cursor; pass the next value returned by this action unchanged'
    );
  }
  parsed.hash = '';
  return parsed.href;
};

interface HalPage {
  _links?: { next?: { href?: unknown } };
}

/** A link in one comparable form (absolute, sorted query, no fragment) to spot a repeated cursor. */
const normaliseLink = (link: string, base: string): string => {
  try {
    const parsed = new URL(link, base);
    parsed.hash = '';
    parsed.searchParams.sort();
    return parsed.href;
  } catch {
    return link;
  }
};

/**
 * PingOne's next link of a page, or null. A next link equal to the page that was read is dropped,
 * so a caller never reads the same page again in a loop.
 */
export const nextLinkOf = (
  ctx: ActionContext,
  data: unknown,
  requestedUrl: string
): string | null => {
  const href = (data as HalPage | undefined)?._links?.next?.href;
  if (typeof href !== 'string' || href.trim() === '') return null;
  const origin = getApiOrigin(ctx);
  return normaliseLink(href, origin) === normaliseLink(requestedUrl, origin) ? null : href;
};

/** The absolute URL of a first page, to compare it with a returned next link. */
export const pageUrl = (ctx: ActionContext, path: string, params: Params): string => {
  const link = new URL(`${getApiOrigin(ctx)}${API_PREFIX}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') link.searchParams.set(key, String(value));
  }
  return link.href;
};

/** Escapes a value for a double-quoted SCIM filter string. */
export const scimString = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** The items of a HAL collection (`_embedded.<name>`), or an empty list. */
export const embedded = (data: unknown, name: string): Array<Record<string, unknown>> => {
  const list = (data as { _embedded?: Record<string, unknown> } | undefined)?._embedded?.[name];
  return Array.isArray(list)
    ? list.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    : [];
};

/**
 * The list at `_embedded[name]` of an answer that must hold one. A list with only objects is returned
 * (it may be empty). A missing list is an empty one only when the answer says its count or size is 0;
 * anything else (no list, a list of something else, an entry that is not an object) throws `message`,
 * so a malformed 2xx answer is never read as "nothing found".
 */
export const embeddedList = (
  data: unknown,
  name: string,
  message: string
): Array<Record<string, unknown>> => {
  const body = (data && typeof data === 'object' ? data : {}) as {
    _embedded?: Record<string, unknown>;
    count?: unknown;
    size?: unknown;
  };
  const list = body._embedded?.[name];
  if (Array.isArray(list)) {
    if (list.every((item) => !!item && typeof item === 'object' && !Array.isArray(item))) {
      return list as Array<Record<string, unknown>>;
    }
  } else if (list === undefined && (body.count === 0 || body.size === 0)) {
    return [];
  }
  throw new Error(message);
};

/** A PingOne object without its HAL `_links` (and `_embedded`, unless kept). */
export const withoutLinks = (item: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(item).filter(([key]) => key !== '_links' && key !== '_embedded')
  );

export const numberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export const stringOrNull = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;
