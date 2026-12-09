/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractRequest, ContractResponse } from '../contract/types';
import { isJsonMediaType } from '../contract/validate_content';
import { JSON_HEADERS } from '../contract/json_headers';

/** `METHOD origin/path`, without the query string: how calls name the request that made them. */
export const describeRequest = (method: string, url: URL): string =>
  `${method.toUpperCase()} ${url.origin}${url.pathname}`;

/** The answer to a request no operation matches, usually a 404, or a 405 for the wrong method. */
export const noMatchingOperation = (statusCode: number, detail: string): ContractResponse => ({
  statusCode,
  headers: JSON_HEADERS,
  body: { title: 'No matching operation', detail },
});

const toQuery = (params: URLSearchParams): Record<string, string | string[]> => {
  const query: Record<string, string | string[]> = {};
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    query[key] = values.length === 1 ? values[0] : values;
  }
  return query;
};

export const toContractRequest = async (request: Request): Promise<ContractRequest> => {
  const url = new URL(request.url);
  const headers: Record<string, string> = Object.fromEntries(request.headers);
  // Read unconditionally: fetch polyfills such as whatwg-fetch (Kibana's jsdom preset) leave
  // `request.body` undefined even when the request has one.
  const text = await request.text();
  let body: unknown = text || undefined;
  let bodyError: string | undefined;
  if (text) {
    headers['content-length'] ??= String(Buffer.byteLength(text));
    // NDJSON and JSON text sequences are several documents, so they stay text.
    if (isJsonMediaType(headers['content-type'])) {
      try {
        body = JSON.parse(text);
      } catch (error) {
        bodyError = error instanceof Error ? error.message : String(error);
      }
    }
  }
  return {
    method: request.method.toLowerCase(),
    url,
    query: toQuery(url.searchParams),
    headers,
    body,
    ...(bodyError === undefined ? {} : { bodyError }),
  };
};

// HTTP sends no body with these, though specs such as Jira's declare content for 204 responses.
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

/** The response as sent: without a body for statuses that can't have one. */
export const withoutNullBody = (response: ContractResponse): ContractResponse =>
  NULL_BODY_STATUSES.has(response.statusCode) ? { ...response, body: undefined } : response;

// JSON bodies are serialized whatever their value, so a JSON string or `null` stays JSON.
const isJsonContent = (headers: ContractResponse['headers'] = {}): boolean =>
  Object.entries(headers).some(
    ([name, value]) => name.toLowerCase() === 'content-type' && isJsonMediaType(value)
  );

export const toResponse = ({ statusCode, headers, body }: ContractResponse): Response => {
  const payload =
    body === undefined || NULL_BODY_STATUSES.has(statusCode)
      ? null
      : isJsonContent(headers)
        ? JSON.stringify(body)
        : body === null
          ? null
          : typeof body === 'string'
            ? body
            : JSON.stringify(body);
  return new Response(payload, { status: statusCode, headers: { ...headers } });
};
