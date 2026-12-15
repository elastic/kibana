/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError, AxiosRequestConfig, AxiosResponse } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { TENABLE_API_URL } from './constants';

type JsonObject = Record<string, unknown>;

/** Encodes one value for a URL path segment. */
export const segment = (value: string | number): string => encodeURIComponent(String(value));

/** A JSON error body sent as bytes (responseType arraybuffer), parsed; anything else as it is. */
const parseBinaryBody = (data: unknown): unknown => {
  let bytes: Buffer;
  if (Buffer.isBuffer(data)) bytes = data;
  else if (data instanceof ArrayBuffer) bytes = Buffer.from(data);
  else return data;
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    return undefined;
  }
};

/** Tenable's error text from a JSON error body (`error` or `message`), or an empty string. */
const vendorDetail = (data: unknown): string => {
  const parsed = parseBinaryBody(data);
  const body = parsed && typeof parsed === 'object' ? (parsed as JsonObject) : {};
  const detail = [body.error, body.message].find(
    (value): value is string => typeof value === 'string' && value.trim() !== ''
  );
  return detail ? `: ${detail.trim()}` : '';
};

/**
 * Sends one request to the Tenable API. A failed request is thrown as the platform error, with
 * its message naming the action and the HTTP status; the response (status, headers and
 * body) stays on error.response.
 */
export const tenableRequest = async <T = unknown>(
  ctx: ActionContext,
  action: string,
  { url, ...config }: AxiosRequestConfig & { url: string }
): Promise<AxiosResponse<T>> => {
  try {
    return await ctx.client.request<T>({ ...config, url: `${TENABLE_API_URL}${url}` });
  } catch (error) {
    const { response } = error as AxiosError;
    if (response && error instanceof Error) {
      error.message = `${action} failed (HTTP ${response.status})${vendorDetail(response.data)}`;
    }
    throw error;
  }
};

interface WorkbenchQuery {
  filters?: Array<{ filter: string; quality: string; value: string }>;
  filterSearchType?: 'and' | 'or';
  dateRange?: number;
}

/** Workbench query parameters: filter.N.filter, filter.N.quality, filter.N.value from N = 0. */
export const workbenchParams = ({
  filters = [],
  filterSearchType,
  dateRange,
}: WorkbenchQuery): Record<string, string | number> => {
  const params: Record<string, string | number> = {};
  filters.forEach(({ filter, quality, value }, index) => {
    params[`filter.${index}.filter`] = filter;
    params[`filter.${index}.quality`] = quality;
    params[`filter.${index}.value`] = value;
  });
  if (filterSearchType !== undefined) params['filter.search_type'] = filterSearchType;
  if (dateRange !== undefined) params.date_range = dateRange;
  return params;
};

/** The bytes of a binary response body. */
export const toBuffer = (data: unknown): Buffer => {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Buffer.from(typeof data === 'string' ? data : JSON.stringify(data ?? ''), 'utf8');
};

/** The first maxBytes bytes of a UTF-8 buffer, cut before a character that does not fit. */
export const utf8Prefix = (buffer: Buffer, maxBytes: number): string => {
  let end = Math.min(maxBytes, buffer.length);
  // A continuation byte (0x80 to 0xbf) at the cut means a character straddles it: leave it out whole.
  while (end > 0 && end < buffer.length && buffer[end] >= 0x80 && buffer[end] < 0xc0) end--;
  return buffer.subarray(0, end).toString('utf8');
};
