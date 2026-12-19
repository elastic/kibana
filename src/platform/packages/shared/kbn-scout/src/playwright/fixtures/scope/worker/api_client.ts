/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import supertest from 'supertest';
import { format as formatUrl } from 'url';
import { samlAuthFixture as coreWorkerFixtures } from './saml_auth';
import { parseBufferResponse, parseTextResponse } from './api_client_parsers';
import { sendWithConnectionRetry } from './api_client_retry';

/**
 * Strips leading slashes from a URL path so that supertest concatenates it
 * correctly with the base URL (which already has a trailing slash from formatUrl).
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

export const apiClientFixture = coreWorkerFixtures.extend<{}, { apiClient: ApiClientFixture }>({
  apiClient: [
    async ({ config, log }, use) => {
      const kibanaServerUrl = formatUrl(config.hosts.kibana);
      const testAgent = supertest(kibanaServerUrl, config.http2 ? { http2: true } : {});

      // Map method names to agent functions
      const methodMap: Record<keyof ApiClientFixture, (url: string) => supertest.Test> = {
        get: testAgent.get.bind(testAgent),
        post: testAgent.post.bind(testAgent),
        put: testAgent.put.bind(testAgent),
        delete: testAgent.delete.bind(testAgent),
        patch: testAgent.patch.bind(testAgent),
        head: testAgent.head.bind(testAgent),
      };

      function makeRequest(method: keyof ApiClientFixture) {
        return async (url: string, options: ApiClientOptions = {}): Promise<ApiClientResponse> => {
          const fn = methodMap[method];
          if (!fn) {
            throw new Error(`Unsupported HTTP method: ${method}`);
          }

          // A supertest `Test` can only be sent once, so each attempt needs its own.
          const buildRequest = () => {
            let req = fn(normalizePathSlashes(url));

            // Apply headers
            if (options.headers) {
              for (const [key, value] of Object.entries(options.headers)) {
                req = req.set(key, value);
              }
            }

            // Set Accept header for JSON if requested
            if (options.responseType === 'json') {
              req = req.set('Accept', 'application/json');
            }

            // Return the raw payload as a UTF-8 string for text responseType. Superagent has no
            // parser for e.g. `application/ndjson`, so without this `res.body` would be a Buffer.
            if (options.responseType === 'text') {
              req = req.buffer(true).parse(parseTextResponse);
            }

            // Enable binary buffering for buffer responseType
            if (options.responseType === 'buffer') {
              req = req.buffer(true).parse(parseBufferResponse);
            }

            // Handle body and auto-set Content-Type if needed
            if (options.body !== undefined) {
              const isPlainObject =
                typeof options.body === 'object' &&
                options.body !== null &&
                !Buffer.isBuffer(options.body) &&
                !(options.body instanceof ArrayBuffer) &&
                !(options.body instanceof Uint8Array);

              const hasContentType =
                options.headers &&
                Object.keys(options.headers).some((k) => k.toLowerCase() === 'content-type');

              if (isPlainObject && !hasContentType) {
                req = req.set('Content-Type', 'application/json');
              }

              req = req.send(options.body);
            }

            return req;
          };

          // Kibana refusing the connection is an infrastructure blip rather than a test
          // result, so it is resent a couple of times before the test is allowed to fail.
          const res = await sendWithConnectionRetry({
            buildRequest,
            describeRequest: `${method.toUpperCase()} ${normalizePathSlashes(url)}`,
            log,
            signal: options.signal,
          });

          return {
            statusCode: res.status,
            statusMessage: res.text,
            headers: res.headers,
            body: res.body,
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
    },
    { scope: 'worker' },
  ],
});
