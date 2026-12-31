/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isPlainObject } from 'lodash';
import { fail } from './not_portable';
import type { RecordedCall } from './recording_client';

/** A recorded request with its URL split from its query, and its body parsed. */
export interface NormalizedCall {
  readonly method: string;
  readonly url: string;
  readonly query: Record<string, unknown>;
  readonly headers: Record<string, unknown>;
  readonly body: unknown;
  readonly bodyType: 'form' | 'text' | undefined;
}

/** Search parameters as an object, with the values of a repeated one as an array. */
const fromSearchParams = (params: URLSearchParams): Record<string, unknown> =>
  Object.fromEntries(
    [...new Set(params.keys())].map((name) => {
      const values = params.getAll(name);
      return [name, values.length > 1 ? values : values[0]];
    })
  );

const parseBody = (
  call: RecordedCall
): { body: unknown; bodyType: 'form' | 'text' | undefined } => {
  const { data } = call;
  if (data instanceof URLSearchParams) {
    return { body: Object.fromEntries(data.entries()), bodyType: 'form' };
  }
  if (typeof data === 'string') {
    const contentType = Object.entries(call.headers ?? {}).find(
      ([name]) => name.toLowerCase() === 'content-type'
    )?.[1];
    if (
      /x-www-form-urlencoded/.test(String(contentType ?? '')) ||
      (/^[^{[\s][^=\s]*=/.test(data) && !/^\s*[{[]/.test(data))
    ) {
      return { body: Object.fromEntries(new URLSearchParams(data)), bodyType: 'form' };
    }
    try {
      return { body: JSON.parse(data), bodyType: undefined };
    } catch {
      return { body: data, bodyType: 'text' };
    }
  }
  // A FormData or a stream is an object too, but not one the format can send.
  if (data !== undefined && data !== null && !isPlainObject(data) && !Array.isArray(data)) {
    const name = (Object.getPrototypeOf(data) as { constructor?: { name?: string } } | null)
      ?.constructor?.name;
    fail(`it sends a ${name ?? typeof data} body`, 'body_type');
  }
  return { body: data, bodyType: undefined };
};

/** The request a handler made, as method, URL, query, headers and body. */
export const normalizeCall = (call: RecordedCall): NormalizedCall => {
  const parsed = parseBody(call);
  const body = parsed.body === null ? undefined : parsed.body;
  const url = new URL(call.url);
  const query: Record<string, unknown> = {
    ...fromSearchParams(url.searchParams),
    ...(call.params instanceof URLSearchParams ? fromSearchParams(call.params) : call.params),
  };
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) {
      delete query[key];
    }
  }
  url.search = '';
  const headers = Object.fromEntries(
    Object.entries(call.headers ?? {}).filter(([, value]) => value !== undefined && value !== null)
  );
  return {
    method: call.method,
    url: url.toString(),
    query,
    headers,
    body,
    bodyType: parsed.bodyType,
  };
};
