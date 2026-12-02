/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { Method } from 'axios';
import type { ActionContext } from '../../connector_spec';

/** Every Privilege Cloud REST route sits under this path on the tenant's Privilege Cloud host. */
export const API_BASE_PATH = '/PasswordVault/API';

/** An error from the Privilege Cloud API, with its HTTP status and vendor error code. */
export class IdiraApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly code?: string,
    /** The vendor ErrorMessage, with any secret the call sent left out. */
    public readonly vendorMessage?: string
  ) {
    super(message);
    this.name = 'IdiraApiError';
  }
}

/** Privilege Cloud tenant hosts: <subdomain>.privilegecloud.cyberark.cloud, or .com before Shared Services. */
const PRIVILEGE_CLOUD_HOST_SUFFIXES = [
  '.privilegecloud.cyberark.cloud',
  '.privilegecloud.cyberark.com',
] as const;

/** Identity tenant hosts, which issue the platform token: <tenant-id>.id.cyberark.cloud. */
const IDENTITY_HOST_SUFFIXES = ['.id.cyberark.cloud'] as const;

/**
 * Whether a URL is https on a subdomain of one of the hosts. Unparseable values pass here; the URL
 * schemas reject them.
 */
const isHttpsOnHost = (url: string, suffixes: readonly string[]): boolean => {
  try {
    const { protocol, hostname } = new URL(url);
    return (
      protocol === 'https:' &&
      suffixes.some((suffix) => hostname.endsWith(suffix) && hostname.length > suffix.length)
    );
  } catch {
    return true;
  }
};

/** Whether a URL is an https Privilege Cloud tenant address, the only host that gets the access token. */
export const isSecureApiUrl = (url: string): boolean =>
  isHttpsOnHost(url, PRIVILEGE_CLOUD_HOST_SUFFIXES);

/** Whether a URL is an https identity tenant address, the only host that gets the client secret. */
export const isSecureTokenUrl = (url: string): boolean =>
  isHttpsOnHost(url, IDENTITY_HOST_SUFFIXES);

export const INSECURE_API_URL_MESSAGE =
  'The Privilege Cloud URL must be an https address on privilegecloud.cyberark.cloud or privilegecloud.cyberark.com, for example https://your-subdomain.privilegecloud.cyberark.cloud, because every request carries the access token.';

export const INSECURE_TOKEN_URL_MESSAGE =
  'The token URL must be an https address on id.cyberark.cloud, for example https://your-tenant-id.id.cyberark.cloud/oauth2/platformtoken, because the token request carries the client secret.';

/**
 * Whether a URL has no query string or fragment. The connector appends the API path to the
 * Privilege Cloud URL, so a "?" or "#" would move every action path out of the URL path.
 * Unparseable values pass here; the URL schemas reject them.
 */
export const hasNoQueryOrFragment = (url: string): boolean => {
  try {
    const { search, hash } = new URL(url);
    return search === '' && hash === '' && !url.includes('?') && !url.includes('#');
  } catch {
    return true;
  }
};

export const API_URL_QUERY_MESSAGE =
  'The Privilege Cloud URL cannot contain a query string (?) or a fragment (#). Enter only the tenant address, for example https://your-subdomain.privilegecloud.cyberark.cloud.';

/**
 * The configured Privilege Cloud URL without trailing slashes and without a trailing
 * /PasswordVault or /PasswordVault/API, which users often paste from the portal address.
 * Refuses a Privilege Cloud URL that is not an https Privilege Cloud address or that has a query
 * string or fragment, and a token URL that is not an https identity tenant address. Both are
 * refused when the connector is saved; the check here covers a connector saved before that rule
 * existed.
 */
export const getApiUrl = (ctx: ActionContext): string => {
  const raw = ctx.config?.apiUrl;
  const configured = typeof raw === 'string' ? raw.trim() : '';
  if (!configured) {
    throw new IdiraApiError('The connector is missing the Privilege Cloud URL.');
  }
  if (!isSecureApiUrl(configured)) {
    throw new IdiraApiError(INSECURE_API_URL_MESSAGE);
  }
  if (!hasNoQueryOrFragment(configured)) {
    throw new IdiraApiError(API_URL_QUERY_MESSAGE);
  }
  const tokenUrl = ctx.secrets?.tokenUrl;
  if (typeof tokenUrl === 'string' && !isSecureTokenUrl(tokenUrl.trim())) {
    throw new IdiraApiError(INSECURE_TOKEN_URL_MESSAGE);
  }
  return configured.replace(/\/+$/, '').replace(/\/passwordvault(\/api)?$/i, '');
};

