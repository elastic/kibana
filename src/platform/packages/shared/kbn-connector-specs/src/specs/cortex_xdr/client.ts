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
import { API_PREFIX } from './constants';

/**
 * The base every route is appended to: <API URL>/public_api/v1. The config schema accepts only
 * https://api-<tenant>.xdr.<region>.paloaltonetworks.com with an optional slash, so the origin is the URL.
 */
export const getApiBase = (ctx: ActionContext): string =>
  `${new URL(String(ctx.config?.apiUrl)).origin}${API_PREFIX}`;

const MAX_DETAIL_LENGTH = 500;

const describeDetail = (value: unknown): string => {
  if (value === undefined || value === null || value === '') return '';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > MAX_DETAIL_LENGTH ? `${text.slice(0, MAX_DETAIL_LENGTH)}...` : text;
};

/** The vendor's error text: reply.err_msg and reply.err_extra, or the same fields at the top level. */
export const vendorErrorText = (data: unknown): string => {
  if (typeof data === 'string') return describeDetail(data);
  if (typeof data !== 'object' || data === null) return '';
  const body = data as Record<string, unknown>;
  const reply = (
    typeof body.reply === 'object' && body.reply !== null ? body.reply : body
  ) as Record<string, unknown>;
  return [describeDetail(reply.err_msg), describeDetail(reply.err_extra)].filter(Boolean).join(' ');
};

/** Marks a request that changes state in Cortex XDR. */
export interface StateChange {
  /** The action the caller used, named in the error text. */
  readonly action: string;
  /** What to read before sending the request again, e.g. 'getActionStatus'. */
  readonly check: string;
}

/**
 * A failed request is thrown with the vendor's error text. The HTTP status, the response headers
 * and the vendor body stay on error.response, where the Kibana action executor and callers read
 * them; the request config, which holds the signed key headers, is not kept. A request that gets
 * no answer is thrown as a new error with the error code only. A response over the Kibana size
 * limit keeps the client's "maxContentLength size of <n> exceeded" text, which Workflows reads.
 * A state-changing request that answers 5xx, gets no answer or gets a reply over the size limit
 * may already have been applied, and the message says so.
 */
const toRequestError = (path: string, error: unknown, change?: StateChange): unknown => {
  if (!isAxiosError(error)) return error;
  if (!error.response) {
    const sizeLimit = /maxContentLength size of \d+ exceeded/.exec(error.message)?.[0];
    const base = sizeLimit
      ? `Cortex XDR response to ${path} is too large: ${sizeLimit}. Ask for fewer rows (a lower maxResults or limit, or a narrower filter).`
      : `Cortex XDR request to ${path} got no answer (${error.code ?? error.message})`;
    let message = base;
    if (change) {
      message = sizeLimit
        ? `${base} ${change.action} may already have been dispatched: check ${change.check} before sending it again.`
        : `${change.action} may already have been dispatched: Cortex XDR did not answer (${
            error.code ?? error.message
          }). Check ${change.check} before sending it again.`;
    }
    return Object.assign(new Error(message), { code: error.code });
  }
  const { status, headers, data } = error.response;
  // A body without reply.err_msg or err_extra (seen on a live HTTP 400) is shown as it is, shortened.
  const body = describeDetail(data);
  const detail = vendorErrorText(data) || (body === '{}' ? '' : body);
  const dispatched =
    change && status >= 500
      ? `. The request may already have been dispatched: check ${change.check} before sending it again.`
      : '';
  const message =
    status === 429
      ? 'Cortex XDR rate limit reached (HTTP 429): the tenant allows 10 API requests per second, shared by all API keys, and Cortex XDR sends no Retry-After header. Call the action again later.'
      : `Cortex XDR request to ${path} failed (HTTP ${status})${detail ? `: ${detail}` : ''}${dispatched}`;
  return Object.assign(new Error(message), {
    status,
    response: { status, headers: { ...headers }, data },
  });
};

