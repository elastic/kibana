/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Request plumbing shared by every Microsoft Entra ID action: the Graph host of the configured
 * cloud, URL building, error messages, and nextLink checks.
 */

import type { AxiosError, AxiosRequestConfig, AxiosResponse } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { CLOUD_VALUES, DEFAULT_CLOUD, GRAPH_HOSTS, GRAPH_VERSION } from './constants';
import type { Cloud } from './constants';

export type QueryValue = string | number | boolean | undefined;
export type Query = Record<string, QueryValue>;

/**
 * A relative Graph path: RFC 3986 path characters minus ':' (so 'http://x' cannot be read as a
 * URL), plus %XX escapes. Leading '//', '..' and '.' segments and a version prefix are refused,
 * also when percent-encoded, and so is an encoded slash or backslash.
 */
export const RAW_PATH_PATTERN = /^\/(?:[A-Za-z0-9\-._~!$&'()*+,;=@/]|%[0-9A-Fa-f]{2})*$/;

const decodeSegment = (segment: string): string | undefined => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
};

export const isAllowedRawPath = (path: string): boolean => {
  if (!RAW_PATH_PATTERN.test(path) || path.includes('//')) return false;
  const segments = path.slice(1).split('/').map(decodeSegment);
  if (segments.some((s) => s === undefined || s === '.' || s === '..' || /[/\\]/.test(s))) {
    return false;
  }
  return !/^(v1\.0|beta)$/i.test(segments[0] ?? '');
};

/**
 * An id that is put into a URL path as one segment: '.', '..', a slash or backslash, and their
 * percent-encoded forms are refused, so the id cannot point the request at another route.
 */
export const isSafePathId = (value: string): boolean =>
  value !== '.' && value !== '..' && !/[/\\]|%(2e|2f|5c)/i.test(value);

/** Graph path segments of operations that create or return a credential (see CREDENTIAL_BODY_KEYS). */
const CREDENTIAL_SEGMENTS = new Set([
  'temporaryaccesspassmethods',
  'addpassword',
  'resetpassword',
  'changepassword',
]);

/** True when a raw Graph path calls an operation that creates or returns a credential. */
export const isCredentialPath = (path: string): boolean =>
  path
    .split('/')
    .map((segment) => (decodeSegment(segment) ?? segment).toLowerCase())
    .some((segment) => CREDENTIAL_SEGMENTS.has(segment));

export const PATH_ID_RULE = "Must be an id, not a path: '.', '..', '/' and '\\' are refused";

const isCloud = (value: unknown): value is Cloud =>
  (CLOUD_VALUES as readonly unknown[]).includes(value);

/** The Graph host of the configured cloud, for example https://graph.microsoft.com. */
export const getGraphOrigin = (ctx: ActionContext): string => {
  const cloud = ctx.config?.cloud ?? DEFAULT_CLOUD;
  if (!isCloud(cloud)) {
    throw new Error(`Unknown cloud ${String(cloud)}; choose one of ${CLOUD_VALUES.join(', ')}`);
  }
  return GRAPH_HOSTS[cloud];
};

/**
 * Path segment for a user. Graph reads a leading '$' as a system segment, so a
 * userPrincipalName starting with '$' goes in the users('...') key form.
 */
export const userSegment = (userId: string): string =>
  userId.startsWith('$')
    ? `users('${encodeURIComponent(userId.replace(/'/g, "''"))}')`
    : `users/${encodeURIComponent(userId)}`;

/** Builds `<origin>/<version><path>?<query>`. Values are percent-encoded; '$' keys stay literal. */
export const buildGraphUrl = (
  ctx: ActionContext,
  path: string,
  query: Query = {},
  version: string = GRAPH_VERSION
): string => {
  const parts = Object.entries(query)
    .filter((entry): entry is [string, string | number | boolean] => entry[1] !== undefined)
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key).replace(/^%24/, '$')}=${encodeURIComponent(String(value))}`
    );
  const search = parts.length ? `?${parts.join('&')}` : '';
  return `${getGraphOrigin(ctx)}/${version}${path}${search}`;
};

/** OData string literal: single quotes doubled. */
export const odataString = (value: string): string => `'${value.replace(/'/g, "''")}'`;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

interface GraphErrorBody {
  error?: { code?: string; message?: string };
}

export const getStatus = (error: unknown): number | undefined =>
  (error as AxiosError | undefined)?.response?.status;

