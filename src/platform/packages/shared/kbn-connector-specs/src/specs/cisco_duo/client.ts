/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError, AxiosRequestConfig } from 'axios';
import type { ActionContext } from '../../connector_spec';

// ---------------------------------------------------------------------------
// Config and secrets types
// ---------------------------------------------------------------------------

export interface CiscoDuoConfig {
  apiUrl?: string;
}

export interface CiscoDuoSecrets {
  integrationKey?: string;
  secretKey?: string;
  authIntegrationKey?: string;
  authSecretKey?: string;
}

// ---------------------------------------------------------------------------
// Config helpers
// ---------------------------------------------------------------------------

const DUO_HOSTNAME_RE = /^api-[a-zA-Z0-9]+\.(duosecurity|duofederal)\.com$/;

export const getApiUrl = (ctx: ActionContext): string => {
  const raw = ((ctx.config as CiscoDuoConfig | undefined)?.apiUrl ?? '').trim();
  if (!raw) {
    throw new Error('Cisco Duo connector is missing the required Duo API hostname.');
  }
  const url = raw.replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(
      `Cisco Duo API hostname is not a valid URL: ${url}. ` +
        'Use the full https URL from the Duo Admin Panel, e.g. https://api-XXXXXXXX.duosecurity.com.'
    );
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Cisco Duo API hostname must use HTTPS.');
  }
  if (!DUO_HOSTNAME_RE.test(parsed.hostname)) {
    throw new Error(
      `Cisco Duo API hostname must be a Duo tenant hostname ` +
        `(api-XXXXXXXX.duosecurity.com or api-XXXXXXXX.duofederal.com). Got: ${parsed.hostname}.`
    );
  }
  // Return parsed.origin (scheme + host + non-default port) so a stray path, query or
  // fragment cannot desync the HMAC canonical string, while a non-standard HTTPS port
  // is preserved and not silently dropped.
  return parsed.origin;
};

export const getAdminCredentials = (
  ctx: ActionContext
): { integrationKey: string; secretKey: string } => {
  const sec = ctx.secrets as CiscoDuoSecrets | undefined;
  const ikey = (sec?.integrationKey ?? '').trim();
  const skey = (sec?.secretKey ?? '').trim();
  if (!ikey || !skey) {
    throw new Error(
      'Cisco Duo connector is missing Admin API credentials (integrationKey and secretKey).'
    );
  }
  return { integrationKey: ikey, secretKey: skey };
};

export const getAuthCredentials = (
  ctx: ActionContext
): { integrationKey: string; secretKey: string } => {
  const sec = ctx.secrets as CiscoDuoSecrets | undefined;
  const ikey = (sec?.authIntegrationKey ?? '').trim();
  const skey = (sec?.authSecretKey ?? '').trim();
  if (!ikey || !skey) {
    throw new Error(
      'Auth API credentials (authIntegrationKey and authSecretKey) are not configured. ' +
        'These are required for the authenticate and preauthUser actions.'
    );
  }
  return { integrationKey: ikey, secretKey: skey };
};

// ---------------------------------------------------------------------------
// HMAC v2 (SHA-1) signing
// ---------------------------------------------------------------------------

/**
 * Computes the Duo HMAC v2 canonical request string and returns the
 * Authorization header value. See https://duo.com/docs/adminapi#authentication.
 *
 * Canonical string format (newline-separated):
 *   date\nmethod\nhost\npath\nparams
 *
 * Where:
 * - date: RFC 2822 date
 * - method: uppercase HTTP method
 * - host: lowercase API hostname (no scheme or port)
 * - path: request path
 * - params: form-encoded sorted params (query for GET/DELETE, body for POST)
 */
