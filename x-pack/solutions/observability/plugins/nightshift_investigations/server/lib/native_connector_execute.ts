/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const REQUEST_TIMEOUT_MS = 60_000;

/** The auth headers and allowed hosts Actions resolves for a sandbox-capable connector. */
export interface ConnectorSandboxCredentials {
  headers: Record<string, string>;
  hosts: string[];
}

export interface NativeConnectorCall {
  method: 'GET';
  path: string;
  query?: Record<string, string | number>;
  headers: Record<string, string>;
}

/** Shaped like an HTTP connector's execute result, so the PagerDuty and Rootly clients take it. */
export interface NativeConnectorResult {
  status: 'ok' | 'error';
  data?: { status: number; data: unknown };
  message?: string;
  serviceMessage?: string;
}

/**
 * Read-only GETs to a fixed REST API with a native connector's credentials (the PagerDuty or
 * Rootly connector type). Their own sub-actions cannot page through arbitrary list endpoints, so
 * this uses the same credential resolution the investigation sandbox uses: Actions decrypts the
 * secret and returns the auth headers and the hosts they may go to. The headers are only ever
 * sent to `baseUrl`, which must be one of those hosts, and are never logged or returned.
 */
export const createNativeConnectorExecute = ({
  baseUrl,
  getCredentials,
  fetchImpl = fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
}: {
  baseUrl: string;
  getCredentials: () => Promise<ConnectorSandboxCredentials>;
  fetchImpl?: typeof fetch;
  /** Per request; a credentials check passes a short one. */
  timeoutMs?: number;
}): ((call: NativeConnectorCall) => Promise<NativeConnectorResult>) => {
  let credentials: Promise<ConnectorSandboxCredentials> | undefined;
  const base = new URL(baseUrl);
  return async ({ method, path, query = {}, headers }) => {
    try {
      credentials ??= getCredentials();
      const { headers: authHeaders, hosts } = await credentials;
      if (!hosts.includes(base.hostname)) {
        return {
          status: 'error',
          message: `The connector may not send its credentials to ${base.hostname}.`,
        };
      }
      const url = new URL(`${base.pathname.replace(/\/$/, '')}${path}`, base.origin);
      for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      let text: string;
      try {
        response = await fetchImpl(url, {
          method,
          headers: { ...headers, ...authHeaders },
          signal: controller.signal,
        });
        text = await response.text();
      } finally {
        clearTimeout(timeout);
      }
      let data: unknown = text;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        // Not JSON: keep the text, the clients only read JSON bodies.
      }
      return { status: 'ok', data: { status: response.status, data } };
    } catch (error) {
      // The message comes from Actions or fetch, neither of which includes header values.
      return { status: 'error', message: (error as Error).message };
    }
  };
};