interface DirectoryErrorBody {
  'odata.error'?: { code?: string; message?: string | { value?: string } };
}

/**
 * Some authentication method routes put a directory error, as a JSON string
 * ({"odata.error":{"code":...,"message":{"value":...}}}), in error.message. Returns its code and text.
 */
const parseDirectoryError = (text: string): { code?: string; message?: string } | undefined => {
  if (!text.trimStart().startsWith('{')) return undefined;
  let parsed: DirectoryErrorBody;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const inner = parsed?.['odata.error'];
  if (!inner || typeof inner !== 'object') return undefined;
  const message = typeof inner.message === 'string' ? inner.message : inner.message?.value;
  return typeof message === 'string' && message ? { code: inner.code, message } : undefined;
};

export const getGraphErrorDetail = (error: unknown): { code?: string; message?: string } => {
  const data = (error as AxiosError<GraphErrorBody> | undefined)?.response?.data;
  const code = data?.error?.code;
  const message = data?.error?.message;
  const directory = typeof message === 'string' ? parseDirectoryError(message) : undefined;
  if (directory) return { code: code ?? directory.code, message: directory.message };
  return { code, message };
};

export const isNotFound = (error: unknown): boolean => getStatus(error) === 404;

/**
 * A Graph error with a readable message. It keeps the HTTP response of the failed request, so the
 * status and the Retry-After header reach the caller.
 */
export class GraphRequestError extends Error {
  public readonly status?: number;

  constructor(
    message: string,
    public readonly response?: AxiosResponse
  ) {
    super(message);
    this.name = 'GraphRequestError';
    this.status = response?.status;
  }
}

export const toGraphError = (error: unknown, action: string): Error => {
  if (error instanceof GraphRequestError) return error;
  const response = (error as AxiosError | undefined)?.response;
  const status = response?.status;
  const { code, message } = getGraphErrorDetail(error);
  const detail = message ? `${code ? ` (${code})` : ''}: ${message}` : '';
  const prefix = `${action} failed`;
  switch (status) {
    case undefined: {
      const reason = error instanceof Error ? error.message : String(error);
      return new GraphRequestError(`${prefix}: ${reason}`);
    }
    case 400:
      return new GraphRequestError(
        `${prefix}: Microsoft Graph rejected the request${detail}`,
        response
      );
    case 401:
      return new GraphRequestError(
        `${prefix}: authentication failed${detail}. Check the client ID, the client secret or certificate, and the tenant ID in the token URL`,
        response
      );
    case 403:
      return new GraphRequestError(
        `${prefix}: access denied${detail}. Grant the application permission this action needs and admin consent; risky-user actions also need Microsoft Entra ID P2`,
        response
      );
    case 404:
      return new GraphRequestError(`${prefix}: not found${detail}`, response);
    case 409:
      return new GraphRequestError(`${prefix}: conflict${detail}`, response);
    case 429:
      return new GraphRequestError(
        `${prefix}: Microsoft Graph rate limit reached; try again later${detail}`,
        response
      );
    case 503:
    case 504:
      return new GraphRequestError(
        `${prefix}: Microsoft Graph is temporarily unavailable (HTTP ${status})${detail}`,
        response
      );
    default:
      return new GraphRequestError(`${prefix}: HTTP ${status}${detail}`, response);
  }
};

/** Sends one Graph request; an error is thrown as Graph returned it. */
export const graphRequest = <T = unknown>(
  ctx: ActionContext,
  config: AxiosRequestConfig
  // No redirects: the origin is checked on the URL we build, and a followed redirect could reach
  // another host. A 3xx answer fails the action.
): Promise<AxiosResponse<T>> => ctx.client.request<T>({ ...config, maxRedirects: 0 });

/** graphRequest that throws a GraphRequestError naming the action. */
export const callGraph = async <T = unknown>(
  ctx: ActionContext,
  action: string,
  config: AxiosRequestConfig
): Promise<AxiosResponse<T>> => {
  try {
    return await graphRequest<T>(ctx, config);
  } catch (error) {
    throw toGraphError(error, action);
  }
};

export interface NotFound {
  notFound: true;
  message?: string;
}

export const isNotFoundResult = (value: unknown): value is NotFound =>
  typeof value === 'object' && value !== null && (value as NotFound).notFound === true;