/**
 * Per-request timeout. The configured Actions timeout (xpack.actions.responseTimeout) wins when it
 * is lower; the token request uses the Kibana default.
 */
export const REQUEST_TIMEOUT_MS = 30_000;

/** The timeout of one request: REQUEST_TIMEOUT_MS, or the configured Actions timeout when lower. */
export const requestTimeout = (ctx: ActionContext): number => {
  const configured = ctx.client.defaults?.timeout;
  return typeof configured === 'number' && configured > 0
    ? Math.min(REQUEST_TIMEOUT_MS, configured)
    : REQUEST_TIMEOUT_MS;
};

/**
 * Axios error codes that mean the request never reached Privilege Cloud: the host name did not
 * resolve, the connection was refused, the TLS handshake failed, or the URL or an option was invalid.
 */
const NOT_SENT_CODES: ReadonlySet<string> = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ERR_INVALID_URL',
  'ERR_BAD_OPTION',
  'ERR_BAD_OPTION_VALUE',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

/**
 * Whether a failed request never reached Privilege Cloud. An error that is not an Axios error was
 * thrown before the request was sent, for example by the Actions allowedHosts check; an Axios error
 * says so by its code. A timeout or a connection reset after sending is not in this group.
 */
const wasNotSent = (error: unknown): boolean => {
  if (!isAxiosError(error)) {
    return true;
  }
  const { code } = error;
  return typeof code === 'string' && (NOT_SENT_CODES.has(code) || /^ERR_SSL_/.test(code));
};

const MAY_HAVE_APPLIED_TEXT =
  'Privilege Cloud may have applied the change: check the current state before you run the action again.';

/**
 * The Axios text for a response cut at the response size limit, for example "maxContentLength size
 * of 1048576 exceeded". The message keeps it: Workflows reads it to report the step's own limit.
 */
const responseTooLargeText = (error: unknown): string | undefined =>
  error instanceof Error
    ? /maxContentLength size of \d+ exceeded/.exec(error.message)?.[0]
    : undefined;

const RESPONSE_TOO_LARGE_TEXT =
  "The response is larger than the response size limit: the step's max-step-size in a workflow, otherwise the xpack.actions.maxResponseContentLength setting. Request a smaller page with a lower limit (or narrow the search), or raise the limit.";

/** Seconds (or an HTTP date) from a Retry-After header, as milliseconds. */
export const parseRetryAfter = (value: unknown): number | undefined => {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined;
  }
  const seconds = Number(value);
  if (String(value).trim() !== '' && Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1000;
  }
  const date = Date.parse(String(value));
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
};

/** The Retry-After hint of an answer as a sentence, or an empty string when there is none. */
const waitHint = (headers: unknown): string => {
  const value =
    typeof headers === 'object' && headers !== null
      ? (headers as Record<string, unknown>)['retry-after']
      : undefined;
  const waitMs = parseRetryAfter(value);
  return waitMs === undefined
    ? ''
    : ` Privilege Cloud asks to wait ${Math.ceil(
        waitMs / 1000
      )} s before the next request (Retry-After).`;
};

export interface IdiraRequestOptions {
  method: Method;
  /** Path below /PasswordVault/API, starting with "/". Every interpolated value must already be encoded. */
  path: string;
  params?: Record<string, string | number | boolean | undefined>;
  data?: unknown;
  /** What the call needs on the safe or vault; named in the error when the API answers 403. */
  permission: string;
  /** What the call acts on, for the 404 message, for example "account 12_3". */
  target: string;
  /** What already exists when the API answers 409; defaults to target. */
  conflictTarget?: string;
  /** Values that must never appear in an error message (a password the call sends). */
  redact?: Array<string | undefined>;
  /** Extra sentence for a 403 or 404 answer. */
  accessHint?: string;
}

