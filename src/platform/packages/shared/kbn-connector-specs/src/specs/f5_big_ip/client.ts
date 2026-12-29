/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { isRecord } from '../../lib/is_record';
import {
  LOGIN_PATH,
  LOGIN_PROVIDER,
  SESSION_LIFETIME_SEC,
  TOKEN_HEADER,
  TOKENS_PATH,
} from './constants';

export type Params = Record<string, string | number | boolean | undefined>;
type JsonObject = Record<string, unknown>;

/** The calls of one action run, each sent with that run's token. */
export interface BigIpSession {
  get: (path: string, params?: Params) => Promise<JsonObject>;
  post: (path: string, body: unknown) => Promise<JsonObject>;
  patch: (path: string, body: unknown, params?: Params) => Promise<JsonObject>;
}

/** The scheme, host and port of the configured management URL; the connector adds the API path. */
export const getOrigin = (ctx: ActionContext): string => new URL(String(ctx.config?.url)).origin;

/** Encodes one name for a URL path segment; ':' stays literal as in node:port member names. */
const encodeName = (value: string): string => encodeURIComponent(value).replace(/%3A/gi, ':');

/** A BIG-IP object in a URL path: ~partition~name. */
export const objectPath = (partition: string, name: string): string =>
  `~${encodeName(partition)}~${encodeName(name)}`;

const objectOf = (data: unknown): JsonObject => (isRecord(data) ? data : {});

/** The HTTP status of a failed BIG-IP call, if it got a response. */
export const statusOf = (error: unknown): number | undefined =>
  (error as AxiosError | undefined)?.response?.status;

/** BIG-IP's own JSON message of a failed call, or '' when it sent none (an HTML page, no response). */
const messageOf = (error: unknown): string => {
  const { message } = objectOf((error as AxiosError | undefined)?.response?.data);
  return typeof message === 'string' ? message : '';
};

/**
 * Whether a 401 means that BIG-IP no longer accepts the token. BIG-IP also answers 401, with
 * "Authorization failed: user=... resource=...", when the account's role doesn't allow the call;
 * the token is still valid then.
 */
const isSessionRejected = (error: unknown): boolean =>
  statusOf(error) === 401 && !messageOf(error).startsWith('Authorization failed');

/** Adds BIG-IP's own JSON message to the error of a failed call; the status stays on error.response. */
export const withBigIpMessage = (action: string, error: unknown): unknown => {
  if (!(error instanceof Error)) return error;
  const message = messageOf(error);
  error.message = `${action} failed: ${error.message}${message ? `: ${message}` : ''}`;
  return error;
};

const signIn = async (ctx: ActionContext, origin: string): Promise<string> => {
  // A 307/308 would replay the body with the password, so the sign-in follows no redirect.
  const login = await ctx.client.post(
    `${origin}${LOGIN_PATH}`,
    {
      username: ctx.secrets?.username,
      password: ctx.secrets?.password,
      loginProviderName: LOGIN_PROVIDER,
    },
    { maxRedirects: 0 }
  );
  const token = objectOf(objectOf(login.data).token).token;
  if (typeof token !== 'string' || token === '') {
    throw new Error('BIG-IP sign-in returned no token');
  }
  return token;
};

/**
 * Runs one action with a BIG-IP token sent in the X-F5-Auth-Token header on every call. With
 * `ctx.sessionCache` the token is shared by all runs of the connector and kept for 15 minutes
 * (BIG-IP ends it after 20); a 401 for a rejected token drops it so the next run signs in
 * again, and a 401 for a missing role keeps it.
 * Without it (a test of an unsaved connector) the run signs in and ends its token at the end.
 */
export const withBigIp = async <T>(
  ctx: ActionContext,
  action: string,
  run: (bigIp: BigIpSession) => Promise<T>
): Promise<T> => {
  const origin = getOrigin(ctx);
  const { sessionCache } = ctx;
  let token: string | undefined;
  try {
    token = (await sessionCache?.get()) ?? undefined;
    if (!token) {
      token = await signIn(ctx, origin);
      await sessionCache?.set(token, { expiresInSec: SESSION_LIFETIME_SEC });
    }
    const headers = { [TOKEN_HEADER]: token };
    return await run({
      get: async (path, params) =>
        objectOf((await ctx.client.get(`${origin}${path}`, { headers, params })).data),
      post: async (path, body) =>
        objectOf((await ctx.client.post(`${origin}${path}`, body, { headers })).data),
      patch: async (path, body, params) =>
        objectOf((await ctx.client.patch(`${origin}${path}`, body, { headers, params })).data),
    });
  } catch (error) {
    if (sessionCache && token && isSessionRejected(error)) {
      await sessionCache.delete(token);
    }
    throw withBigIpMessage(action, error);
  } finally {
    if (!sessionCache && token) {
      const headers = { [TOKEN_HEADER]: token };
      await ctx.client
        .delete(`${origin}${TOKENS_PATH}/${encodeURIComponent(token)}`, { headers })
        .catch(() => undefined);
    }
  }
};

/** One page of a BIG-IP collection: the items, and totalItems and nextLink when BIG-IP pages. */
export const pageOf = (data: JsonObject) => ({
  totalItems: typeof data.totalItems === 'number' ? data.totalItems : null,
  nextLink: typeof data.nextLink === 'string' ? data.nextLink : null,
  items: Array.isArray(data.items) ? data.items : [],
});

/** OData paging parameters; an unset skip is not sent. */
export const pageParams = (input: { top: number; skip?: number }): Params => ({
  $top: input.top,
  $skip: input.skip,
});

/** The address names of an address list ({ addresses: [{ name }] }). */
export const addressNames = (data: JsonObject): string[] =>
  (Array.isArray(data.addresses) ? data.addresses : [])
    .map((entry) => objectOf(entry).name)
    .filter((name): name is string => typeof name === 'string');