/** callGraph, except that a 404 is returned as NotFound with Graph's message. */
export const callGraphAllowNotFound = async <T = unknown>(
  ctx: ActionContext,
  action: string,
  config: AxiosRequestConfig
): Promise<AxiosResponse<T> | NotFound> => {
  try {
    return await graphRequest<T>(ctx, config);
  } catch (error) {
    if (isNotFound(error)) {
      const { message } = getGraphErrorDetail(error);
      return { notFound: true, ...(message ? { message } : {}) };
    }
    throw toGraphError(error, action);
  }
};

const USER_LINK_KEY = /^\/v1\.0\/users(?:\/([^/]+)|\('([^/]+)'\))/i;
const GROUP_LINK_KEY = /^\/v1\.0\/groups\/([^/]+)/i;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Refuses a nextLink that was issued for another user or group than the one in the input, so a
 * stale cursor cannot put someone else's results into a containment workflow. Graph may answer a
 * userPrincipalName request with the object id in the link, so that one case is accepted.
 */
export const checkNextLinkTarget = (
  nextLinkUrl: string,
  kind: 'user' | 'group',
  wantedId: string
): void => {
  const match = new URL(nextLinkUrl).pathname.match(
    kind === 'user' ? USER_LINK_KEY : GROUP_LINK_KEY
  );
  // The quoted key form is an OData string literal: a doubled apostrophe stands for one.
  const raw = match?.[1] ?? match?.[2]?.replace(/''/g, "'") ?? '';
  const key = (decodeSegment(raw) ?? raw).toLowerCase();
  const wanted = wantedId.toLowerCase();
  if (key === wanted || (kind === 'user' && !GUID.test(wanted) && GUID.test(key))) return;
  throw new GraphRequestError(
    `nextLink belongs to another ${kind}; pass the nextLink returned for this ${kind}Id`
  );
};

/** Drops OData annotations such as @odata.context from a single object. */
export const withoutContext = (data: unknown): Record<string, unknown> => {
  if (typeof data !== 'object' || data === null) return {};
  return Object.fromEntries(
    Object.entries(data as Record<string, unknown>).filter(([key]) => key !== '@odata.context')
  );
};

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

export interface GraphPage<T = Record<string, unknown>> {
  value?: T[];
  '@odata.nextLink'?: string;
  '@odata.count'?: number;
}

export interface PageResult<T = Record<string, unknown>> {
  value: T[];
  nextLink?: string;
  count?: number;
}

export const toPageResult = <T>(data: GraphPage<T> | undefined): PageResult<T> => ({
  value: data?.value ?? [],
  ...(data?.['@odata.nextLink'] ? { nextLink: data['@odata.nextLink'] } : {}),
  ...(typeof data?.['@odata.count'] === 'number' ? { count: data['@odata.count'] } : {}),
});

/**
 * Checks a caller-supplied nextLink before it is requested with the connector's token: it must be
 * on the configured Graph origin and on the collection this action lists (`pathPattern` matches the
 * path after the origin, for example /v1.0/users).
 */
export const checkNextLink = (
  ctx: ActionContext,
  nextLink: string,
  pathPattern: RegExp
): string => {
  const origin = getGraphOrigin(ctx);
  let url: URL;
  try {
    url = new URL(nextLink, `${origin}/`);
  } catch {
    throw new GraphRequestError(
      'nextLink is not a valid URL; pass the nextLink of the previous page'
    );
  }
  if (url.origin !== origin) {
    throw new GraphRequestError(
      `nextLink must point at the configured Microsoft Graph host ${origin}; pass the nextLink of the previous page`
    );
  }
  if (!pathPattern.test(url.pathname)) {
    throw new GraphRequestError(
      'nextLink does not belong to this action; pass the nextLink returned by the same action'
    );
  }
  return url.href;
};

/** Advanced query header, used with $search and with advancedQuery. */
export const EVENTUAL_CONSISTENCY = { ConsistencyLevel: 'eventual' };

/**
 * Headers for a checked nextLink: the advanced query header when the link carries $search or
 * $count (the first page was an advanced query), so a link passed alone keeps it.
 */
export const nextLinkHeaders = (url: string): typeof EVENTUAL_CONSISTENCY | undefined => {
  const params = new URL(url).searchParams;
  return params.has('$search') || params.has('$count') ? EVENTUAL_CONSISTENCY : undefined;
};
