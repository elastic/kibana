/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import { isObject } from 'lodash';
import type { ActionContext } from '../../connector_spec';

/** 55 minutes: CrowdSec ends a token after one hour. */
const TOKEN_LIFETIME_SEC = 55 * 60;

/** An alert as CrowdSec sends it. `events` holds log lines and is null for a manual block. */
export interface CrowdSecAlert {
  id: number;
  events: unknown[] | null;
  [field: string]: unknown;
}

// Without a filter, CrowdSec lifts every active block, so the type does not let one be built.
export type CrowdSecRequest =
  | { method: 'GET'; path: string; params?: Record<string, string | number | boolean | undefined> }
  | { method: 'POST'; path: string; data: unknown }
  | { method: 'DELETE'; path: string; params: { ip: string; contains: false } | { value: string } };

const signIn = async (ctx: ActionContext, apiUrl: string): Promise<string> => {
  const { data } = await ctx.client.post<{ token?: string }>(
    `${apiUrl}/watchers/login`,
    { machine_id: ctx.secrets?.username, password: ctx.secrets?.password },
    // A 307 or 308 would send the password to another address.
    { maxRedirects: 0 }
  );
  if (!data.token) {
    throw new Error('CrowdSec sign-in returned no token');
  }
  return data.token;
};

/**
 * Sends one request to the CrowdSec Local API, without a retry, and returns the body of the answer.
 * With `ctx.sessionCache` all runs of the connector share one token, and a 401 drops the refused
 * token so that the next run signs in again. Without it (a test of an unsaved connector) every run
 * signs in.
 */
export const crowdSecRequest = async <T>(
  ctx: ActionContext,
  { path, ...request }: CrowdSecRequest
): Promise<T> => {
  const { client, sessionCache } = ctx;
  const apiUrl = `${new URL(ctx.config?.url as string).origin}/v1`;
  // axios would replace the Bearer token with the basic authentication of the auth type.
  delete client.defaults.auth;
  let token: string | null | undefined;
  try {
    token = await sessionCache?.get();
    if (!token) {
      token = await signIn(ctx, apiUrl);
      await sessionCache?.set(token, { expiresInSec: TOKEN_LIFETIME_SEC });
    }
    const { data } = await client.request<T>({
      ...request,
      url: `${apiUrl}${path}`,
      headers: { Authorization: `Bearer ${token}` },
      // The answers have no common envelope, so the JSON of another address could read as an
      // answer of CrowdSec, and a redirect can turn a POST into a GET.
      maxRedirects: 0,
    });
    // Every answer is a JSON object or list. A portal or a proxy can answer 200 with a page, which
    // checkAllowlist would read as an address that is not allowlisted.
    if (!isObject(data)) {
      throw new Error(
        'CrowdSec did not return an API response. Check that the configured URL points at the Local API and not at a portal or a proxy.'
      );
    }
    return data;
  } catch (error) {
    if (isAxiosError<{ message?: string }>(error)) {
      if (token && error.response?.status === 401) {
        await sessionCache?.delete(token);
      }
      const message = error.response?.data?.message;
      if (message) {
        error.message = `${error.message}: ${message}`;
      }
    }
    throw error;
  }
};
