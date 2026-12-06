/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * FMC session handling. FMC has no static API token: the connector signs in with HTTP Basic at
 * POST /auth/generatetoken and reads the access token, the refresh token and the domain UUID from
 * the response headers. The session is kept in memory only, per FMC host and credential, and is
 * never logged or returned.
 */

import type { ActionContext } from '../../connector_spec';
import {
  ACCESS_TOKEN_HEADER,
  ACCESS_TOKEN_LIFETIME_MS,
  AUTH_PATH,
  CONFIG_PATH,
  DOMAIN_HEADER,
  MAX_REFRESHES,
  REFRESH_TOKEN_HEADER,
} from './constants';

type Method = 'GET' | 'POST' | 'PUT';
export type Params = Record<string, string | number | boolean | undefined>;
export type JsonObject = Record<string, unknown>;

interface FmcSession {
  accessToken: string;
  refreshToken: string | null;
  domainUuid: string | null;
  issuedAt: number;
  refreshes: number;
}

const sessions = new Map<string, FmcSession>();
const pending = new Map<string, Promise<FmcSession>>();

/** Clears every cached session (tests only). */
export const clearSessionsForTest = (): void => {
  sessions.clear();
  pending.clear();
};

/** The FMC origin from the connector config; the connector adds every path. */
export const getOrigin = (ctx: ActionContext): string => {
  const raw = typeof ctx.config?.url === 'string' ? ctx.config.url.trim() : '';
  if (!URL.canParse(raw)) {
    throw new Error(
      'Cisco FMC connector needs the FMC URL (config url), for example https://fmc.example.com.'
    );
  }
  return new URL(raw).origin;
};

/** A response header by name, case-insensitive. */
const headerValue = (headers: unknown, name: string): string | null => {
  if (!headers || typeof headers !== 'object') return null;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted && typeof value === 'string' && value !== '') return value;
  }
  return null;
};

const statusOf = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } } | undefined)?.response?.status;

