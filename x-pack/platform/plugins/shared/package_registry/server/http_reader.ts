/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Agent as HttpsAgent } from 'https';
import type { AgentOptions } from 'https';
import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import fetch from 'node-fetch';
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

// The TLS options belong to the connection to the registry. They are not passed to the
// HttpsProxyAgent constructor, which would apply them to an https proxy instead: a proxy is
// checked against the default trust store, whatever the registry is. The connection to the registry
// takes its TLS options from the request, so they are added to it here.
class TlsHttpsProxyAgent extends HttpsProxyAgent<string> {
  constructor(
    proxyUrl: string,
    private readonly tlsOptions: AgentOptions | undefined
  ) {
    super(proxyUrl);
  }

  connect(...[request, options]: Parameters<HttpsProxyAgent<string>['connect']>) {
    return super.connect(request, { ...options, ...this.tlsOptions });
  }
}

// Undefined when the Node defaults apply: the default trust store and full verification.
const getTlsOptions = ({
  certificateAuthorities = [],
  verificationMode = 'full',
}: HttpReaderTlsOptions = {}): AgentOptions | undefined => {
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
 * The default reader: node-fetch, as Fleet's registry client, through `proxyUrl` when set, and
 * with the `tls` options for https registries.
 * Follows no redirect, and bounds the time and size of each response.
 */
export const createHttpReader = ({
  proxyUrl,
  tls,
  timeoutMs,
  maxResponseBytes,
}: HttpReaderOptions): RegistryReader => {
  const httpAgent = proxyUrl ? new HttpProxyAgent(proxyUrl) : undefined;
  const tlsOptions = getTlsOptions(tls);
  const httpsAgent = proxyUrl
    ? new TlsHttpsProxyAgent(proxyUrl, tlsOptions)
    : tlsOptions
      ? new HttpsAgent(tlsOptions)
      : undefined;

  const read = async (url: string, signal: AbortSignal): Promise<Buffer> => {
    const response = await fetch(url, {
      agent: url.startsWith('https:') ? httpsAgent : httpAgent,
      redirect: 'error',
      size: maxResponseBytes,
      signal,
    });
    if (response.status !== 200) {
      throw new Error(`HTTP ${response.status}`);
    }
    return response.buffer();
  };

  return async (url, { signal } = {}) => {
    // Follows the caller's signal and the deadline. AbortSignal.any is not in every runtime,
    // such as the jsdom environment of Jest tests.
    const controller = new AbortController();
    const abort = () => controller.abort();
    const deadline = timeoutSignal(timeoutMs);
    try {
      signal?.addEventListener('abort', abort, { once: true });
      deadline.addEventListener('abort', abort, { once: true });
      if (signal?.aborted || deadline.aborted) {
        abort();
      }
      return await read(url, controller.signal);
    } catch (error) {
      const target = redactUrl(url);
      if (deadline.aborted) {
        throw new Error(`Failed to read ${target}: no response after ${timeoutMs} ms`);
      }
      // node-fetch errors name the URL, with any user name and password in it.
      throw new Error(`Failed to read ${target}: ${redactUrlIn(error.message, url)}`);
    } finally {
      signal?.removeEventListener('abort', abort);
      deadline.removeEventListener('abort', abort);
      deadline.dispose();
    }
  };
};