interface IdiraErrorBody {
  ErrorCode?: string;
  ErrorMessage?: string;
  Details?: unknown;
}

/**
 * A secret shorter than this could match ordinary words of a message, so it is not cut out of the
 * text: a vendor or network message that contains it is left out instead.
 */
const MIN_REDACT_LENGTH = 8;

const redactSecrets = (text: string, secrets: Array<string | undefined> = []): string =>
  secrets.reduce<string>(
    (acc, secret) =>
      secret && secret.length >= MIN_REDACT_LENGTH ? acc.split(secret).join('[REDACTED]') : acc,
    text
  );

/** The text, or a placeholder when it contains a secret too short to cut out. */
const withoutShortSecrets = (text: string, secrets: Array<string | undefined> = []): string =>
  secrets.some((secret) => secret && secret.length < MIN_REDACT_LENGTH && text.includes(secret))
    ? '(message left out because it contains a value the call sent)'
    : text;

/** Whether the call sends a secret: its errors then never quote what Privilege Cloud answered. */
const sendsSecret = (options: Pick<IdiraRequestOptions, 'redact'>): boolean =>
  options.redact?.some(Boolean) ?? false;

const NOT_QUOTED_TEXT =
  "Privilege Cloud's message is not quoted, because the request carried a secret";

/**
 * Turns an Axios error into a message that says what failed and what to do. It quotes only the
 * vendor's ErrorCode and ErrorMessage, never the request body, and for a call that sends a secret
 * not even those: only the HTTP status.
 * A Retry-After hint is reported for every method. When a request that changes data was sent and
 * then timed out, lost its connection or got a 5xx answer, the message says the change may have been
 * applied; a request that was never sent does not get that note.
 */
export const formatIdiraError = (error: unknown, options: IdiraRequestOptions): IdiraApiError => {
  const label = `${options.method.toUpperCase()} ${API_BASE_PATH}${options.path}`;
  const isWrite = options.method.toUpperCase() !== 'GET';
  const tooLarge = responseTooLargeText(error);
  if (tooLarge) {
    return new IdiraApiError(
      `Privilege Cloud request ${label} failed (${tooLarge}). ${RESPONSE_TOO_LARGE_TEXT}`
    );
  }
  if (!isAxiosError(error) || !error.response) {
    const reason = withoutShortSecrets(
      error instanceof Error ? error.message : String(error),
      options.redact
    );
    const uncertain = isWrite && !wasNotSent(error);
    return new IdiraApiError(
      redactSecrets(
        `Privilege Cloud request ${label} failed: ${reason}.${
          uncertain ? ` ${MAY_HAVE_APPLIED_TEXT}` : ''
        }`,
        options.redact
      )
    );
  }
  const { status, data, headers } = error.response;
  const body = (typeof data === 'object' && data !== null ? data : undefined) as
    | IdiraErrorBody
    | undefined;
  const quoted = !sendsSecret(options);
  const code = quoted && typeof body?.ErrorCode === 'string' ? body.ErrorCode : undefined;
  const vendorMessage = quoted
    ? typeof body?.ErrorMessage === 'string'
      ? body.ErrorMessage
      : error.message
    : NOT_QUOTED_TEXT;
  const detail = `HTTP ${status}${code ? ` ${code}` : ''}: ${vendorMessage}`;
  const hint = options.accessHint ? ` ${options.accessHint}` : '';
  const wait = waitHint(headers);

  let message: string;
  if (status === 400) {
    message = `Privilege Cloud rejected the request ${label} (${detail}).`;
  } else if (status === 401) {
    message = `Authentication failed for ${label} (${detail}). Check the token URL (your identity tenant), the client ID and the client secret. The cached token was discarded, so the next call requests a new one.`;
  } else if (status === 403) {
    message = `Forbidden: ${label} (${detail}). The service user lacks ${options.permission}.${hint}`;
  } else if (status === 404) {
    message = `Not found: ${options.target} (${detail}).${hint}`;
  } else if (status === 409) {
    message = `Already exists: ${options.conflictTarget ?? options.target} (${detail}).`;
  } else if (status === 429) {
    message = `Rate limited by Privilege Cloud on ${label} (${detail}).${
      wait || ' Wait, then run the action again.'
    }`;
  } else if (status >= 500) {
    message = `Privilege Cloud error ${status} on ${label} (${detail}).${wait}${
      isWrite ? ` ${MAY_HAVE_APPLIED_TEXT}` : ''
    }`;
  } else {
    message = `Privilege Cloud error ${status} on ${label} (${detail}).${wait}`;
  }
  // The target and conflict target can carry caller input (an account name), so the composed
  // message is redacted too.
  return new IdiraApiError(
    redactSecrets(message, options.redact),
    status,
    code,
    quoted ? vendorMessage : undefined
  );
};

