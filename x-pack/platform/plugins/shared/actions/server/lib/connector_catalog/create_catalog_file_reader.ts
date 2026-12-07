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
import type { ActionsConfigurationUtilities } from '../../actions_config';
import { request } from '../axios_utils';
import { getErrorMessage } from './get_error_message';
import type { CatalogFileReader } from './types';

// The URL without its user name and password, for error messages.
const redactUrl = (url: string): string => {
  try {
    const parsed = new URL(url);
    parsed.username = '';
    parsed.password = '';
    return parsed.href;
  } catch {
    return url;
  }
};

/**
 * Returns a reader that GETs catalog files with the actions network settings: proxy, TLS,
 * custom hosts and `allowedHosts`. Each request has a timeout and a size limit, and follows no
 * redirect.
 */
export const createCatalogFileReader = ({
  configurationUtilities,
  logger,
  timeoutMs,
  maxResponseBytes,
}: {
  configurationUtilities: ActionsConfigurationUtilities;
  logger: Logger;
  timeoutMs: number;
  maxResponseBytes: number;
}): CatalogFileReader => {
  // The Node http adapter: this runs on the server, never through a browser XHR.
  const client = axios.create({ adapter: 'http' });

  return async (url, { signal } = {}) => {
    signal?.throwIfAborted();
    const errorPrefix = `Failed to read connector catalog file ${redactUrl(url)}`;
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
        url,
        configurationUtilities,
        logger,
        responseType: 'arraybuffer',
        maxContentLength: maxResponseBytes,
        maxRedirects: 0,
        // Only a 200 carries the file: 204 or 206 would return no or partial content.
        validateStatus: (status) => status === 200,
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
      throw new Error(`${errorPrefix}: ${getErrorMessage(error).split(url).join(redactUrl(url))}`, {
        cause: error,
      });
    } finally {
      signal?.removeEventListener('abort', abortOnStop);
      deadline.removeEventListener('abort', abortOnTimeout);
      deadline.dispose();
    }
  };
};
