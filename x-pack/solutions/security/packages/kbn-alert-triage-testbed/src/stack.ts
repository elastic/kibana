/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface StackConfig {
  esUrl: string;
  kibanaUrl: string;
  user: string;
  password: string;
}

type Json = Record<string, unknown>;

const authHeader = ({ user, password }: StackConfig): string =>
  `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

const request = async (
  config: StackConfig,
  baseUrl: string,
  method: string,
  path: string,
  options: { body?: unknown; headers?: Record<string, string>; ndjson?: string } = {}
): Promise<Json> => {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: authHeader(config),
      'kbn-xsrf': 'true',
      ...(options.ndjson
        ? { 'Content-Type': 'application/x-ndjson' }
        : { 'Content-Type': 'application/json' }),
      ...options.headers,
    },
    body: options.ndjson ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${path} failed with ${response.status}: ${text.slice(0, 400)}`);
  }
  return text ? (JSON.parse(text) as Json) : {};
};

export interface Stack {
  es: (method: string, path: string, body?: unknown) => Promise<Json>;
  bulk: (lines: string[]) => Promise<Json>;
  kibana: (
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>
  ) => Promise<Json>;
}

export const connectStack = (config: StackConfig): Stack => ({
  es: (method, path, body) => request(config, config.esUrl, method, path, { body }),
  bulk: (lines) =>
    request(config, config.esUrl, 'POST', '/_bulk?refresh=true', {
      ndjson: `${lines.join('\n')}\n`,
    }),
  kibana: (method, path, body, headers) =>
    request(config, config.kibanaUrl, method, path, { body, headers }),
});