export interface XdrRequest {
  /** Route below /public_api/v1, already encoded, e.g. '/endpoints/get_endpoint'. */
  readonly path: string;
  readonly method?: 'POST' | 'GET';
  readonly body?: unknown;
  /** Set on every request that changes state (see toRequestError). */
  readonly stateChanging?: StateChange;
}

/** Sends one request to the tenant and returns the response body. The auth type signs it. */
export const xdrRequest = async <T = unknown>(
  ctx: ActionContext,
  { path, method = 'POST', body, stateChanging }: XdrRequest
): Promise<T> => {
  try {
    const response = await ctx.client.request<T>({
      method,
      url: `${getApiBase(ctx)}${path}`,
      ...(body !== undefined ? { data: body } : {}),
    });
    return response.data;
  } catch (error) {
    throw toRequestError(path, error, stateChanging);
  }
};

/** POSTs { request_data } to a route and returns the response body. */
export const xdrPost = async <T = unknown>(
  ctx: ActionContext,
  path: string,
  requestData: unknown,
  stateChanging?: StateChange
): Promise<T> => xdrRequest<T>(ctx, { path, body: { request_data: requestData }, stateChanging });

/**
 * The tag and hash list APIs answer a bare boolean. Anything but true (false, or an err_code
 * object) means the change was not confirmed.
 */
export const expectTrue = (body: unknown, action: string): void => {
  const confirmed =
    body === true ||
    (typeof body === 'object' && body !== null && (body as { reply?: unknown }).reply === true);
  if (!confirmed) {
    const detail = vendorErrorText(body) || describeDetail(body);
    throw new Error(
      `${action}: Cortex XDR did not confirm the change: ${detail || 'the answer was not true'}`
    );
  }
};

export interface Filter {
  readonly field: string;
  readonly operator: string;
  readonly value: unknown;
}

/** The filter that targets exactly these endpoints. */
export const endpointIdFilter = (endpointIds: readonly string[]): Filter[] => [
  { field: 'endpoint_id_list', operator: 'in', value: [...endpointIds] },
];

/** Adds a filter when its value was given (and, for lists, is not empty). */
export const pushFilter = (
  filters: Filter[],
  field: string,
  operator: string,
  value: unknown
): void => {
  if (value === undefined || (Array.isArray(value) && value.length === 0)) return;
  filters.push({ field, operator, value });
};

export interface PageRequest<TBody> {
  readonly path: string;
  /** request_data without search_from/search_to. */
  readonly requestData: Record<string, unknown>;
  readonly searchFrom: number;
  /** Rows to read, at most 100 (the vendor's page limit). */
  readonly maxResults: number;
  /** The rows of the page. */
  readonly itemsOf: (body: TBody) => unknown[] | undefined;
  /** The total the vendor reports for the query, when it reports one. */
  readonly totalOf: (body: TBody) => number | undefined;
}

export interface PageResult<TBody> {
  readonly body: TBody;
  readonly items: unknown[];
  /** The offset to pass as searchFrom for the next page, or null when this page was the last. */
  readonly nextSearchFrom: number | null;
}

/**
 * Reads one page (search_from/search_to) of at most maxResults rows. The caller reads the next
 * page by calling the action again with nextSearchFrom.
 */
export const readPage = async <TBody>(
  ctx: ActionContext,
  { path, requestData, searchFrom, maxResults, itemsOf, totalOf }: PageRequest<TBody>
): Promise<PageResult<TBody>> => {
  const body = await xdrPost<TBody>(ctx, path, {
    ...requestData,
    search_from: searchFrom,
    search_to: searchFrom + maxResults,
  });
  const items = (itemsOf(body) ?? []).slice(0, maxResults);
  const next = searchFrom + items.length;
  const total = totalOf(body);
  const more = items.length === maxResults && (total === undefined || next < total);
  return { body, items, nextSearchFrom: more ? next : null };
};