export const signRequest = async (opts: {
  date: string;
  method: string;
  host: string;
  path: string;
  params: Record<string, string | string[]>;
  integrationKey: string;
  secretKey: string;
}): Promise<string> => {
  // Duo HMAC v2 uses strict RFC 3986 encoding: only A-Za-z0-9-_.~ stay unencoded.
  // encodeURIComponent leaves !'()* unencoded; encode those too.
  const rfc3986Encode = (s: string) =>
    encodeURIComponent(s).replace(
      /[!'()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
    );

  // Each repeated param expands to a separate key=value pair, all sorted together.
  const sortedParams = Object.entries(opts.params)
    .flatMap(([k, v]) => (Array.isArray(v) ? v.map((vi) => [k, vi] as const) : [[k, v] as const]))
    .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`)
    .sort()
    .join('&');

  const canonical = [
    opts.date,
    opts.method.toUpperCase(),
    opts.host.toLowerCase(),
    opts.path,
    sortedParams,
  ].join('\n');

  const encoder = new TextEncoder();
  const keyData = encoder.encode(opts.secretKey);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyData,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sigBuffer = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(canonical));
  const hmacHex = Array.from(new Uint8Array(sigBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `Basic ${btoa(`${opts.integrationKey}:${hmacHex}`)}`;
};

/** Extract the hostname (without scheme or port) from a full URL. */
export const extractHost = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return url.replace(/^https?:\/\//, '').split(/[:/]/)[0];
  }
};

// ---------------------------------------------------------------------------
// Request helper
// ---------------------------------------------------------------------------

export interface DuoResponse {
  stat: 'OK' | 'FAIL';
  response?: unknown;
  metadata?: { next_offset?: unknown; total_objects?: number };
  code?: number;
  message?: string;
  message_detail?: string;
}

export async function duoRequest(
  ctx: ActionContext,
  opts: {
    method: 'GET' | 'POST' | 'DELETE';
    path: string;
    params?: Record<string, string | string[]>;
    useAuthCredentials?: boolean;
    timeout?: number;
  }
): Promise<DuoResponse> {
  const apiUrl = getApiUrl(ctx);
  const host = extractHost(apiUrl);
  const creds = opts.useAuthCredentials ? getAuthCredentials(ctx) : getAdminCredentials(ctx);

  const date = new Date().toUTCString();
  const params = opts.params ?? {};

  const auth = await signRequest({
    date,
    method: opts.method,
    host,
    path: opts.path,
    params,
    integrationKey: creds.integrationKey,
    secretKey: creds.secretKey,
  });

  const config: AxiosRequestConfig = {
    method: opts.method,
    url: `${apiUrl}${opts.path}`,
    headers: {
      Date: date,
      Authorization: auth,
    },
    timeout: opts.timeout ?? ctx.client.defaults.timeout,
    maxRedirects: 0,
  };

  if (opts.method === 'GET' || opts.method === 'DELETE') {
    // Query parameters for GET/DELETE — use indexes:null so axios serializes arrays as
    // key=v1&key=v2 (repeat), which matches the HMAC canonical string.
    if (Object.keys(params).length > 0) {
      config.params = params;
      config.paramsSerializer = { indexes: null };
    }
  } else {
    // Form-encoded body for POST — repeat encoding for array values
    const headers = config.headers as Record<string, string>;
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (Array.isArray(v)) {
        for (const vi of v) body.append(k, vi);
      } else {
        body.append(k, v);
      }
    }
    config.data = body.toString();
  }

  const response = await ctx.client.request<DuoResponse>(config);
  const body = response.data;

  if (body?.stat === 'FAIL') {
    const detail = body.message_detail ? ` (${body.message_detail})` : '';
    throw new Error(`${body.message ?? 'Duo API error'}${detail} (code ${body.code ?? 'unknown'})`);
  }
  if (body?.stat !== 'OK') {
    // A 2xx without stat:'OK' (e.g. an HTML proxy error page) must not silently
    // appear as a successful Duo write.
    throw new Error(
      `Unexpected Duo API response: stat="${body?.stat ?? 'missing'}" (expected "OK"). ` +
        'The endpoint may have returned a non-Duo response.'
    );
  }

  return body;
}

// ---------------------------------------------------------------------------
// Error formatting
// ---------------------------------------------------------------------------

export function throwApiError(err: unknown, fallback: string): never {
  const axiosErr = err as AxiosError<DuoResponse>;
  const response = axiosErr?.response;
  if (response) {
    const { status, data: body, headers } = response;
    if (body?.stat === 'FAIL') {
      const detail = body.message_detail ? ` (${body.message_detail})` : '';
      const msg = `${body.message ?? fallback}${detail} (HTTP ${status}, code ${
        body.code ?? 'unknown'
      })`;
      const wrapped = new Error(msg);
      // Preserve status and response so the Actions executor can inspect them (e.g. for 429).
      (wrapped as Error & { status: number; response: unknown }).status = status;
      (wrapped as Error & { status: number; response: unknown }).response = { status, headers };
      throw wrapped;
    }
    const wrapped = new Error(`${fallback} (HTTP ${status})`);
    (wrapped as Error & { status: number; response: unknown }).status = status;
    (wrapped as Error & { status: number; response: unknown }).response = { status, headers };
    throw wrapped;
  }
  const original = err instanceof Error ? err.message : String(err);
  throw new Error(`${fallback}: ${original}`);
}

// ---------------------------------------------------------------------------
// Query/body param builders
// ---------------------------------------------------------------------------

/** Build query/body params for Duo requests, dropping undefined values. Arrays use repeat encoding. */
export const buildParams = (
  entries: Array<[string, string | number | boolean | string[] | undefined]>
): Record<string, string | string[]> => {
  const result: Record<string, string | string[]> = {};
  for (const [key, value] of entries) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      if (value.length > 0) result[key] = value; // repeat encoding: users=DU1&users=DU2
    } else {
      result[key] = String(value);
    }
  }
  return result;
};