/**
 * Sends one request to the Privilege Cloud API. Nothing is retried: an error, a 429 included, fails
 * the action with the vendor's answer and its Retry-After hint. Each request times out after
 * requestTimeout(ctx). The access token comes from the auth type, which caches it and drops it after
 * a 401, so the next call requests a fresh one.
 */
export const idiraRequest = async <T>(
  ctx: ActionContext,
  options: IdiraRequestOptions
): Promise<{ status: number; data: T }> => {
  const url = `${getApiUrl(ctx)}${API_BASE_PATH}${options.path}`;
  try {
    const response = await ctx.client.request<T>({
      method: options.method,
      url,
      params: options.params,
      data: options.data,
      timeout: requestTimeout(ctx),
      // Never follow a redirect: the API does not send one, and following it would send the
      // request to another host.
      maxRedirects: 0,
    });
    return { status: response.status, data: response.data };
  } catch (error) {
    throw formatIdiraError(error, options);
  }
};

/**
 * A name or ID for one URL path segment, percent-encoded. Refuses an empty value, a dot segment
 * ("." or ".."), a slash or backslash, and a percent-encoded dot, slash or backslash: the URL
 * parser resolves dot segments, so ".." under /Members would send the request to the safe itself.
 */
export const pathSegment = (value: string): string => {
  if (value === '' || value === '.' || value === '..' || /[\\/]|%(2e|2f|5c)/i.test(value)) {
    throw new IdiraApiError(
      `"${value.slice(
        0,
        100
      )}" cannot be used as a name or ID in a request URL: it is empty, "." or "..", or contains a slash, a backslash or an encoded dot or slash.`
    );
  }
  return encodeURIComponent(value);
};

/** Whether a response body is the API's list shape: an object with a `field` array (default value). */
export const isListBody = (data: unknown, field = 'value'): boolean =>
  typeof data === 'object' &&
  data !== null &&
  Array.isArray((data as Record<string, unknown>)[field]);

/** Whether a response body is empty: no body, null, or only whitespace. */
export const isEmptyBody = (data: unknown): boolean =>
  data === undefined || data === null || (typeof data === 'string' && data.trim() === '');

/**
 * What a response body that is not the expected JSON list contains, quoting the upstream text: the
 * vendor's error, an HTML page title, or the start of a text body.
 */
export const describeUnexpectedBody = (data: unknown, field = 'value', noun = 'list'): string => {
  if (isEmptyBody(data)) {
    return 'an empty body';
  }
  if (typeof data === 'string') {
    const text = data.trim();
    if (text.startsWith('<')) {
      const title = /<title[^>]*>([^<]*)<\/title>/i.exec(text)?.[1]?.trim();
      return title ? `an HTML page titled "${title.slice(0, 100)}"` : 'an HTML page';
    }
    return `the text "${text.slice(0, 100)}"`;
  }
  const body = typeof data === 'object' ? (data as IdiraErrorBody) : undefined;
  if (typeof body?.ErrorMessage === 'string') {
    return `the error ${typeof body.ErrorCode === 'string' ? `${body.ErrorCode}: ` : ''}${
      body.ErrorMessage
    }`;
  }
  return `a JSON body without the ${field}${noun ? ` ${noun}` : ''}`;
};

/**
 * The error for an answer whose body is not the list an action reads (an HTML sign-in page, an
 * empty body, an object without the list field), so it is never reported as an empty result.
 */
