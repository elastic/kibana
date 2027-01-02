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

/** WithSecure Elements has one API host for every region. */
export const BASE_URL = 'https://api.connect.withsecure.com';

const MAX_REASON_LENGTH = 500;

interface ErrorBody {
  message?: unknown;
  details?: unknown;
  transactionId?: string;
}

/** WithSecure support asks for this identifier. */
const reference = (transactionId?: string): string =>
  transactionId ? ` (transactionId ${transactionId})` : '';

const withVendorMessage = (error: unknown): unknown => {
  if (!isAxiosError<ErrorBody | null>(error)) return error;
  const { message, details, transactionId } = error.response?.data ?? {};
  // A proxy can answer with an error of another form, such as an HTML page.
  if (typeof message === 'string') {
    const reason = details ? `${message} ${JSON.stringify(details)}` : message;
    error.message = `${error.message}: ${reason.slice(0, MAX_REASON_LENGTH)}${reference(
      transactionId
    )}`;
  }
  return error;
};

export interface WithSecureRequest {
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  params?: Record<string, string | string[] | number | boolean | undefined>;
  data?: unknown;
  /** The status that confirms a change. */
  expectedStatus?: number;
}

/** Sends one request to the WithSecure Elements API. */
export const withSecureRequest = async <T = unknown>(
  ctx: ActionContext,
  { method, path, params, data, expectedStatus }: WithSecureRequest
): Promise<T> => {
  try {
    const response = await ctx.client.request<T>({
      method,
      url: `${BASE_URL}${path}`,
      params,
      // WithSecure reads status=new&status=closed, not status[]=new, the default form.
      paramsSerializer: { indexes: null },
      data,
      // The list of devices needs it: another media type of this path returns statistics.
      headers: { Accept: 'application/json' },
      // A redirect can turn a change into a read, which would look like a success.
      maxRedirects: method === 'GET' ? undefined : 0,
      // A page that answers 200 in place of WithSecure must not look like a success.
      ...(expectedStatus && { validateStatus: (status: number) => status === expectedStatus }),
    });
    return response.data;
  } catch (error) {
    throw withVendorMessage(error);
  }
};

/** An answer with HTTP status 207, which gives one status for each target. */
export interface MultiStatus {
  multistatus: Array<{ target?: string; status: number; details?: string; operationId?: string }>;
  transactionId?: string;
}

/**
 * The item of the only target. WithSecure also answers 207 when it refuses a change, so only the
 * status of the item tells.
 */
export const itemOf = (
  { multistatus: [item] = [], transactionId }: Partial<MultiStatus>,
  acceptedStatus: number
) => {
  if (!item) {
    throw new Error(
      `WithSecure gave no status for the request, so it is not confirmed${reference(transactionId)}`
    );
  }
  if (item.status !== acceptedStatus) {
    throw new Error(
      `WithSecure refused the request with status ${item.status}: ${
        item.details ?? 'no details'
      }${reference(transactionId)}`
    );
  }
  return { ...item, transactionId };
};
