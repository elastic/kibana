/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Strata Cloud Manager API requests. The oauth_client_credentials auth type gets the service
 * account token and sends it on every request; this module builds the URLs and adds the vendor's
 * error text to a failed request.
 */

import { isAxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { API_ORIGIN } from './constants';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
export type Params = Record<string, string | number | undefined>;
export type JsonObject = Record<string, unknown>;

export interface ScmRequest {
  /** Name of the action, used in error messages. */
  action: string;
  method: Method;
  /** Absolute API path, for example /config/objects/v1/addresses. */
  path: string;
  params?: Params;
  data?: unknown;
}

/**
 * The vendor's error bodies: `_errors[0].message` of the configuration APIs, `error.message` of an
 * authorization failure and `result.error.error-message` of the directory service.
 */
interface VendorErrorBody {
  _errors?: Array<{ message?: string }>;
  error?: { message?: string };
  result?: { error?: { 'error-message'?: string } };
}

/**
 * Puts the action, the HTTP status and the vendor's error text at the front of the message of a
 * failed request. The axios error itself, with its response, is kept.
 */
const withVendorMessage = (action: string, error: unknown): unknown => {
  if (!isAxiosError<VendorErrorBody>(error) || !error.response) return error;
  const { status, data } = error.response;
  const vendorText =
    data?._errors?.[0]?.message || data?.error?.message || data?.result?.error?.['error-message'];
  error.message = `${action}: ${status} ${vendorText || error.message}`;
  return error;
};

/** Sends one Strata Cloud Manager API request; the auth type adds the bearer token. */
export const scmRequest = async <T = JsonObject>(
  ctx: ActionContext,
  req: ScmRequest
): Promise<T> => {
  try {
    const response = await ctx.client.request<T>({
      method: req.method,
      url: `${API_ORIGIN}${req.path}`,
      params: req.params,
      data: req.data,
    });
    return response.data;
  } catch (error) {
    throw withVendorMessage(req.action, error);
  }
};

/** The vendor refuses repeated items in these lists (uniqueItems), so repeats are sent once. */
export function unique(values: string[]): string[];
export function unique(values: string[] | undefined): string[] | undefined;
export function unique(values: string[] | undefined): string[] | undefined {
  return values === undefined ? undefined : [...new Set(values)];
}

/** One URL path segment; ids are validated before they get here. */
export const idSegment = (value: string): string => encodeURIComponent(value);
