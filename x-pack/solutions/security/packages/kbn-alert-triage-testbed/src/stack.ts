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
  apiKey?: string;
}

export interface RemoteAccess {
  allowRemote: boolean;
  allowRemoteReset: boolean;
  reset: boolean;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export const isLocalUrl = (url: string): boolean => LOCAL_HOSTS.has(new URL(url).hostname);

export const assertStackAllowed = (
  config: Pick<StackConfig, 'esUrl' | 'kibanaUrl'>,
  access: RemoteAccess
): void => {
  const remote = [...new Set([config.esUrl, config.kibanaUrl])].filter((url) => !isLocalUrl(url));
  if (!remote.length) return;
  if (!access.allowRemote) {
    throw new Error(
      `${remote.join(' and ')} is not a local address. This command writes events and preview alerts to the stack, so it needs --allow-remote.`
    );
  }
  if (access.reset && !access.allowRemoteReset) {
    throw new Error(
      `--reset-streams deletes whole data streams, and ${remote.join(' and ')} is not a local address. Add --allow-remote-reset only if nothing on that stack needs to survive.`
    );
  }
};

type Json = Record<string, unknown>;

export const authHeader = ({ user, password, apiKey }: StackConfig): string =>
  apiKey
    ? `ApiKey ${apiKey.trim().replace(/^ApiKey\s+/i, '')}`
    : `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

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
