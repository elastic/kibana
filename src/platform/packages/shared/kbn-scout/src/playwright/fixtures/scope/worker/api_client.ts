/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Agent } from 'undici';
import type { Dispatcher } from 'undici';
import { format as formatUrl } from 'url';
import { isJsonShapedBody } from '@kbn/kbn-client';
import { brotliDecompressSync, constants as zlibConstants, unzipSync } from 'zlib';
import { samlAuthFixture as coreWorkerFixtures } from './saml_auth';

/**
 * Strips leading slashes from a URL path so that it resolves against the base URL
 * (which already has a trailing slash from formatUrl) instead of replacing its path.
 */
export const normalizePathSlashes = (path: string): string => {
  return path.replace(/^\/+/, '');
};

export interface ApiClientOptions {
  headers?: Record<string, string>;
  responseType?: 'json' | 'text' | 'buffer';
  body?: any;
  /**
   * Pass an AbortSignal to cancel the request mid-flight.
   * @example
   * const controller = new AbortController();
   * const promise = apiClient.post(url, { signal: controller.signal, headers, body });
   * setTimeout(() => controller.abort(), 2000);
   * await expect(promise).rejects.toThrow();
   */
  signal?: AbortSignal;
}

export interface ApiClientResponse<T = any> {
  statusCode: number;
  statusMessage: string;
  headers: Record<string, string | string[]>;
  body: T;
}

export interface ApiClientFixture {
  get<T = any>(url: string, options?: ApiClientOptions): Promise<ApiClientResponse<T>>;
  post<T = any>(url: string, options?: ApiClientOptions): Promise<ApiClientResponse<T>>;
  put<T = any>(url: string, options?: ApiClientOptions): Promise<ApiClientResponse<T>>;
  delete<T = any>(url: string, options?: ApiClientOptions): Promise<ApiClientResponse<T>>;
  patch<T = any>(url: string, options?: ApiClientOptions): Promise<ApiClientResponse<T>>;
  head<T = any>(url: string, options?: ApiClientOptions): Promise<ApiClientResponse<T>>;
}

/** Maps the fixture's method names onto the verbs undici dispatches. */
const HTTP_METHODS = {
  get: 'GET',
  post: 'POST',
  put: 'PUT',
  delete: 'DELETE',
  patch: 'PATCH',
  head: 'HEAD',
} as const satisfies Record<keyof ApiClientFixture, Dispatcher.HttpMethod>;

type HttpMethod = keyof typeof HTTP_METHODS;

/**
 * The content type superagent applied when the caller set none, which Kibana routes rely on:
 * an object went as JSON, and a string as a form. The SAML callback posts `SAMLResponse=...`
 * as a string, and the route does not parse it without the form type.
 *
 * A Buffer or Uint8Array goes as raw bytes with no type, so the server sniffs it.
 */
export const defaultContentTypeFor = (body: unknown): string | undefined => {
  if (body === undefined) {
    return undefined;
  }
  if (isJsonShapedBody(body)) {
    return 'application/json';
  }
  if (typeof body === 'string' || body instanceof URLSearchParams) {
    return 'application/x-www-form-urlencoded';
  }

  return undefined;
};

/**
 * Shapes the body into something undici will dispatch.
 *
 * `dispatcher.request` takes less than `fetch` does: a string, a Buffer or other ArrayBuffer
 * view, a Blob, or a stream. An object or an array goes as JSON, and `URLSearchParams` is
 * encoded here because undici would otherwise walk it as an iterable of `[key, value]` pairs
 * and reject those as body chunks.
 *
 * A value undici rejects outright, such as `false` or a number, is dropped and the request
 * carries no body, which is what superagent did: it only wrote a truthy body it could
 * serialize. The synthetics specs rely on it, posting `false`, `null` and `[]` in turn to
 * check how a route validates its input.
 */
export const prepareBody = (body: unknown): Dispatcher.DispatchOptions['body'] => {
  if (body === undefined || body === null) {
    return undefined;
  }
  if (isJsonShapedBody(body)) {
    return JSON.stringify(body);
  }
  if (body instanceof URLSearchParams) {
    return body.toString();
  }
  if (body instanceof ArrayBuffer) {
    return Buffer.from(body);
  }
  if (body instanceof FormData) {
    // Only `fetch` encodes multipart, and it would fail here as `action is not a function`.
    throw new Error(
      'apiClient cannot send a FormData body. Build the payload with the `form-data` package ' +
        'and pass `form.getBuffer()` as the body with `form.getHeaders()` as the headers.'
    );
  }
  // What is left of an object is a type undici serializes itself: a Buffer or other
  // ArrayBuffer view, a Blob or a stream.
  if (typeof body === 'string' || typeof body === 'object') {
    return body as Dispatcher.DispatchOptions['body'];
  }

  return undefined;
};

/**
 * Parses the body only when the server declared it as JSON, which is what superagent did: a
 * text, empty or 204 response leaves `body` an empty object rather than throwing.
 */
export const parseJsonBody = (
  text: string,
  contentType: string | undefined,
  describeRequest: string
): unknown => {
  if (text.length === 0 || !/\bjson\b/i.test(contentType ?? '')) {
    return {};
  }

  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`[${describeRequest}] response was declared as JSON but did not parse`, {
      cause: error,
    });
  }
};

