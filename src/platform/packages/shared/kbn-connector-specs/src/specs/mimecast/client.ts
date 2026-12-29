/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosRequestConfig } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { isRecord } from '../../lib/is_record';
import type { Region } from './constants';
import { DEFAULT_REGION, regionOrigin } from './constants';

type JsonObject = Record<string, unknown>;

interface VendorError {
  code: string;
  message: string;
}

const firstOf = (value: unknown): JsonObject | undefined =>
  Array.isArray(value) && isRecord(value[0]) ? value[0] : undefined;

const toVendorError = (entry: JsonObject | undefined): VendorError | undefined =>
  entry && (typeof entry.code === 'string' || typeof entry.message === 'string')
    ? { code: String(entry.code ?? ''), message: String(entry.message ?? '') }
    : undefined;

/** The API origin of the configured region. */
export const apiOrigin = (ctx: ActionContext): string =>
  regionOrigin((ctx.config?.region as Region | undefined) ?? DEFAULT_REGION);

/** A text answer (getThreatFeed reads text) that holds a JSON object, else undefined. */
const parseJsonObject = (text: string): unknown => {
  if (!text.trimStart().startsWith('{')) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** A non-empty fail[] whose entry holds no readable error is still a failure. */
const UNREADABLE_FAIL: VendorError = {
  code: 'failed',
  message: 'Mimecast listed the request under fail[] without an error code',
};

/**
 * The first error of a Mimecast answer: fail[].errors[] (API 2.0 Gateway routes, also on HTTP 200),
 * error[] (directory routes) or errors[] (policy routes).
 */
export const vendorError = (answer: unknown): VendorError | undefined => {
  const body = typeof answer === 'string' ? parseJsonObject(answer) : answer;
  if (!isRecord(body)) return undefined;
  const fail = firstOf(body.fail);
  return (
    toVendorError(firstOf(fail?.errors)) ??
    toVendorError(fail) ??
    toVendorError(firstOf(body.error)) ??
    toVendorError(firstOf(body.errors)) ??
    (Array.isArray(body.fail) && body.fail.length > 0 ? UNREADABLE_FAIL : undefined)
  );
};

const failure = (action: string, error: VendorError, status?: number) =>
  `Mimecast ${action} failed${status ? ` (status ${status})` : ''}: ${error.code}: ${error.message}`;

const originOf = (url: unknown): string | undefined =>
  typeof url === 'string' && URL.canParse(url) ? new URL(url).origin : undefined;

/**
 * Sends one request to the Mimecast API and returns the body with the response headers. A 2xx
 * answer that carries an error (Gateway fail[]) is thrown as an error that names the action and
 * the vendor code. A 4xx or 5xx answer with a Mimecast error body is thrown as the platform error
 * with that text as its message, so its HTTP status and headers stay on error.response; any other
 * failure is thrown unchanged. A 2xx answer whose code is the documented no-data code `noDataCode`
 * is returned as it is. The request is refused before it is sent when the token URL is not on the
 * host of the selected region.
 */
export const mimecastResponse = async <T = JsonObject>(
  ctx: ActionContext,
  action: string,
  config: AxiosRequestConfig,
  noDataCode?: string
): Promise<{ data: T; headers: Record<string, unknown> }> => {
  const origin = apiOrigin(ctx);
  const tokenUrl = ctx.secrets?.tokenUrl;
  if (originOf(tokenUrl) !== origin) {
    throw new Error(
      `Mimecast ${action} failed: the token URL ${
        typeof tokenUrl === 'string' ? tokenUrl : '(not set)'
      } is not on the API host of the selected region (${origin}). Choose the token URL of the same region.`
    );
  }
  let data: unknown;
  let headers: Record<string, unknown> | undefined;
  try {
    ({ data, headers } = await ctx.client.request({ ...config, url: `${origin}${config.url}` }));
  } catch (error) {
    const response = (error as { response?: { status?: number; data?: unknown } }).response;
    const vendor = vendorError(response?.data);
    // The action executor reads the HTTP status and Retry-After from the error, so reword it in place.
    if (vendor && error instanceof Error) error.message = failure(action, vendor, response?.status);
    throw error;
  }
  const vendor = vendorError(data);
  if (vendor && vendor.code !== noDataCode) throw new Error(failure(action, vendor));
  return { data: data as T, headers: headers ?? {} };
};

/** Sends one request to the Mimecast API (see mimecastResponse) and returns the body only. */
export const mimecastRequest = async <T = JsonObject>(
  ctx: ActionContext,
  action: string,
  config: AxiosRequestConfig,
  noDataCode?: string
): Promise<T> => (await mimecastResponse<T>(ctx, action, config, noDataCode)).data;

/** A response header read case-insensitively; null when it is absent or not a non-empty text. */
export const responseHeader = (headers: Record<string, unknown>, name: string): string | null => {
  const value = Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
  return typeof value === 'string' && value !== '' ? value : null;
};

/** POSTs one item to a Gateway, URL Protection, tracking or remediation route: {data: [item]}. */
export const gatewayPost = <T = JsonObject>(
  ctx: ActionContext,
  action: string,
  path: string,
  item: JsonObject,
  meta?: JsonObject
): Promise<T> =>
  mimecastRequest<T>(ctx, action, {
    method: 'post',
    url: path,
    data: { ...(meta ? { meta } : {}), data: [item] },
  });

/**
 * A date-time input in the form Mimecast reads (yyyy-MM-dd'T'HH:mm:ssZ, in UTC), for example
 * 2026-12-01T00:00:00+0000. Fractions of a second are dropped.
 */
export const vendorTime = (value?: string): string | undefined =>
  value === undefined ? undefined : `${new Date(value).toISOString().slice(0, 19)}+0000`;

/** Pagination meta of the token-paged Gateway lists. */
export const paginationMeta = (pageSize?: number, pageToken?: string) =>
  pageSize === undefined && pageToken === undefined
    ? undefined
    : { pagination: { pageSize, pageToken } };
