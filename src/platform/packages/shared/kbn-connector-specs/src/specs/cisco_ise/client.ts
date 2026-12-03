/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError } from 'axios';
import { Parser } from 'xml2js';
import type { ActionContext } from '../../connector_spec';

/** Configuration API (External RESTful Services): JSON, reached on port 443 through the gateway. */
export const ERS_PATH = '/ers/config';
/** Monitoring API: XML, reached on the same address. */
export const MNT_PATH = '/admin/API/mnt';

/** The envelope every configuration API list answers with. */
export interface SearchResultBody {
  SearchResult?: {
    total?: number;
    resources?: Array<Record<string, unknown>>;
    nextPage?: { href?: string; rel?: string; type?: string };
  };
}

/** The first message title carries the reason the node refused a configuration API call. */
export interface ErsErrorBody {
  ERSResponse?: { messages?: Array<{ title?: string; type?: string; code?: number }> };
}

/**
 * The address of the administration node, with no path. The config schema already checks it
 * is a URL; only https is accepted, because every call carries an administrator password.
 */
export const getBaseUrl = (ctx: ActionContext): string => {
  const url = new URL(String(ctx.config?.url));
  if (url.protocol !== 'https:') {
    throw new Error('Cisco ISE URL must use https.');
  }
  return url.origin;
};

/**
 * One percent-encoded path segment. A value that is only dots would change the route, so it
 * is refused rather than sent.
 */
export const encodeSegment = (value: string, field: string): string => {
  if (/^\.+$/.test(value)) {
    throw new Error(`Cisco ISE ${field} must not be "${value}".`);
  }
  return encodeURIComponent(value);
};

export interface ErsRequestOptions {
  action: string;
  method: 'GET' | 'PUT' | 'PATCH' | 'POST';
  path: string;
  params?: Record<string, string | number>;
  data?: unknown;
}

/**
 * The reason ISE gave for a refused call. ISE answers ordinary mistakes (an unknown policy, no
 * session for an address) with 400, 404 or 500, so the status alone does not say what went
 * wrong. The configuration API puts the reason in ERSResponse.messages[0].title; the monitoring
 * API answers in XML whose description is always the same generic line, so its reason is in
 * internal-error-info. A body with neither, such as the empty body of a 404, gives undefined.
 */
const iseReason = (error: unknown): string | undefined => {
  const data = (error as AxiosError)?.response?.data;
  if (typeof data === 'string') {
    return (
      /<internal-error-info>([\s\S]*?)<\/internal-error-info>/.exec(data)?.[1].trim() || undefined
    );
  }
  return (data as ErsErrorBody | null | undefined)?.ERSResponse?.messages?.[0]?.title;
};

/** ISE reports an address it has no session for as a server error with this sentence. */
export const isNoSessionData = (error: unknown): boolean =>
  (iseReason(error) ?? '').includes('Session data is not available');

/** True when ISE refused the call with this status and exactly this reason, case aside. */
export const isIseRefusal = (error: unknown, status: number, reason: string): boolean =>
  (error as AxiosError)?.response?.status === status &&
  (iseReason(error) ?? '').trim().toLowerCase() === reason;

/**
 * A refused call as one error naming the action, the status and the reason ISE gave. Nothing is
 * retried; the response stays on the error, so the executor still reads its status and headers.
 */
export const iseError = (action: string, error: unknown): Error => {
  const { message, response } = error as AxiosError;
  if (response === undefined) return new Error(`Cisco ISE ${action} failed: ${message}`);
  const reason = iseReason(error);
  return Object.assign(
    new Error(
      `Cisco ISE ${action} failed with status code ${response.status}${reason ? `: ${reason}` : '.'}`
    ),
    { response }
  );
};

/** Sends one configuration API request and returns the parsed body. */
export const ersRequest = async <T>(ctx: ActionContext, opts: ErsRequestOptions): Promise<T> => {
  const url = `${getBaseUrl(ctx)}${ERS_PATH}${opts.path}`;
  try {
    const response = await ctx.client.request<T>({
      method: opts.method,
      url,
      headers: {
        Accept: 'application/json',
        ...(opts.data === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(opts.params === undefined ? {} : { params: opts.params }),
      ...(opts.data === undefined ? {} : { data: opts.data }),
    });
    return response.data;
  } catch (error) {
    throw iseError(opts.action, error);
  }
};

/** `size` and `page` as the configuration API takes them. */
export const pageParams = (input: { size: number; page: number }) => ({
  size: input.size,
  page: input.page,
});

/** The three filter inputs as the one `field.OPERATOR.value` value ISE expects. */
export const filterParam = (input: {
  filterField?: string;
  filterOperator?: string;
  filterValue?: string;
}): { filter: string } | Record<string, never> => {
  const { filterField, filterOperator, filterValue } = input;
  if (filterField === undefined || filterOperator === undefined || filterValue === undefined) {
    return {};
  }
  return { filter: `${filterField}.${filterOperator}.${filterValue}` };
};

const xmlParser = new Parser({
  explicitArray: false,
  explicitRoot: true,
  mergeAttrs: true,
  trim: true,
});

/** The monitoring API answers in XML; attributes are merged in, since the lists carry counts there. */
export const parseMntXml = async (xml: string): Promise<Record<string, unknown>> =>
  (await xmlParser.parseStringPromise(xml)) as Record<string, unknown>;

/** The single child of a monitoring answer, whatever ISE named its root element. */
export const mntRoot = (parsed: Record<string, unknown>): Record<string, unknown> => {
  const [first] = Object.values(parsed);
  return first !== null && typeof first === 'object' ? (first as Record<string, unknown>) : {};
};

/** xml2js collapses a one-element list into an object; callers always want the list. */
export const toArray = (value: unknown): Array<Record<string, unknown>> => {
  if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
  if (value !== null && typeof value === 'object') return [value as Record<string, unknown>];
  return [];
};

/** Sends one monitoring API request and returns its parsed XML body. */
export const mntRequest = async (
  ctx: ActionContext,
  action: string,
  path: string
): Promise<Record<string, unknown>> => {
  const url = `${getBaseUrl(ctx)}${MNT_PATH}${path}`;
  let body: string;
  try {
    const response = await ctx.client.request<string>({
      method: 'GET',
      url,
      headers: { Accept: 'application/xml' },
    });
    body = String(response.data);
  } catch (error) {
    throw iseError(action, error);
  }
  return parseMntXml(body);
};
