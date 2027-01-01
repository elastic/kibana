/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { fail } from './not_portable';

/** A request a handler made through the recording client. */
export interface RecordedCall {
  method: string;
  url: string;
  params?: Record<string, unknown>;
  headers?: Record<string, unknown>;
  data?: unknown;
}

interface RequestConfig {
  method?: string;
  url?: string;
  baseURL?: string;
  params?: Record<string, unknown>;
  headers?: Record<string, unknown>;
  data?: unknown;
}

export const RESPONSE_PATH = Symbol('responsePath');

const ARRAY_METHODS = new Set([
  'map',
  'filter',
  'flatMap',
  'slice',
  'forEach',
  'find',
  'findIndex',
  'some',
  'every',
  'includes',
  'join',
  'sort',
  'concat',
  'indexOf',
  'at',
  'flat',
  'reverse',
]);

// Fields a handler checks to tell a vendor's error from its data; in the `quiet` response mode
// they're absent.
const ERROR_FIELDS = new Set([
  'error',
  'errors',
  'fault',
  'faultstring',
  'err',
  'error_code',
  'errorCode',
  'errorMessage',
  'error_message',
]);

const MAX_REQUESTS = 5;

type ArrayMethod = (this: unknown[], ...args: unknown[]) => unknown;

/** A response whose reads are recorded in `reads`, and whose path `RESPONSE_PATH` gives. */
export const responseValue = (reads: Set<string>, responsePath: string, quiet: boolean): object =>
  new Proxy(() => {}, {
    get(_target, key) {
      if (key === RESPONSE_PATH) {
        return responsePath;
      }
      if (quiet && typeof key === 'string' && ERROR_FIELDS.has(key)) {
        return undefined;
      }
      if (key === Symbol.toPrimitive) {
        return (hint: string) => (hint === 'number' ? 0 : 'kbnresponse');
      }
      if (key === Symbol.iterator) {
        return function* empty() {};
      }
      if (typeof key === 'symbol' || key === 'then' || key === 'toJSON' || key === 'constructor') {
        return undefined;
      }
      if (key === 'length') {
        return 0;
      }
      if (ARRAY_METHODS.has(key)) {
        reads.add(responsePath);
        const method = (Array.prototype as unknown as Record<string, ArrayMethod>)[key];
        return method.bind([]);
      }
      if (key === 'reduce') {
        reads.add(responsePath);
        return (_fn: unknown, initial: unknown) => initial;
      }
      const nested = `${responsePath}.${key}`;
      reads.add(nested);
      return responseValue(reads, nested, quiet);
    },
    apply() {
      return responseValue(reads, `${responsePath}()`, quiet);
    },
    has() {
      return true;
    },
    ownKeys() {
      return [];
    },
  });

const joinUrl = (baseURL: string | undefined, url: string): string =>
  baseURL && !/^https?:/.test(url)
    ? `${baseURL.replace(/\/$/, '')}/${url.replace(/^\//, '')}`
    : url;

/** A stand-in for the axios client that records each request and answers with a recording response. */
export const recordingClient = (calls: RecordedCall[], reads: Set<string>, quiet: boolean) => {
  const headers = Object.defineProperty({}, 'get', { value: () => undefined, enumerable: false });
  const respond = () => ({
    status: 200,
    statusText: 'OK',
    headers,
    data: responseValue(reads, 'data', quiet),
  });
  const record = (method: string, url: string, config: RequestConfig = {}, data?: unknown) => {
    calls.push({
      method: method.toUpperCase(),
      url: joinUrl(config.baseURL, url),
      params: config.params,
      headers: config.headers,
      data,
    });
    if (calls.length > MAX_REQUESTS) {
      fail('it keeps making requests', 'pagination');
    }
    return Promise.resolve(respond());
  };
  const client = (config: RequestConfig | string, extra?: RequestConfig) =>
    typeof config === 'string'
      ? record('GET', config, extra)
      : record(config.method ?? 'GET', config.url ?? '', config, config.data);
  return Object.assign(client, {
    get: (url: string, config?: RequestConfig) => record('GET', url, config),
    delete: (url: string, config?: RequestConfig) => record('DELETE', url, config, config?.data),
    head: (url: string, config?: RequestConfig) => record('HEAD', url, config),
    options: (url: string, config?: RequestConfig) => record('OPTIONS', url, config),
    post: (url: string, data?: unknown, config?: RequestConfig) =>
      record('POST', url, config, data),
    put: (url: string, data?: unknown, config?: RequestConfig) => record('PUT', url, config, data),
    patch: (url: string, data?: unknown, config?: RequestConfig) =>
      record('PATCH', url, config, data),
    request: (config: RequestConfig) =>
      record(config.method ?? 'GET', config.url ?? '', config, config.data),
    getUri: (config: RequestConfig = {}) => {
      const url = joinUrl(config.baseURL, config.url ?? '');
      const query = new URLSearchParams(
        Object.entries(config.params ?? {})
          .filter(([, value]) => value !== undefined)
          .map(([name, value]) => [name, String(value)])
      ).toString();
      return query ? `${url}${url.includes('?') ? '&' : '?'}${query}` : url;
    },
    defaults: { headers: { common: {} } },
    interceptors: { request: { use: () => 0 }, response: { use: () => 0 } },
  });
};
