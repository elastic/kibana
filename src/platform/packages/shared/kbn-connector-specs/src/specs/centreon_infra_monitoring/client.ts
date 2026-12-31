/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { isRecord } from '../../lib/is_record';
import type { CentreonConfig, TargetInput } from './types';

const API_PATH = '/api/latest';
const CHECK_URL =
  'Check that the configured URL points at Centreon, with its folder, and not at a portal or a proxy.';
const NOT_CENTREON = `Centreon did not return an API response. ${CHECK_URL}`;

interface CentreonRequest {
  method: 'GET' | 'POST' | 'DELETE';
  /** Path below /api/latest. */
  path: string;
  params?: Record<string, string | number | boolean | undefined>;
  data?: Record<string, unknown>;
}

/** Sends one request to the API, and adds the text of Centreon to a failed one. */
export const centreonRequest = async <T>(
  ctx: ActionContext,
  { path, ...request }: CentreonRequest
): Promise<T> => {
  const { url } = ctx.config as CentreonConfig;
  try {
    const { status, data } = await ctx.client.request<T>({
      ...request,
      // The path of the configured address is kept: Centreon is served from a folder.
      url: `${url.replace(/\/+$/, '')}${API_PATH}${path}`,
    });
    // Centreon responds to a read with a JSON object, and to a change with 204. A portal responds 200
    // with a page, and so does Centreon when the folder is wrong. A redirect can turn a change into a
    // read, which responds 200 too.
    if (request.method === 'GET' && !isRecord(data)) {
      throw new Error(NOT_CENTREON);
    }
    if (request.method !== 'GET' && status !== 204) {
      throw new Error(`Centreon did not confirm the command. ${CHECK_URL}`);
    }
    return data;
  } catch (error) {
    if (isAxiosError<{ message?: string }>(error)) {
      const message = error.response?.data?.message;
      if (message) {
        error.message = `${error.message}: ${message}`;
      }
    }
    throw error;
  }
};

/** A list of a response. Centreon sends it even when it is empty. */
export const receivedList = <T>(list: T[] | undefined): T[] => {
  if (!list) {
    throw new Error(NOT_CENTREON);
  }
  return list;
};

/** Sends one change. The response only says that Centreon received it, not that it was applied. */
export const sendCommand = async (ctx: ActionContext, command: CentreonRequest) => {
  await centreonRequest(ctx, command);
  return { accepted: true };
};

/** The host or the service of an action, as the paths of the API name it. */
export const targetPath = ({ hostId, serviceId }: TargetInput): string =>
  serviceId === null ? `/hosts/${hostId}` : `/hosts/${hostId}/services/${serviceId}`;
