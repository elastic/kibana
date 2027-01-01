/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';

/**
 * Domains of Identity tenants, whose hosts issue the platform token and serve the API:
 * <tenant-id>.id.cyberark.cloud, or <tenant-id>.my.idaptive.app for older tenants. Add a new
 * tenant domain here, and to the token URL help text and the docs.
 */
const IDENTITY_DOMAINS = ['id.cyberark.cloud', 'my.idaptive.app'];

export const INSECURE_TOKEN_URL_MESSAGE = `The token URL must be an https address on ${IDENTITY_DOMAINS.join(
  ' or '
)}, for example https://your-tenant-id.id.cyberark.cloud/oauth2/platformtoken, because the token request carries the client secret and the same host serves the API.`;

/** Whether a URL is an https Identity tenant address with no port or credentials. Unparseable values pass: the URL schema rejects them. */
export const isIdentityTokenUrl = (value: string): boolean => {
  if (!URL.canParse(value)) {
    return true;
  }
  const { protocol, hostname, port, username, password } = new URL(value);
  return (
    protocol === 'https:' &&
    IDENTITY_DOMAINS.some(
      (domain) => hostname.endsWith(`.${domain}`) && hostname.length > domain.length + 1
    ) &&
    port === '' &&
    username === '' &&
    password === ''
  );
};

/**
 * The Identity tenant the API calls go to: the origin of the token URL, since the Identity tenant
 * issues the token and serves the API.
 */
export const getTenantUrl = (ctx: ActionContext): string =>
  new URL(String(ctx.secrets?.tokenUrl)).origin;

/** The Identity envelope: HTTP 200 with `success: false` is a failed call. */
interface IdentityEnvelope<T> {
  success?: boolean;
  Result?: T;
  Message?: string | null;
  Exception?: string | null;
  ErrorID?: string | null;
}

/**
 * Adds the vendor's own error text, and for a 429 the Retry-After wait, to a failed request and
 * rethrows the same error, so its HTTP status is kept.
 */
const withVendorMessage = (error: unknown): never => {
  if (isAxiosError(error)) {
    const data = error.response?.data as IdentityEnvelope<unknown> | undefined;
    const text = data?.Message ?? data?.Exception;
    const retryAfter = error.response?.headers?.['retry-after'];
    error.message = [
      error.message,
      typeof text === 'string' && text.trim() !== '' ? text.trim() : undefined,
      error.response?.status === 429 && retryAfter ? `Retry after ${retryAfter} s.` : undefined,
    ]
      .filter(Boolean)
      .join(': ');
  }
  throw error;
};

/**
 * Sends one POST to the Identity API and returns the envelope's `Result`. Nothing is retried. The
 * API answers a failed call with HTTP 200 and `success: false`, which is thrown here.
 */
export const identityPost = async <T = unknown>(
  ctx: ActionContext,
  path: string,
  options: { params?: Record<string, string | number | boolean>; data?: unknown } = {}
): Promise<T> => {
  let body: IdentityEnvelope<T> | undefined;
  try {
    const response = await ctx.client.post<IdentityEnvelope<T>>(
      `${getTenantUrl(ctx)}${path}`,
      options.data,
      // Never follow a redirect: the API does not send one, and following it would send the
      // access token to another host.
      { params: options.params, maxRedirects: 0 }
    );
    body = response.data;
  } catch (error) {
    return withVendorMessage(error);
  }
  if (body?.success !== true) {
    throw new Error(
      `Idira Identity rejected ${path}: ${body?.Message ?? body?.Exception ?? 'no error text'}${
        body?.ErrorID ? ` (${body.ErrorID})` : ''
      }`
    );
  }
  return body.Result as T;
};

interface RedrockResult {
  Results: Array<{ Row: Record<string, unknown> }>;
  FullCount?: number;
}

export interface RowsPage {
  value: Array<Record<string, unknown>>;
  count?: number;
  nextPage?: number;
}

/** Turns a `Results` list of a Redrock or role-member answer into one page. */
export const toRowsPage = (result: RedrockResult, page: number, pageSize: number): RowsPage => {
  const value = result.Results.map(({ Row }) => Row);
  const count = result.FullCount;
  return {
    value,
    ...(typeof count === 'number' ? { count } : {}),
    ...(page * pageSize < (count ?? 0) ? { nextPage: page + 1 } : {}),
  };
};

/** Runs one SQL-like script on /Redrock/query and returns one page of rows. */
export const redrockPage = async (
  ctx: ActionContext,
  script: string,
  page: number,
  pageSize: number
): Promise<RowsPage> => {
  const result = await identityPost<RedrockResult>(ctx, '/Redrock/query', {
    data: {
      Script: script,
      Args: { PageNumber: page, PageSize: pageSize, Limit: pageSize, Caching: -1 },
    },
  });
  return toRowsPage(result, page, pageSize);
};
