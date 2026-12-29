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

/** Every Security Center answer, success or failure, comes in this envelope. */
export interface ScEnvelope<T> {
  type?: string;
  response?: T;
  error_code?: number;
  error_msg?: string;
}

/** A page of an offset-paged list, as Security Center returns it (totalRecords is a string). */
export interface ScPage {
  totalRecords?: string;
  returnedRecords?: number;
  startOffset?: string;
  endOffset?: string;
  results?: Array<Record<string, unknown>>;
}

/** The REST root of the configured server (the config schema only accepts https). */
export const getRestUrl = (ctx: ActionContext): string =>
  `${new URL(ctx.config?.url as string).origin}/rest`;

/**
 * Names the action, the HTTP status and Security Center's own error text in the message of a
 * refused call and rethrows the same error, so its response is kept.
 */
const withVendorMessage =
  (action: string) =>
  (error: unknown): never => {
    if (isAxiosError<ScEnvelope<unknown>>(error) && error.response) {
      const text = error.response.data?.error_msg?.trim();
      error.message = `${action} failed (HTTP ${error.response.status})${text ? `: ${text}` : ''}`;
    }
    throw error;
  };

export interface ScRequestOptions {
  action: string;
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  params?: Record<string, string | number>;
  data?: unknown;
}

/**
 * Sends one request and returns the envelope's `response`. Nothing is retried. Security Center
 * can answer HTTP 200 with a non-zero error_code; that is a failure too.
 */
export const scRequest = async <T>(ctx: ActionContext, opts: ScRequestOptions): Promise<T> => {
  const { data: body } = await ctx.client
    .request<ScEnvelope<T>>({
      method: opts.method,
      url: `${getRestUrl(ctx)}${opts.path}`,
      headers: {
        Accept: 'application/json',
        ...(opts.data === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(opts.params === undefined ? {} : { params: opts.params }),
      ...(opts.data === undefined ? {} : { data: opts.data }),
      // The API does not redirect: a 3xx fails with its status, so the x-apikey header is never sent on.
      maxRedirects: 0,
    })
    .catch(withVendorMessage(opts.action));
  if (body.error_code !== 0) {
    throw new Error(`Tenable Security Center ${opts.action} failed: ${body.error_msg}`);
  }
  return body.response as T;
};

/** A page with the counts before the rows, so a cut tool result still carries them. */
export const toPage = (page: ScPage) => ({
  totalRecords: page.totalRecords,
  returnedRecords: page.returnedRecords,
  startOffset: page.startOffset,
  endOffset: page.endOffset,
  results: page.results,
});
