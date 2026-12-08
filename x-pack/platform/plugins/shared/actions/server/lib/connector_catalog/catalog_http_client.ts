/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import axios, { isAxiosError } from 'axios';
import type { AxiosResponse } from 'axios';
import type { Logger } from '@kbn/core/server';
import { timeoutSignal } from '@kbn/std';
import type { RegistryReader } from '@kbn/package-registry-plugin/server';
import type { ActionsConfigurationUtilities } from '../../actions_config';
import { request } from '../axios_utils';
import { getErrorMessage } from './get_error_message';
import type { CatalogRequestOptions } from './types';

export interface CatalogHttpClient {
  get(url: URL, options?: CatalogRequestOptions): Promise<Buffer>;
}

export const createCatalogHttpClient = ({
  timeoutMs,
  maxResponseBytes,
  configurationUtilities,
  logger,
}: {
  timeoutMs: number;
  maxResponseBytes: number;
  configurationUtilities: ActionsConfigurationUtilities;
  logger: Logger;
}): CatalogHttpClient => {
  const client = axios.create();

  const get = async (url: URL, { signal }: CatalogRequestOptions = {}): Promise<Buffer> => {
    signal?.throwIfAborted();
    const errorPrefix = `Connector catalog request to "${url.pathname}" failed`;
    const controller = new AbortController();
    const abortOnStop = () => controller.abort(signal?.reason);
    const timeoutReason = new Error(`request timed out after ${timeoutMs} ms`);
    const abortOnTimeout = () => controller.abort(timeoutReason);
    const deadline = timeoutSignal(timeoutMs);
    try {
      signal?.addEventListener('abort', abortOnStop, { once: true });
      deadline.addEventListener('abort', abortOnTimeout, { once: true });
      const { data }: AxiosResponse<Buffer | ArrayBuffer> = await request({
        axios: client,
        url: url.href,
        configurationUtilities,
        logger,
        responseType: 'arraybuffer',
        maxContentLength: maxResponseBytes,
        maxRedirects: 0,
        timeout: timeoutMs,
        signal: controller.signal,
      });
      return Buffer.isBuffer(data) ? data : Buffer.from(data);
    } catch (error) {
      if (controller.signal.reason === timeoutReason) {
        throw new Error(`${errorPrefix}: ${timeoutReason.message}`, { cause: error });
      }
      if (isAxiosError(error)) {
        if (error.response) {
          throw new Error(`${errorPrefix}: HTTP ${error.response.status}`, { cause: error });
        }
        if (error.message.includes('maxContentLength')) {
          throw new Error(
            `${errorPrefix}: response exceeds the size limit of ${maxResponseBytes} bytes`,
            { cause: error }
          );
        }
      }
      throw new Error(`${errorPrefix}: ${getErrorMessage(error)}`, { cause: error });
    } finally {
      signal?.removeEventListener('abort', abortOnStop);
      deadline.removeEventListener('abort', abortOnTimeout);
      deadline.dispose();
    }
  };

  return { get };
};

/**
 * The catalog HTTP client as a package registry reader, so the registry reads through the actions
 * network settings: proxy, TLS, allowed hosts, the response timeout and the size limit.
 */
export const createCatalogRegistryReader = (
  options: Parameters<typeof createCatalogHttpClient>[0]
): RegistryReader => {
  const { get } = createCatalogHttpClient(options);
  return async (url, { signal } = {}) => get(new URL(url), { signal });
};
