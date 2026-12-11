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

export type Params = Record<string, string | number | boolean | undefined>;
type JsonObject = Record<string, unknown>;

/** The calls of one action run, on the configured management URL. */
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

const objectOf = (data: unknown): JsonObject =>
  data && typeof data === 'object' && !Array.isArray(data) ? (data as JsonObject) : {};

/** The HTTP status of a failed BIG-IP call, if it got a response. */
export const statusOf = (error: unknown): number | undefined =>
  (error as AxiosError | undefined)?.response?.status;

/** Adds BIG-IP's own JSON message to the error of a failed call; the status stays on error.response. */
export const withBigIpMessage = (action: string, error: unknown): unknown => {
  if (!(error instanceof Error)) return error;
  const message = objectOf((error as AxiosError).response?.data).message;
  error.message = `${action} failed: ${error.message}${
    typeof message === 'string' && message !== '' ? `: ${message}` : ''
  }`;
  return error;
};

/**
 * Runs one action. The json_login_token auth type adds the session token to every call: the
 * framework signs in with the configured username and password and shares the token across the
 * connector's executions, so runs don't each open a session (BIG-IP keeps at most 100 per user).
 */
export const withBigIp = async <T>(
  ctx: ActionContext,
  action: string,
  run: (bigIp: BigIpSession) => Promise<T>
): Promise<T> => {
  const origin = getOrigin(ctx);
  try {
    return await run({
      get: async (path, params) =>
        objectOf((await ctx.client.get(`${origin}${path}`, { params })).data),
      post: async (path, body) => objectOf((await ctx.client.post(`${origin}${path}`, body)).data),
      patch: async (path, body, params) =>
        objectOf((await ctx.client.patch(`${origin}${path}`, body, { params })).data),
    });
  } catch (error) {
    throw withBigIpMessage(action, error);
  }
};

/** One page of a BIG-IP collection: the items, and totalItems and nextLink when BIG-IP pages. */
export const pageOf = (data: JsonObject) => ({
  totalItems: typeof data.totalItems === 'number' ? data.totalItems : null,
  nextLink: typeof data.nextLink === 'string' ? data.nextLink : null,
  items: Array.isArray(data.items) ? data.items : [],
});

/** OData paging parameters; unset values are not sent. */
export const pageParams = (input: { top?: number; skip?: number }): Params => ({
  $top: input.top,
  $skip: input.skip,
});

/** The address names of an address list ({ addresses: [{ name }] }). */
export const addressNames = (data: JsonObject): string[] =>
  (Array.isArray(data.addresses) ? data.addresses : [])
    .map((entry) => objectOf(entry).name)
    .filter((name): name is string => typeof name === 'string');