export const unexpectedListBodyError = (
  options: Pick<IdiraRequestOptions, 'method' | 'path' | 'target'>,
  status: number,
  data: unknown,
  field = 'value'
): IdiraApiError =>
  new IdiraApiError(
    `Privilege Cloud answered ${options.method} ${API_BASE_PATH}${
      options.path
    } with HTTP ${status} and ${describeUnexpectedBody(
      data,
      field
    )} instead of the ${field} list (${
      options.target
    }). Check the Privilege Cloud URL: enter the tenant's Privilege Cloud address, not the portal or identity tenant address.`
  );

/** Whether a response body is a record: a JSON object with a non-empty `field` (default id). */
export const isRecordBody = (data: unknown, field = 'id'): data is Record<string, unknown> => {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return false;
  }
  const value = (data as Record<string, unknown>)[field];
  return (typeof value === 'string' && value !== '') || typeof value === 'number';
};

/**
 * The error for an answer whose body is not the record an action returns (an HTML page, a text, an
 * empty body, an object without the record's ID), so it is never reported as a success. When the
 * call sent a secret, the body is not quoted at all, because the answer may echo the secret.
 */
export const unexpectedRecordBodyError = (
  options: Pick<IdiraRequestOptions, 'method' | 'path' | 'target' | 'redact'>,
  status: number,
  data: unknown,
  record: string,
  field = 'id'
): IdiraApiError =>
  new IdiraApiError(
    `Privilege Cloud answered ${options.method} ${API_BASE_PATH}${options.path} with HTTP ${status} and ${
      sendsSecret(options)
        ? 'an unexpected body (not quoted, because the request carried a secret)'
        : describeUnexpectedBody(data, field, '')
    } instead of ${record} (${
      options.target
    }). Check the Privilege Cloud URL: enter the tenant's Privilege Cloud address, not the portal or identity tenant address.`
  );

/** Sends one request whose answer must be a record with an `id`, such as an account or a vault user. */
export const idiraRecord = async (
  ctx: ActionContext,
  options: IdiraRequestOptions,
  record: string
): Promise<Record<string, unknown>> => {
  const { status, data } = await idiraRequest<unknown>(ctx, options);
  if (!isRecordBody(data)) {
    throw unexpectedRecordBodyError(options, status, data, record);
  }
  return data;
};

/**
 * Sends one write request whose answer is an empty body or JSON (the record or value the API
 * documents). A text or HTML body on a 2xx answer, such as a sign-in or proxy page, is an error,
 * never a success. The body is not quoted when the call sent a secret.
 */
export const idiraWrite = async (
  ctx: ActionContext,
  options: IdiraRequestOptions
): Promise<{ status: number; data: unknown }> => {
  const answer = await idiraRequest<unknown>(ctx, options);
  if (typeof answer.data === 'string' && !isEmptyBody(answer.data)) {
    throw unexpectedRecordBodyError(options, answer.status, answer.data, 'an empty or JSON answer');
  }
  return answer;
};

export interface PageResult<T> {
  /** The items on this page, as the API returned them. */
  value: T[];
  /** `count` as the API returned it: the number of matching items. */
  count?: number;
  /**
   * Computed by the connector from the API's nextLink: the offset to pass for the next page. Absent
   * on the last page. The nextLink itself is not returned: it repeats this offset as a vendor URL.
   */
  nextOffset?: number;
}

/**
 * The offset of the next page. The API returns a relative nextLink such as
 * "api/accounts?offset=50&limit=50"; only its offset is read, so the connector never requests a
 * URL taken from a response. A nextLink without an offset continues after this page.
 */
export const nextOffsetFrom = (
  nextLink: unknown,
  offset: number,
  pageLength: number
): number | undefined => {
  if (typeof nextLink !== 'string' || nextLink.trim() === '') {
    return undefined;
  }
  const query = nextLink.includes('?') ? nextLink.slice(nextLink.indexOf('?') + 1) : '';
  const raw = new URLSearchParams(query).get('offset') ?? new URLSearchParams(query).get('Offset');
  const parsed = raw === null ? NaN : Number(raw);
  if (Number.isInteger(parsed) && parsed > offset) {
    return parsed;
  }
  return pageLength > 0 ? offset + pageLength : undefined;
};

