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
import type { OpnsenseConfig, PageInput } from './types';

interface OpnsenseRequest {
  method: 'GET' | 'POST';
  path: string;
  params?: Record<string, number>;
  data?: Record<string, string | number | undefined>;
}

const notOpnsenseError = () =>
  new Error(
    'OPNsense did not return an API response. Check that the configured URL points at the firewall and not at a portal or a proxy.'
  );

/** Sends one request to the API, and adds the text of OPNsense to a failed one. */
export const opnsenseRequest = async <T>(
  ctx: ActionContext,
  { path, ...request }: OpnsenseRequest
): Promise<T> => {
  const { url } = ctx.config as OpnsenseConfig;
  try {
    const { data } = await ctx.client.request<T>({
      ...request,
      url: `${new URL(url).origin}/api${path}`,
    });
    // Every answer of the API is JSON. A portal answers HTTP 200 with a page, and so does OPNsense
    // when the API key is missing, for example after a redirect to another address.
    if (!isObject(data)) {
      throw notOpnsenseError();
    }
    return data;
  } catch (error) {
    if (isAxiosError<{ errorMessage?: string; message?: string }>(error)) {
      const message = error.response?.data?.errorMessage ?? error.response?.data?.message;
      if (message) {
        error.message = `${error.message}: ${message}`;
      }
    }
    throw error;
  }
};

/** A field that OPNsense always sends. Another service can answer with JSON without it. */
export const apiField = <T>(value: T | undefined): T => {
  if (value === undefined) {
    throw notOpnsenseError();
  }
  return value;
};

/** The page to read, as OPNsense names it. */
export const pageParams = (
  defaultLimit: number,
  { limit = defaultLimit, page = 1 }: PageInput
) => ({
  rowCount: limit,
  current: page,
});

interface OpnsensePage<T> {
  rows: T[];
  total: number;
  current: number;
}

/** Reads one page of a list. */
export const opnsenseList = async <T = Record<string, unknown>>(
  ctx: ActionContext,
  request: OpnsenseRequest
): Promise<OpnsensePage<T>> => {
  const page = await opnsenseRequest<OpnsensePage<T>>(ctx, request);
  return { ...page, rows: apiField(page.rows) };
};

export const refusedError = (reason: string) =>
  new Error(`OPNsense refused the request: ${reason}`);
