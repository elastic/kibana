/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectionOptions } from 'tls';
import { Agent, ProxyAgent } from 'undici';
import { timeoutSignal } from '@kbn/std';
import { redactUrl, redactUrlIn } from './redact_url';
import type { RegistryReader } from './types';

export type VerificationMode = 'full' | 'certificate' | 'none';

export interface HttpReaderTlsOptions {
  /** PEM contents. They replace the default trust store. */
  certificateAuthorities?: string[];
  verificationMode?: VerificationMode;
}

export interface HttpReaderOptions {
  /** Same role as xpack.fleet.registryProxyUrl. */
  proxyUrl?: string;
  /** For https registries, through the proxy or not. Never for the proxy itself. */
  tls?: HttpReaderTlsOptions;
  timeoutMs: number;
  maxResponseBytes: number;
}

// Undefined when the Node defaults apply: the default trust store and full verification.
const getTlsOptions = ({
  certificateAuthorities = [],
  verificationMode = 'full',
}: HttpReaderTlsOptions = {}): ConnectionOptions | undefined => {
  if (certificateAuthorities.length === 0 && verificationMode === 'full') {
    return undefined;
  }
  return {
    ...(certificateAuthorities.length > 0 && { ca: certificateAuthorities }),
    rejectUnauthorized: verificationMode !== 'none',
    // The chain is checked, the host name is not.
    ...(verificationMode === 'certificate' && { checkServerIdentity: () => undefined }),
  };
};

/**
 * The default reader: fetch, as Fleet's registry client, through `proxyUrl` when set, and
 * with the `tls` options for https registries.
 * Follows no redirect, and bounds the time and size of each response.
 */
export const createHttpReader = ({
  proxyUrl,
  tls,
  timeoutMs,
  maxResponseBytes,
}: HttpReaderOptions): RegistryReader => {
  const tlsOptions = getTlsOptions(tls);
  // Like Fleet's registry proxy: plain HTTP requests are forwarded, HTTPS ones are tunneled.
  // The TLS options go to the registry at the end of the tunnel (`requestTls`), never to the proxy
  // (`proxyTls`): a proxy is checked against the default trust store, whatever the registry is.
  const dispatcher = proxyUrl
    ? new ProxyAgent({ uri: proxyUrl, proxyTunnel: false, requestTls: tlsOptions })
    : tlsOptions
      ? new Agent({ connect: tlsOptions })
      : undefined;

  const read = async (url: string, signal: AbortSignal): Promise<Buffer> => {
    const { href, headers } = withoutCredentials(url);
    const response = await fetch(href, {
      headers,
      redirect: 'error',
      signal,
      ...(dispatcher ? { dispatcher } : {}),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new Error(`HTTP ${response.status}`);
    }
    return readBody(response, maxResponseBytes);
  };

  return async (url, { signal } = {}) => {
    const deadline = timeoutSignal(timeoutMs);
    try {
      return await read(url, signal ? AbortSignal.any([signal, deadline]) : deadline);
    } catch (error) {
      const target = redactUrl(url);
      if (deadline.aborted) {
        throw new Error(`Failed to read ${target}: no response after ${timeoutMs} ms`);
      }
      // fetch rejects network failures with a generic message, and the reason in the `cause`
      const reason = error.cause?.message
        ? `${error.message}: ${error.cause.message}`
        : error.message;
      throw new Error(`Failed to read ${target}: ${redactUrlIn(reason, url)}`);
    } finally {
      deadline.dispose();
    }
  };
};

/**
 * fetch rejects a URL with a user name and password, so they are sent as Basic authorization.
 */
const withoutCredentials = (url: string): { href: string; headers: Record<string, string> } => {
  const parsed = new URL(url);
  if (!parsed.username && !parsed.password) {
    return { href: url, headers: {} };
  }
  const credentials = `${decodeURIComponent(parsed.username)}:${decodeURIComponent(
    parsed.password
  )}`;
  parsed.username = '';
  parsed.password = '';
  return {
    href: parsed.href,
    headers: { authorization: `Basic ${Buffer.from(credentials).toString('base64')}` },
  };
};

const readBody = async (response: Response, maxBytes: number): Promise<Buffer> => {
  if (!response.body) {
    return Buffer.alloc(0);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    size += chunk.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error(`content size over limit: ${maxBytes}`);
    }
    chunks.push(chunk.value);
  }
  return Buffer.concat(chunks);
};
