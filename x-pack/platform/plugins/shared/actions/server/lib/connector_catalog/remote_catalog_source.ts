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
import { CATALOG_MANIFEST_FILE_NAME } from './constants';
import { getErrorMessage } from './get_error_message';
import type { CatalogRequestOptions, CatalogSource } from './types';

export const createRemoteCatalogSource = ({
  url,
  timeoutMs,
  maxResponseBytes,
  configurationUtilities,
  logger,
}: {
  url: string;
  timeoutMs: number;
  maxResponseBytes: number;
  configurationUtilities: ActionsConfigurationUtilities;
  logger: Logger;
}): CatalogSource => {
  const client = axios.create();
  const root = new URL(url);
  root.pathname = `${root.pathname.replace(/\/+$/, '')}/`;

  const read = async (path: string, { signal }: CatalogRequestOptions = {}): Promise<Buffer> => {
    const file = new URL(path, root);
    if (file.origin !== root.origin || !file.pathname.startsWith(root.pathname)) {
      throw new Error(`Connector catalog file "${path}" is outside the catalog root`);
    }

    signal?.throwIfAborted();
    const errorPrefix = `Failed to read connector catalog file "${path}"`;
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
        url: file.href,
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

  return {
    getManifest: async (options) =>
      (await read(CATALOG_MANIFEST_FILE_NAME, options)).toString('utf8'),
    getDefinition: async ({ path }, options) => (await read(path, options)).toString('utf8'),
    getAsset: ({ path }, options) => read(path, options),
  };
};
