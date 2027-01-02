/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import { get, isPlainObject } from 'lodash';
import type { ActionContext } from '../../connector_spec';
import { DEFAULT_REGION, tokenUrlOf } from './constants';

const MAX_REASON_LENGTH = 500;

const withVendorMessage = (error: unknown): unknown => {
  if (!isAxiosError<{ message?: unknown } | null>(error) || !error.response) return error;
  const { data, headers } = error.response;
  // ESET can answer without a body, and a proxy with an HTML page.
  if (typeof data?.message === 'string') {
    error.message = `${error.message}: ${data.message.slice(0, MAX_REASON_LENGTH)}`;
  }
  // ESET support asks for this identifier.
  if (headers['request-id']) {
    error.message = `${error.message} (request-id ${headers['request-id']})`;
  }
  return error;
};

export interface EsetRequest {
  method: 'GET' | 'POST' | 'DELETE';
  /** Each ESET Connect service has its own host. */
  service: 'device-management' | 'automation' | 'application-control' | 'incident-management';
  path: string;
  params?: Record<string, string | string[] | number | boolean | undefined>;
  data?: unknown;
  /** Reads the result of an earlier identical request that was still pending. */
  responseId?: string;
}

/**
 * Sends one request to ESET Connect and returns what `toResult` makes of the answer. When ESET is
 * not ready after 30 seconds, it answers HTTP 202 without a body. The result is then
 * `{ pending: true, responseId }`, so that it does not look like an empty list or a change that was
 * made.
 */
export const esetRequest = async <T = unknown>(
  ctx: ActionContext,
  { method, service, path, params, data, responseId }: EsetRequest,
  toResult: (answer: T) => unknown = (answer) => answer
): Promise<unknown> => {
  const region = String(ctx.config?.region ?? DEFAULT_REGION);
  const expectedTokenUrl = tokenUrlOf(region);
  if (ctx.secrets?.tokenUrl !== expectedTokenUrl) {
    throw new Error(
      `The token URL ${ctx.secrets?.tokenUrl} does not match the region ${region}. Use ${expectedTokenUrl}.`
    );
  }
  try {
    const response = await ctx.client.request<T>({
      method,
      url: `https://${region}.${service}.eset.systems${path}`,
      params,
      // ESET reads displayNames=a&displayNames=b, not displayNames[]=a, the default form.
      paramsSerializer: { indexes: null },
      data,
      headers: responseId ? { 'response-id': responseId } : undefined,
      // A redirect can turn a change into a read, which would look like a success.
      maxRedirects: method === 'GET' ? undefined : 0,
    });
    if (response.status === 202) {
      const pendingId = response.headers['response-id'] ?? responseId;
      if (!pendingId) {
        throw new Error(
          'ESET is not ready and gave no response-id, so the result cannot be read. If it was a change, check it in ESET PROTECT before you try again.'
        );
      }
      return { pending: true, responseId: pendingId };
    }
    return toResult(response.data);
  } catch (error) {
    throw withVendorMessage(error);
  }
};

const notConfirmed = (missing: string) =>
  new Error(
    `ESET answered without ${missing}, so the change is not confirmed. Check it in ESET PROTECT before you try again.`
  );

/**
 * Returns the answer to a change when `field` has its UUID, which the next action needs. A page
 * that answers HTTP 200 in place of ESET must not look like a change that was made.
 */
export const confirmed =
  (field: string) =>
  (answer: unknown): unknown => {
    if (!get(answer, [field, 'uuid'])) {
      throw notConfirmed(`${field}.uuid`);
    }
    return answer;
  };

/** The same check for a change that ESET answers with an empty object, which has no field. */
export const jsonObject = (answer: unknown): unknown => {
  if (!isPlainObject(answer)) {
    throw notConfirmed('a JSON object');
  }
  return answer;
};
