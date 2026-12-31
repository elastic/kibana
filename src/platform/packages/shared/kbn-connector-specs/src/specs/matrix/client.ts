/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import { isPlainObject } from 'lodash';
import type { ActionContext } from '../../connector_spec';
import type { MatrixConfig } from './types';

const API_PATH = '/_matrix/client';

/** Matrix sends both fields with every error. */
interface MatrixErrorBody {
  errcode: string;
  error: string;
}

export interface MatrixRequest {
  method: 'GET' | 'POST' | 'PUT';
  /** Path below /_matrix/client, with each variable segment already encoded. */
  path: string;
  params?: Record<string, string | number | undefined>;
  data?: unknown;
}

/** Sends one request to the homeserver, and adds the text of Matrix to a failed one. */
export const matrixRequest = async <T>(
  ctx: ActionContext,
  { method, path, params, data }: MatrixRequest
): Promise<T> => {
  const { homeserverUrl } = ctx.config as MatrixConfig;
  try {
    const response = await ctx.client.request<T>({
      method,
      // The path of the configured address is kept: a homeserver can be served from a folder.
      url: `${homeserverUrl.replace(/\/+$/, '')}${API_PATH}${path}`,
      params,
      data,
    });
    // Every answer of Matrix is a JSON object. A portal or a proxy can answer HTTP 200 with a page.
    if (!isPlainObject(response.data)) {
      throw new Error(
        'The answer does not come from a Matrix server. Check that the homeserver URL points at the homeserver and not at a portal or a proxy.'
      );
    }
    return response.data;
  } catch (error) {
    if (isAxiosError<MatrixErrorBody>(error)) {
      const body = error.response?.data;
      if (body?.errcode) {
        error.message = `${error.message}: ${body.error} (${body.errcode})`;
      }
    }
    throw error;
  }
};

/** The events of a list. Matrix sends chunk even when it is empty. */
export const listedEvents = <T>(chunk: T[] | undefined): T[] => {
  if (!chunk) {
    throw new Error(
      'Matrix did not return the list. Check whether a proxy or a portal answered instead.'
    );
  }
  return chunk;
};

/** The ID that Matrix returns with a change. Without it, nothing shows that the change was made. */
export const confirmedId = (id: string | undefined): string => {
  if (!id) {
    throw new Error('Matrix returned no ID, so the change is not confirmed.');
  }
  return id;
};
