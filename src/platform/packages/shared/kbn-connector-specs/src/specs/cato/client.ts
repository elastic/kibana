/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

const ENDPOINTS = defineEndpoints(endpointsJson);

export const DEFAULT_API_URL = serverUrl(ENDPOINTS, 'api');

interface GraphQlError {
  message: string;
  extensions?: { code?: string };
}

interface GraphQlBody<T> {
  data?: T | null;
  errors?: GraphQlError[];
}

export interface PolicyMutationPayload {
  status?: string;
  errors?: Array<{ errorCode?: string | null; errorMessage?: string | null }>;
}

/** The configured API endpoint (the config schema enforces https on a catonetworks.com host). */
export const getApiUrl = (ctx: ActionContext): string => ctx.config?.apiUrl as string;

export const getAccountId = (ctx: ActionContext): string => ctx.config?.accountId as string;

/**
 * Sends one GraphQL document to the Cato API. Cato reports authentication, permission and
 * validation failures as HTTP 200 with errors[], so the first error is thrown with the action
 * name; HTTP errors (such as 429) are thrown by the platform client with their status.
 */
export const catoRequest = async <T>(
  ctx: ActionContext,
  action: string,
  query: string,
  variables: Record<string, unknown>
): Promise<T> => {
  const response = await ctx.client.post<GraphQlBody<T>>(getApiUrl(ctx), { query, variables });
  const body = response.data;
  const first = body?.errors?.[0];
  if (first) {
    const code = first.extensions?.code ? ` (${first.extensions.code})` : '';
    throw new Error(`${action}: ${first.message}${code}`);
  }
  if (!body?.data) {
    throw new Error(`${action}: the Cato API returned no data`);
  }
  return body.data;
};

/** Throws when a policy mutation reports FAILURE (Cato answers these with HTTP 200). */
export const assertPolicySuccess = (
  action: string,
  payload: PolicyMutationPayload | null | undefined
): void => {
  if (payload?.status === 'SUCCESS') {
    return;
  }
  const first = payload?.errors?.[0];
  const code = first?.errorCode ?? payload?.status ?? 'FAILURE';
  throw new Error(`${action}: ${code}: ${first?.errorMessage ?? 'the policy change failed'}`);
};
