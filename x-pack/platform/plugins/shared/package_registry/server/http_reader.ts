/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import fetch from 'node-fetch';
import { timeoutSignal } from '@kbn/std';
import type { RegistryReader } from './types';

export interface HttpReaderOptions {
  /** Same role as xpack.fleet.registryProxyUrl. */
  proxyUrl?: string;
  timeoutMs: number;
  maxResponseBytes: number;
}

/**
 * The default reader: node-fetch, as Fleet's registry client, through `proxyUrl` when set.
 * Follows no redirect, and bounds the time and size of each response.
 */
export const createHttpReader = ({
  proxyUrl,
  timeoutMs,
  maxResponseBytes,
}: HttpReaderOptions): RegistryReader => {
  const httpAgent = proxyUrl ? new HttpProxyAgent(proxyUrl) : undefined;
  const httpsAgent = proxyUrl ? new HttpsProxyAgent(proxyUrl) : undefined;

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
    const deadline = timeoutSignal(timeoutMs);
    try {
      return await read(url, signal ? AbortSignal.any([signal, deadline]) : deadline);
    } catch (error) {
      if (deadline.aborted) {
        throw new Error(`Failed to read ${url}: no response after ${timeoutMs} ms`);
      }
      throw new Error(`Failed to read ${url}: ${error.message}`);
    } finally {
      deadline.dispose();
    }
  };
};