/** The cache key: a SHA-256 digest of the host and the credential, so no secret is kept as a key. */
const sessionKey = async (ctx: ActionContext, origin: string): Promise<string> => {
  const username = String(ctx.secrets?.username ?? '');
  const password = String(ctx.secrets?.password ?? '');
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${origin}\n${username}\n${password}`)
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

const toSession = (headers: unknown, previous?: FmcSession): FmcSession => {
  const accessToken = headerValue(headers, ACCESS_TOKEN_HEADER);
  if (!accessToken) {
    throw new Error(`Cisco FMC sign-in returned no ${ACCESS_TOKEN_HEADER} header.`);
  }
  return {
    accessToken,
    refreshToken: headerValue(headers, REFRESH_TOKEN_HEADER),
    domainUuid: headerValue(headers, DOMAIN_HEADER) ?? previous?.domainUuid ?? null,
    issuedAt: Date.now(),
    refreshes: previous ? previous.refreshes + 1 : 0,
  };
};

/** Signs in with the connector's HTTP Basic credentials (set on ctx.client by the auth type). */
const signIn = async (ctx: ActionContext, origin: string): Promise<FmcSession> => {
  const response = await ctx.client.post(`${origin}${AUTH_PATH}/generatetoken`);
  return toSession(response.headers);
};

const refresh = async (
  ctx: ActionContext,
  origin: string,
  session: FmcSession
): Promise<FmcSession> => {
  const response = await ctx.client.post(`${origin}${AUTH_PATH}/refreshtoken`, undefined, {
    headers: {
      [ACCESS_TOKEN_HEADER]: session.accessToken,
      [REFRESH_TOKEN_HEADER]: session.refreshToken ?? '',
    },
  });
  return toSession(response.headers, session);
};

/** A usable session: the cached one, a refreshed one, or a new sign-in. */
const acquireSession = async (
  ctx: ActionContext,
  origin: string,
  cached: FmcSession | undefined
): Promise<FmcSession> => {
  if (cached && Date.now() - cached.issuedAt < ACCESS_TOKEN_LIFETIME_MS) return cached;
  if (cached?.refreshToken && cached.refreshes < MAX_REFRESHES) {
    try {
      return await refresh(ctx, origin, cached);
    } catch {
      // An expired or rejected refresh token ends the session; a new sign-in follows.
    }
  }
  return signIn(ctx, origin);
};

const getSession = async (ctx: ActionContext, origin: string, key: string): Promise<FmcSession> => {
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  const cached = sessions.get(key);
  if (cached && Date.now() - cached.issuedAt < ACCESS_TOKEN_LIFETIME_MS) return cached;
  const next = acquireSession(ctx, origin, cached)
    .then((session) => {
      sessions.set(key, session);
      return session;
    })
    .finally(() => pending.delete(key));
  pending.set(key, next);
  return next;
};

export interface FmcRequest {
  /** Name of the action, used in error messages. */
  action: string;
  method: Method;
  /** Path below /api/fmc_config/v1/domain/{domainUUID}, or an absolute API path with `platform`. */
  path: string;
  /** Sends `path` as is (fmc_platform API), without a domain. */
  platform?: boolean;
  domainUUID?: string;
  params?: Params;
  data?: unknown;
}

const buildUrl = (origin: string, req: FmcRequest, session: FmcSession): string => {
  if (req.platform) return `${origin}${req.path}`;
  const domain = req.domainUUID ?? session.domainUuid;
  if (!domain) {
    throw new Error(
      `${req.action}: the FMC sign-in returned no ${DOMAIN_HEADER} header; pass domainUUID.`
    );
  }
  return `${origin}${CONFIG_PATH}/${encodeURIComponent(domain)}${req.path}`;
};

const MAX_ERROR_DETAIL_LENGTH = 300;

/**
 * An HTTP failure as an error with the status and FMC's own description (error.messages[] in the
 * response body, which the axios message does not carry). The status and headers stay on
 * error.response for the framework. A failure without a response keeps its own message.
 */
const fmcError = (action: string, error: unknown): unknown => {
  const response = (
    error as { response?: { status?: number; headers?: unknown; data?: unknown } } | undefined
  )?.response;
  if (typeof response?.status !== 'number') return error;
  const messages = (response.data as { error?: { messages?: unknown } } | undefined)?.error
    ?.messages;
  const descriptions = (Array.isArray(messages) ? messages : [])
    .map((item) => (item as { description?: unknown } | undefined)?.description)
    .filter((text): text is string => typeof text === 'string' && text.trim() !== '');
  const detail =
    descriptions.length > 0 ? descriptions.join('; ') : 'FMC returned no error description';
  return Object.assign(
    new Error(
      `Cisco FMC ${action} failed (status ${response.status}): ${detail.slice(
        0,
        MAX_ERROR_DETAIL_LENGTH
      )}`
    ),
    { response: { status: response.status, headers: response.headers ?? {} } }
  );
};

/**
 * Sends one FMC API request with the session's access token. On a 401 the cached session is
 * dropped; a GET is sent once more after a new sign-in, any other method is never repeated.
 */
export const fmcRequest = async <T = JsonObject>(
  ctx: ActionContext,
  req: FmcRequest
): Promise<T> => {
  const origin = getOrigin(ctx);
  const key = await sessionKey(ctx, origin);
  const send = async (session: FmcSession): Promise<T> => {
    const response = await ctx.client.request<T>({
      method: req.method,
      url: buildUrl(origin, req, session),
      params: req.params,
      data: req.data,
      headers: { [ACCESS_TOKEN_HEADER]: session.accessToken },
    });
    return response.data;
  };

  try {
    const session = await getSession(ctx, origin, key);
    try {
      return await send(session);
    } catch (error) {
      if (statusOf(error) !== 401) throw error;
      if (sessions.get(key) === session) sessions.delete(key);
      if (req.method !== 'GET') throw error;
      return await send(await getSession(ctx, origin, key));
    }
  } catch (error) {
    throw fmcError(req.action, error);
  }
};

const stripLinks = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stripLinks);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'links')
      .map(([key, item]) => [key, stripLinks(item)])
  );
};

/** An FMC object without its `links` (self URLs of the appliance), at every level. */
export const withoutLinks = (data: unknown): JsonObject => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  return stripLinks(data) as JsonObject;
};

/** The paging fields of an FMC list response. */
export const pagingOf = (data: unknown) => {
  const paging = (data as { paging?: JsonObject } | undefined)?.paging ?? {};
  const num = (value: unknown) => (typeof value === 'number' ? value : null);
  return {
    offset: num(paging.offset),
    limit: num(paging.limit),
    count: num(paging.count),
    pages: num(paging.pages),
  };
};

export interface PageInput {
  limit?: number;
  offset?: number;
  expanded?: boolean;
  domainUUID?: string;
}

/** Reads one page of an FMC collection; the caller pages with offset. */
export const readPage = async (
  ctx: ActionContext,
  action: string,
  path: string,
  input: PageInput,
  extra: Params = {}
) => {
  const data = await fmcRequest(ctx, {
    action,
    method: 'GET',
    path,
    domainUUID: input.domainUUID,
    params: { offset: input.offset, limit: input.limit, expanded: input.expanded, ...extra },
  });
  const items = Array.isArray(data.items) ? data.items.map(withoutLinks) : [];
  return { items, paging: pagingOf(data) };
};

export const idSegment = (value: string): string => encodeURIComponent(value);