/**
 * Drops the headers undici reports as undefined, so the response type stays honest, and puts
 * `set-cookie` back in an array.
 *
 * Node, and superagent with it, always report `set-cookie` as an array. undici reports a
 * string when the response carries one cookie and an array when it carries several, so the
 * `headers['set-cookie'][0]` that callers write would read the first character of the cookie.
 */
export const normalizeHeaders = (
  headers: Record<string, string | string[] | undefined>
): Record<string, string | string[]> => {
  const normalized: Record<string, string | string[]> = {};

  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue;
    }
    normalized[key] = key === 'set-cookie' && typeof value === 'string' ? [value] : value;
  }

  return normalized;
};

/**
 * Folds request header names to lower case, so a later value replaces an earlier one that
 * differs only in case. Node's `setHeader`, and superagent through it, did this.
 *
 * Callers merge header objects from several sources. The saved objects import tests spread
 * `{ 'Content-Type': 'application/json' }` and then `formData.getHeaders()`, which is lower
 * case. Kept apart, both go on the wire and the route answers 415.
 */
export const foldHeaderNames = (headers: Record<string, string>): Record<string, string> => {
  const folded: Record<string, string> = {};

  for (const [key, value] of Object.entries(headers)) {
    folded[key.toLowerCase()] = value;
  }

  return folded;
};

/**
 * Decompresses the body, which superagent did and undici's `request` does not.
 *
 * It matters for a route that compresses whatever the request asked for: the maps vector tile
 * routes forward Elasticsearch's gzipped payload along with its `content-encoding`. That header
 * is left in place, as superagent left it, because tests assert on it.
 *
 * A truncated stream yields what was decoded rather than throwing, which is what browsers and
 * curl do, and what superagent did by swallowing `Z_BUF_ERROR`.
 */
export const decompressBody = (
  buffer: Buffer,
  contentEncoding: string | string[] | undefined
): Buffer => {
  const encoding = (Array.isArray(contentEncoding) ? contentEncoding[0] : contentEncoding)?.trim();

  if (buffer.length === 0) {
    return buffer;
  }
  if (encoding === 'gzip' || encoding === 'deflate') {
    return unzipSync(buffer, { finishFlush: zlibConstants.Z_SYNC_FLUSH });
  }
  if (encoding === 'br') {
    return brotliDecompressSync(buffer, { finishFlush: zlibConstants.BROTLI_OPERATION_FLUSH });
  }

  return buffer;
};

export const apiClientFixture = coreWorkerFixtures.extend<{}, { apiClient: ApiClientFixture }>({
  apiClient: [
    async ({ config, log }, use) => {
      const kibanaServerUrl = formatUrl(config.hosts.kibana);

      // `http2` is only set for local runs against Kibana's self-signed dev certificate, so the
      // verification bypass is scoped to this client rather than set process-wide through
      // NODE_TLS_REJECT_UNAUTHORIZED, which is what supertest required.
      const dispatcher = new Agent({
        allowH2: config.http2,
        ...(config.http2 ? { connect: { rejectUnauthorized: false } } : {}),
      });

      function makeRequest(method: HttpMethod) {
        return async (url: string, options: ApiClientOptions = {}): Promise<ApiClientResponse> => {
          const path = normalizePathSlashes(url);
          const fullUrl = new URL(path, kibanaServerUrl);
          const describeRequest = `${HTTP_METHODS[method]} ${path}`;

          const headers = foldHeaderNames(options.headers ?? {});
          const defaultContentType = defaultContentTypeFor(options.body);

          if (options.responseType === 'json') {
            headers.accept = 'application/json';
          }
          if (defaultContentType !== undefined && headers['content-type'] === undefined) {
            headers['content-type'] = defaultContentType;
          }

          const body = prepareBody(options.body);

          const res = await dispatcher.request({
            origin: fullUrl.origin,
            path: `${fullUrl.pathname}${fullUrl.search}`,
            method: HTTP_METHODS[method],
            headers,
            body,
            signal: options.signal,
          });

          // undici streams the body, so it is read once here and shaped per responseType.
          // Reading it is mandatory: an unconsumed body holds the socket out of the pool.
          const normalizedHeaders = normalizeHeaders(res.headers);
          const buffer = decompressBody(
            Buffer.from(await res.body.arrayBuffer()),
            normalizedHeaders['content-encoding']
          );

          if (options.responseType === 'buffer') {
            return {
              statusCode: res.statusCode,
              statusMessage: '',
              headers: normalizedHeaders,
              body: buffer,
            };
          }

          const text = buffer.toString('utf8');
          const contentType = normalizedHeaders['content-type'];

          return {
            statusCode: res.statusCode,
            statusMessage: text,
            headers: normalizedHeaders,
            body:
              options.responseType === 'text'
                ? text
                : parseJsonBody(
                    text,
                    Array.isArray(contentType) ? contentType[0] : contentType,
                    describeRequest
                  ),
          };
        };
      }

      log.serviceLoaded('apiClient at ' + kibanaServerUrl);

      await use({
        get: makeRequest('get'),
        post: makeRequest('post'),
        put: makeRequest('put'),
        delete: makeRequest('delete'),
        patch: makeRequest('patch'),
        head: makeRequest('head'),
      });

      // Keep-alive sockets would otherwise hold the worker process open past teardown.
      // `destroy` rather than `close`, which waits for in-flight requests: every test has
      // finished by now, and a request left hanging would hold teardown for the 300s undici
      // allows a response.
      await dispatcher.destroy();
    },
    { scope: 'worker' },
  ],
});
