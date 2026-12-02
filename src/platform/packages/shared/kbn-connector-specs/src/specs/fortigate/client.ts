/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { API_PREFIX, FORTI_ERROR, MAX_OBJECT_NAME } from './constants';

/** The parts of a FortiOS response body the connector reads; every other key is passed through. */
export interface FortigateBody {
  status?: string;
  http_status?: number;
  error?: number;
  mkey?: string | number;
  results?: unknown;
  vdom?: string;
  version?: string;
  build?: number;
  serial?: string;
  matched_count?: number;
  size?: number;
  next_idx?: number;
  limit_reached?: boolean;
  revision?: string;
  cli_error?: string;
  message?: string;
  [key: string]: unknown;
}

/** The response envelope FortiOS repeats on every answer; returned with every action result. */
export interface FortigateEnvelope {
  status: string | null;
  vdom: string | null;
  version: string | null;
  build: number | null;
  serial: string | null;
}

/** Returns the FortiGate origin from the connector config; the connector adds the API path. */
export const getUnitOrigin = (ctx: ActionContext): string => {
  const raw = typeof ctx.config?.apiUrl === 'string' ? ctx.config.apiUrl.trim() : '';
  if (!raw) {
    throw new Error(
      'FortiGate connector is missing the required management address (config apiUrl).'
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`FortiGate management address is not a valid URL: ${raw}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('FortiGate management address must use https.');
  }
  return parsed.origin;
};

/**
 * Percent-encodes a value for one URL path segment, leaving nothing unescaped.
 * encodeURIComponent keeps !'()*, which FortiOS object names may contain.
 */
export const encodeSegment = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );

/**
 * Checks a FortiOS object name before it is put in a URL path: a blank, whitespace-only or
 * absent name, a dot segment or a control character never reaches a request. Returns the
 * trimmed name; the caller encodes it with {@link encodeSegment}.
 */
export const requireObjectName = (
  value: string | undefined | null,
  label: string,
  maxLength: number = MAX_OBJECT_NAME
): string => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed === '') {
    throw new Error(`${label} must be a non-empty name; no request was sent.`);
  }
  if (trimmed === '.' || trimmed === '..' || /%2e%2e/i.test(trimmed) || /%2f/i.test(trimmed)) {
    throw new Error(
      `${label} must not be a path segment such as "." or ".."; no request was sent.`
    );
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error(`${label} must not contain control characters; no request was sent.`);
  }
  if (trimmed.length > maxLength) {
    throw new Error(`${label} must be at most ${maxLength} characters.`);
  }
  return trimmed;
};

/**
 * The guard that makes a mass deletion unconstructable. A DELETE on a group's member
 * collection with no member name answers HTTP 200 `status: success` and removes EVERY member
 * (confirmed on FortiOS 8.0.2), so an empty, whitespace-only, null or absent member name fails
 * here, before any address is assembled, and no request is issued.
 */
export const requireMemberName = (value: string | undefined | null): string =>
  requireObjectName(
    value,
    'Address group member name: a request without a member name deletes every member of the group, so it'
  );

/**
 * Virtual domain names are case-sensitive and are sent exactly as given: a wrong-case name
 * answers HTTP 424 just like an unknown one. Only a blank value is refused.
 */
export const requireVdom = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined;
  if (value.trim() === '') {
    throw new Error('vdom must not be blank; leave it out to use the default virtual domain.');
  }
  return value;
};

export type QueryValue = string | number | boolean | undefined;

/** Drops unset and blank values; everything else is sent as given. */
export const toQuery = (params: Record<string, QueryValue> = {}): Record<string, QueryValue> => {
  const out: Record<string, QueryValue> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    out[key] = value;
  }
  return out;
};

/** The HTTP status and the FortiOS numeric error of a failed request (both on error.response). */
const failureOf = (error: unknown): { status?: number; code?: number } => {
  const response = (error as AxiosError<FortigateBody> | undefined)?.response;
  const code = response?.data?.error;
  return { status: response?.status, code: typeof code === 'number' ? code : undefined };
};

/** True when FortiOS reports a duplicate (-5 on 8.0.2, -15 on older builds). */
export const isDuplicateError = (error: unknown): boolean => {
  const { code } = failureOf(error);
  return code === FORTI_ERROR.DUPLICATE || code === FORTI_ERROR.DUPLICATE_LEGACY;
};

/** True when a write names an object that does not exist (error -3). */
export const isEntryNotFoundError = (error: unknown): boolean =>
  failureOf(error).code === FORTI_ERROR.NOT_FOUND;

/** True for HTTP 404, which is what a read or a delete of a missing object answers. */
export const isHttpNotFound = (error: unknown): boolean => failureOf(error).status === 404;

/** True when FortiOS kept the object because something still references it (error -23). */
export const isInUseError = (error: unknown): boolean =>
  failureOf(error).code === FORTI_ERROR.IN_USE;

export interface FortigateRequest {
  /** Action name used in error messages. */
  action: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** Path below /api/v2, with every caller value already percent-encoded. */
  path: string;
  params?: Record<string, QueryValue>;
  body?: unknown;
  /** Virtual domain, sent verbatim (case-sensitive). */
  vdom?: string;
}

/**
 * Sends exactly one FortiOS request and returns its body. Nothing is retried: three failed
 * token logins from one source address within 60 seconds lock that address out, and FortiGate
 * then rejects calls without reading the token, so a second attempt can only lengthen the
 * lockout. A failed request is thrown as the platform error, which carries the HTTP status
 * and the FortiOS body; a 200 must also carry `status: success`.
 */
export const fgRequest = async <T extends FortigateBody = FortigateBody>(
  ctx: ActionContext,
  { action, method, path, params, body, vdom }: FortigateRequest
): Promise<T> => {
  const url = `${getUnitOrigin(ctx)}${API_PREFIX}${path}`;
  const response = await ctx.client.request<T>({
    method,
    url,
    params: toQuery({ ...params, vdom: requireVdom(vdom) }),
    ...(body !== undefined ? { data: body } : {}),
  });
  const data = (response.data ?? {}) as FortigateBody;
  // A 200 is not proof of a FortiOS answer: a captive portal, a reverse proxy or an HTML login
  // page answers 200 with a body that carries no FortiOS envelope. Every response is checked
  // before any handler reads it, for a write exactly as for a read.
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error(
      `FortiGate ${action} answered HTTP ${response.status}, but not with a FortiOS API response: the body is not a JSON object. Check that the configured URL points at the management interface of the unit and not at a portal or a proxy.`
    );
  }
  if (typeof data.status !== 'string') {
    throw new Error(
      `FortiGate ${action} answered HTTP ${response.status}, but not with a FortiOS API response: the body carries no status envelope. Check that the configured URL points at the management interface of the unit and not at a portal or a proxy.`
    );
  }
  if (data.status !== 'success') {
    const code = typeof data.error === 'number' ? `, error ${data.error}` : '';
    const reported =
      typeof data.http_status === 'number' ? `, http_status ${data.http_status}` : '';
    throw new Error(
      `FortiGate ${action} answered HTTP ${response.status} with status ${data.status}${reported}${code}.`
    );
  }
  return data as T;
};

/** The envelope FortiOS repeats on every answer. */
export const toEnvelope = (body: FortigateBody): FortigateEnvelope => ({
  status: typeof body.status === 'string' ? body.status : null,
  vdom: typeof body.vdom === 'string' ? body.vdom : null,
  version: typeof body.version === 'string' ? body.version : null,
  build: typeof body.build === 'number' ? body.build : null,
  serial: typeof body.serial === 'string' ? body.serial : null,
});

export interface ListResult extends FortigateEnvelope {
  results: unknown[];
  matchedCount: number | null;
  size: number | null;
  /** FortiOS `next_idx`, passed through unchanged. It is a table index, not a cursor. */
  nextIdx: number | null;
  limitReached: boolean | null;
  /**
   * `start` of this call plus the number of entries it returned: the start of the next page,
   * and the only value a caller pages with.
   */
  nextStart: number;
  returned: number;
}

/**
 * Normalises one page of a configuration table. FortiOS returns one page per call and the
 * connector never pages by itself: the next page is asked for with `nextStart`, never with
 * `nextIdx`, which is the table index of the last returned entry plus one.
 */
export const toListResult = (
  body: FortigateBody,
  start: number = 0,
  page: { count?: number; singleObject?: boolean } = {}
): ListResult => {
  const results = Array.isArray(body.results) ? body.results : [];
  const reported = typeof body.limit_reached === 'boolean' ? body.limit_reached : null;
  // FortiOS reports limit_reached for the whole table, so a lookup of one object by id or by
  // name, and a page that came back shorter than the page size, both repeat the table's flag
  // although nothing was truncated. Only a full page can have been cut short.
  const truncated =
    page.singleObject === true || (typeof page.count === 'number' && results.length < page.count)
      ? false
      : reported;
  return {
    results,
    matchedCount: typeof body.matched_count === 'number' ? body.matched_count : null,
    size: typeof body.size === 'number' ? body.size : null,
    nextIdx: typeof body.next_idx === 'number' ? body.next_idx : null,
    limitReached: truncated,
    nextStart: start + results.length,
    returned: results.length,
    ...toEnvelope(body),
  };
};

/** The first entry of a single-object read (`GET .../{name}` answers a one-entry list). */
export const firstResult = (body: FortigateBody): Record<string, unknown> | undefined => {
  const results = Array.isArray(body.results) ? body.results : [];
  const first = results[0];
  return first && typeof first === 'object' ? (first as Record<string, unknown>) : undefined;
};
