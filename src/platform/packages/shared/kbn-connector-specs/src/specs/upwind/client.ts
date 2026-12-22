/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError, AxiosResponse } from 'axios';
import type { ActionContext } from '../../connector_spec';
import type { Region } from './constants';
import { DEFAULT_REGION, ORG_ID_MAX, REGION_SERVERS, TOKEN_URLS, VENDOR } from './constants';

type HttpMethod = 'GET' | 'POST' | 'PATCH';
/** Query parameters; a list is sent as repeated keys (status=OPEN&status=ARCHIVED). */
export type Params = Record<string, string | number | readonly string[] | undefined>;

/**
 * Returns the API origin of the region selected in the connector config. A token URL of another
 * region fails before any request: its token would only get 401 answers from this region.
 */
export const getApiOrigin = (ctx: ActionContext): string => {
  const region = (ctx.config?.region as Region | undefined) ?? DEFAULT_REGION;
  const tokenUrl = ctx.secrets?.tokenUrl;
  if (typeof tokenUrl === 'string' && tokenUrl !== TOKEN_URLS[region]) {
    throw new Error(
      `${VENDOR} token URL ${tokenUrl} is not the one of region ${region}: choose ${TOKEN_URLS[region]}`
    );
  }
  return REGION_SERVERS[region];
};

const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;
/** Characters an identifier placed in a URL path may not hold: separators, query, fragment, escapes, spaces, controls. */
const UNSAFE_ID_CHARS = /[/\\?#%\s\u0000-\u001f\u007f]/;

/** Returns why a value cannot be used as one URL path segment, or undefined when it can. */
export const idProblem = (value: string): string | undefined => {
  if (value.length === 0) return 'must not be empty';
  if (DOT_SEGMENT.test(value)) return 'must not be "." or ".."';
  if (UNSAFE_ID_CHARS.test(value)) {
    return 'must not contain slashes, backslashes, "?", "#", "%", spaces or control characters';
  }
  return undefined;
};

/** Returns why an organization ID cannot be used, or undefined when it can. */
export const orgIdProblem = (raw: string): string | undefined => {
  const value = raw.trim();
  if (value.length > ORG_ID_MAX)
    return `${VENDOR} organization ID must be at most ${ORG_ID_MAX} characters`;
  const problem = idProblem(value);
  return problem ? `${VENDOR} organization ID ${problem}` : undefined;
};

/** The path below the API origin for one organization: /v1|v2/organizations/{organization-id}{rest}. */
export const orgPath = (ctx: ActionContext, version: 'v1' | 'v2', rest: string): string => {
  const raw = typeof ctx.config?.organizationId === 'string' ? ctx.config.organizationId : '';
  const problem = orgIdProblem(raw);
  if (problem) throw new Error(problem);
  return `/${version}/organizations/${encodeURIComponent(raw.trim())}${rest}`;
};

/** One encoded path segment of a checked identifier. */
export const segment = (value: string): string => {
  const problem = idProblem(value);
  if (problem) throw new Error(`Identifier ${problem}`);
  return encodeURIComponent(value);
};

const VENDOR_TEXT_MAX = 300;

/** Vendor text for an error message: control characters become one space, at most 300 characters. */
const vendorText = (text: string): string => {
  const line = text.replace(/[\u0000-\u001f\u007f]+/g, ' ');
  return line.length > VENDOR_TEXT_MAX ? `${line.slice(0, VENDOR_TEXT_MAX - 3)}...` : line;
};

/** Fails a read whose answer carries an upstream errors array (never reported as "not found"). */
export const failOnUpstreamErrors = (action: string, data: unknown): void => {
  const errors = (data as { errors?: unknown } | undefined)?.errors;
  if (Array.isArray(errors) && errors.length > 0) {
    throw new Error(`${VENDOR} ${action} returned errors: ${vendorText(JSON.stringify(errors))}`);
  }
};

export interface VendorRequest {
  method: HttpMethod;
  /** Path below the API origin with every caller value already encoded (see orgPath and segment). */
  path: string;
  params?: Params;
  data?: unknown;
}

/** Statuses whose message stays as it is: the actions name the 404 and 409 cases, and 401, 403 and 429 are clear. */
const KEEP_MESSAGE_STATUSES: ReadonlySet<number> = new Set([401, 403, 404, 409, 429]);

/** The code, message and field of each entry of a vendor errors body, as plain text of at most 300 characters. */
export const vendorErrorDetail = (data: unknown): string | undefined => {
  const errors = (data as { errors?: unknown } | undefined)?.errors;
  if (!Array.isArray(errors)) return undefined;
  const parts = errors.flatMap((entry) => {
    const { code, message, field } = (entry ?? {}) as Record<string, unknown>;
    const text = [code, message].filter((part) => typeof part === 'string' && part).join(': ');
    if (!text) return [];
    return [typeof field === 'string' && field ? `${text} (field ${field})` : text];
  });
  return parts.length > 0 ? vendorText(parts.join('; ')) : undefined;
};

/** The error for a 200 answer without the documented list (an errors body or an HTML page), with the vendor detail. */
export const unexpectedResponse = (data: unknown): Error => {
  const detail = vendorErrorDetail(data);
  return new Error(`${VENDOR} returned an unexpected response${detail ? `: ${detail}` : ''}`);
};

/**
 * Sends one request; a failure is thrown as the platform error with its HTTP status. A 4xx answer other than
 * 401, 403, 404, 409 and 429 gets the vendor's error code, message and field appended to its message.
 */
export const vendorRequest = <T = unknown>(
  ctx: ActionContext,
  { method, path, params, data }: VendorRequest
): Promise<AxiosResponse<T>> =>
  ctx.client
    .request<T>({
      method,
      url: `${getApiOrigin(ctx)}${path}`,
      params,
      // The vendor spec sends a list as repeated keys (status=OPEN&status=ARCHIVED), never key[]=a.
      paramsSerializer: { indexes: null },
      data,
    })
    .catch((error: AxiosError) => {
      const status = error?.response?.status;
      if (
        status !== undefined &&
        status >= 400 &&
        status < 500 &&
        !KEEP_MESSAGE_STATUSES.has(status)
      ) {
        const detail = vendorErrorDetail(error.response?.data);
        if (detail) error.message = `${error.message}: ${detail}`;
      }
      throw error;
    });

export interface SearchPage {
  items: unknown[];
  metadata: Record<string, unknown>;
}

/**
 * Shapes one page of a v2 search: items and metadata. A next_cursor equal to the cursor that was
 * sent is dropped (the caller would read the same page again) and flagged as repeatedCursor.
 */
export const toSearchPage = (data: unknown, sentCursor: string | undefined): SearchPage => {
  const body = data as { items?: unknown; metadata?: Record<string, unknown> } | undefined;
  if (!Array.isArray(body?.items)) throw unexpectedResponse(data);
  const metadata = { ...body.metadata };
  if (sentCursor !== undefined && metadata.next_cursor === sentCursor) {
    delete metadata.next_cursor;
    metadata.repeatedCursor = true;
  }
  return { items: body.items, metadata };
};