/** Reads one page of an offset/limit collection (accounts, safe members). */
export const idiraPage = async <T>(
  ctx: ActionContext,
  options: IdiraRequestOptions & { offset: number }
): Promise<PageResult<T>> => {
  const { status, data } = await idiraRequest<{ value?: T[]; count?: number; nextLink?: string }>(
    ctx,
    options
  );
  if (!isListBody(data)) {
    throw unexpectedListBodyError(options, status, data);
  }
  const value = data.value ?? [];
  const nextOffset = nextOffsetFrom(data.nextLink, options.offset, value.length);
  return {
    value,
    ...(typeof data.count === 'number' ? { count: data.count } : {}),
    ...(nextOffset !== undefined ? { nextOffset } : {}),
  };
};

/**
 * The offset of the next page of a collection that reports only a Total, no nextLink (such as
 * LiveSessions): the next page starts after this one while fewer than Total items have been read.
 * Without a Total, a full page means another may follow. An empty page always ends the paging.
 */
export const nextOffsetFromTotal = (
  total: unknown,
  offset: number,
  pageLength: number,
  limit: number
): number | undefined => {
  if (pageLength === 0) {
    return undefined;
  }
  const next = offset + pageLength;
  if (typeof total === 'number' && Number.isFinite(total)) {
    return next < total ? next : undefined;
  }
  return pageLength >= limit ? next : undefined;
};

/**
 * Reads one page of an offset/limit collection whose items are in `field` and whose size is in
 * Total, with no nextLink (LiveSessions, Users). Returns the same shape as idiraPage.
 */
export const idiraTotalPage = async <T>(
  ctx: ActionContext,
  options: IdiraRequestOptions & {
    offset: number;
    limit: number;
    field: string;
  }
): Promise<PageResult<T>> => {
  const { field, offset, limit, ...request } = options;
  const { status, data } = await idiraRequest<Record<string, unknown>>(ctx, request);
  if (!isListBody(data, field)) {
    throw unexpectedListBodyError(request, status, data, field);
  }
  const items = data[field] as T[];
  const total = data.Total ?? data.total;
  const value = items;
  const nextOffset = nextOffsetFromTotal(total, offset, value.length, limit);
  return {
    value,
    ...(typeof total === 'number' ? { count: total } : {}),
    ...(nextOffset !== undefined ? { nextOffset } : {}),
  };
};

/** "safeName eq X AND platformId eq Y AND <raw filter>", or undefined when there is no condition. */
export const buildAccountsFilter = (conditions: {
  safeName?: string;
  platformId?: string;
  filter?: string;
}): string | undefined => {
  const parts = [
    conditions.safeName ? `safeName eq ${conditions.safeName}` : undefined,
    conditions.platformId ? `platformId eq ${conditions.platformId}` : undefined,
    conditions.filter?.trim() ? conditions.filter.trim() : undefined,
  ].filter((part): part is string => part !== undefined);
  return parts.length > 0 ? parts.join(' AND ') : undefined;
};

/** "userType eq X AND componentUser eq true AND userName eq Y", as the vendor SDK builds it, or undefined. */
export const buildUsersFilter = (conditions: {
  userType?: string;
  componentUser?: boolean;
  userName?: string;
}): string | undefined => {
  const parts = [
    conditions.userType ? `userType eq ${conditions.userType}` : undefined,
    conditions.componentUser === undefined
      ? undefined
      : `componentUser eq ${String(conditions.componentUser)}`,
    conditions.userName ? `userName eq ${conditions.userName}` : undefined,
  ].filter((part): part is string => part !== undefined);
  return parts.length > 0 ? parts.join(' AND ') : undefined;
};

/** The URL path of a safe's members. */
export const membersPath = (safeName: string) => `/Safes/${pathSegment(safeName)}/Members`;

/**
 * One member of a safe. The vendor needs a trailing slash when the URL contains a dot (for
 * example jsmith@corp.example.com); without it the API answers 404.
 */
export const memberPath = (safeName: string, memberName: string) => {
  const path = `${membersPath(safeName)}/${pathSegment(memberName)}`;
  return memberName.includes('.') ? `${path}/` : path;
};
