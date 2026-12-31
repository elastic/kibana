/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionContext } from '@kbn/connector-specs';
import type {
  DeclarativePaginate,
  DeclarativeRequest,
  DeclarativeRequestVariant,
  DeclarativeResponseMapping,
} from './types';
import {
  DEFAULT_ORIGIN_CONFIG,
  fillHostValues,
  splitUrlField,
  type OriginConfig,
} from './request_origin';
import { selectRequestVariant } from './request_variants';
import { tokenizeTemplate } from './template_filters';
import {
  assertNoReportedError,
  decodeErrorBody,
  HAS_MORE_KEY,
  parseNextLinkHeader,
  getResponsePath,
  selectResponseData,
  toBinaryOutput,
} from './response_mapping';
import { renderTemplateValue, renderUrlTemplate, type TemplateContext } from './render_template';

export interface ExecuteDeclarativeRequestOptions {
  client: ActionContext['client'];
  /** One request, or variants of which the first whose `when` matches is sent. */
  request: DeclarativeRequest | DeclarativeRequestVariant[];
  input: Record<string, unknown>;
  config?: Record<string, unknown>;
  /** The config that may decide where requests go: only `config.baseUrl` when left out. */
  originConfig?: OriginConfig;
}

interface ClientResponse {
  status: number;
  headers: Record<string, unknown> & { get?: (name: string) => unknown };
  data: unknown;
}

interface RequestConfig {
  method: string;
  url: string;
  params?: unknown;
  headers?: Record<string, string>;
  data?: unknown;
  responseType?: 'text' | 'arraybuffer';
}

interface HttpError extends Error {
  response?: {
    status: number;
    headers: Record<string, unknown>;
    data: unknown;
  };
}

const toHeaderRecord = (value: unknown): Record<string, string> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Declarative request headers must be an object.');
  }
  return Object.fromEntries(
    Object.entries(value).map(([name, headerValue]) => {
      if (
        typeof headerValue !== 'string' &&
        typeof headerValue !== 'number' &&
        typeof headerValue !== 'boolean'
      ) {
        throw new Error(`Declarative request header "${name}" must resolve to a scalar value.`);
      }
      return [name, String(headerValue)];
    })
  );
};

const assertHttpUrl = (value: string): string => {
  let url: URL;
  try {
    url = new URL(value);
  } catch (error) {
    throw new Error(
      `Declarative request URL is not valid: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Declarative requests do not support the "${url.protocol}" protocol.`);
  }
  return url.toString();
};

const getUrlOrigin = (value: string): string => {
  try {
    return new URL(value).origin;
  } catch (error) {
    throw new Error(
      `Declarative request URL is not valid: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
};

const assertTemplateDoesNotControlOrigin = (value: string): string => {
  const marker = 'declarative-template-marker';
  const tokens = tokenizeTemplate(value);
  const urlWithMarkers = tokens
    .map((token) => (token.kind === 'ref' ? marker : token.text))
    .join('');
  if (!tokens.some((token) => token.kind === 'ref')) {
    return getUrlOrigin(urlWithMarkers);
  }

  let url: URL;
  try {
    url = new URL(urlWithMarkers);
  } catch {
    throw new Error('Declarative request URL templates cannot control the URL origin.');
  }
  if (
    url.protocol.includes(marker) ||
    url.username.includes(marker) ||
    url.password.includes(marker) ||
    url.hostname.includes(marker) ||
    url.port.includes(marker)
  ) {
    throw new Error('Declarative request URL templates cannot control the URL origin.');
  }
  return url.origin;
};

const assertUrlOrigin = (value: string, expectedOrigin: string): string => {
  const renderedOrigin = getUrlOrigin(value);
  if (renderedOrigin !== expectedOrigin) {
    throw new Error('Declarative request URL templates cannot control the URL origin.');
  }
  return assertHttpUrl(value);
};

const getConfigUrl = (field: string, context: TemplateContext): string => {
  const value = context.config[field];
  if (typeof value !== 'string') {
    throw new Error(`Declarative request config.${field} must resolve to a string.`);
  }
  return value;
};

const buildUrl = (
  request: DeclarativeRequest,
  context: TemplateContext,
  originConfig: OriginConfig
): string => {
  if (request.url !== undefined) {
    const urlField = splitUrlField(request.url, originConfig);
    if (urlField) {
      const { field, suffix } = urlField;
      const baseUrl = getConfigUrl(field, context);
      if (suffix !== '' && !/^[/?#]/.test(suffix)) {
        throw new Error(
          `Declarative request config.${field} must be followed by a URL path separator.`
        );
      }
      const baseOrigin = getUrlOrigin(baseUrl);
      return assertUrlOrigin(
        `${baseUrl.replace(/\/+$/, '')}${renderUrlTemplate(suffix, context)}`,
        baseOrigin
      );
    }
    const url = fillHostValues(request.url, originConfig, context.config);
    const expectedOrigin = assertTemplateDoesNotControlOrigin(url);
    const renderedUrl = renderUrlTemplate(url, context);
    if (renderedUrl.length === 0) {
      throw new Error('Declarative request url must render to a string.');
    }
    return assertUrlOrigin(renderedUrl, expectedOrigin);
  }

  if (request.baseUrl === undefined || request.path === undefined) {
    throw new Error('Declarative requests require a rendered URL or base URL and path.');
  }
  const urlField = splitUrlField(request.baseUrl.trim(), originConfig);
  const baseUrl =
    urlField?.suffix === ''
      ? getConfigUrl(urlField.field, context)
      : fillHostValues(request.baseUrl, originConfig, context.config);
  if (urlField?.suffix !== '' && baseUrl.includes('{{')) {
    throw new Error(
      'Declarative request baseUrl templates must be the exact config.baseUrl or another config URL, or use config enums in the hostname.'
    );
  }
  const path = renderUrlTemplate(request.path, context);
  return assertUrlOrigin(
    `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`,
    getUrlOrigin(baseUrl)
  );
};

const plainHeaders = (headers: ClientResponse['headers'] | undefined): Record<string, unknown> => {
  if (!headers || typeof headers !== 'object') {
    return {};
  }
  const toJson = (headers as { toJSON?: () => unknown }).toJSON;
  if (typeof toJson === 'function') {
    const json = toJson.call(headers);
    if (json && typeof json === 'object' && !Array.isArray(json)) {
      return json as Record<string, unknown>;
    }
  }
  return { ...headers };
};

const getHeader = (
  headers: ClientResponse['headers'] | undefined,
  name: string
): string | undefined => {
  if (!headers) {
    return undefined;
  }
  const getter = headers.get;
  const direct = typeof getter === 'function' ? getter.call(headers, name) : undefined;
  const value =
    direct ??
    Object.entries(plainHeaders(headers)).find(
      ([key]) => key.toLowerCase() === name.toLowerCase()
    )?.[1];
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === 'string') {
    return value[0];
  }
  return undefined;
};

const toHttpError = (response: ClientResponse): HttpError => {
  const error = new Error(`Request failed with status code ${response.status}`) as HttpError;
  error.response = {
    status: response.status,
    headers: plainHeaders(response.headers),
    data: response.data,
  };
  return error;
};

const toFormBody = (value: unknown): URLSearchParams => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Declarative form request bodies must be objects.');
  }
  const form = new URLSearchParams();
  for (const [key, fieldValue] of Object.entries(value)) {
    if (fieldValue === undefined || fieldValue === null) {
      continue;
    }
    form.set(key, Array.isArray(fieldValue) ? fieldValue.join(',') : String(fieldValue));
  }
  return form;
};

const toRequestBody = (body: unknown, bodyType: DeclarativeRequest['bodyType']): unknown => {
  if (bodyType === 'form') {
    return toFormBody(body);
  }
  if (bodyType === 'text') {
    return String(body);
  }
  return body;
};

const withContentType = (
  headers: Record<string, string>,
  bodyType: DeclarativeRequest['bodyType'],
  hasBody: boolean
): Record<string, string> => {
  if (!hasBody || Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
    return headers;
  }
  if (bodyType === 'form') {
    return { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' };
  }
  if (bodyType === 'text') {
    return { ...headers, 'Content-Type': 'text/plain' };
  }
  return { ...headers, 'Content-Type': 'application/json' };
};

const toResult = (data: unknown): Record<string, unknown> => {
  if (data !== null && typeof data === 'object' && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  return { data };
};

const withLinkHeader = (
  result: Record<string, unknown>,
  response: ClientResponse,
  mapping: DeclarativeResponseMapping['linkHeader']
): Record<string, unknown> => {
  if (!mapping) {
    return result;
  }
  const header = getHeader(response.headers, mapping.header ?? 'link');
  return { ...result, [mapping.outputKey]: header || undefined };
};

/** Sends one request. A failed text or binary request gets a readable body for its error. */
const sendRequest = async (
  client: ActionContext['client'],
  requestConfig: RequestConfig
): Promise<ClientResponse> => {
  try {
    const response = (await client.request(requestConfig)) as ClientResponse;
    if (response.status >= 400) {
      throw toHttpError(response);
    }
    return response;
  } catch (error) {
    const failed = (error as HttpError | undefined)?.response;
    if (requestConfig.responseType !== undefined && failed) {
      failed.data = decodeErrorBody(failed.data);
    }
    throw error;
  }
};

const readNextLink = (
  response: ClientResponse,
  paginate: DeclarativePaginate
): string | undefined => {
  if (paginate.linkHeader !== undefined) {
    return parseNextLinkHeader(getHeader(response.headers, paginate.linkHeader));
  }
  const { value } = getResponsePath(response.data, paginate.nextLink ?? '');
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new Error(`Response path "${paginate.nextLink}" is not a link to the next page.`);
  }
  return value;
};

/** A vendor response must not send the credentials of the connector to another origin. */
const resolveNextUrl = (link: string, currentUrl: string): string => {
  let next: URL;
  try {
    next = new URL(link, currentUrl);
  } catch {
    throw new Error('The link to the next page is not a valid URL.');
  }
  if (next.origin !== getUrlOrigin(currentUrl) || next.username !== '' || next.password !== '') {
    throw new Error('The link to the next page leaves the origin of the request.');
  }
  return next.toString();
};

/** Joins the items of the pages, up to `maxPages`. The next link carries the query itself. */
const readPages = async ({
  first,
  url,
  mapping,
  paginate,
  send,
}: {
  first: ClientResponse;
  url: string;
  mapping: DeclarativeResponseMapping;
  paginate: DeclarativePaginate;
  send: (url: string) => Promise<ClientResponse>;
}): Promise<Record<string, unknown>> => {
  const items: unknown[] = [];
  const seen = new Set<string>();
  let currentUrl = url;
  let page = first;
  for (let count = 1; ; count++) {
    const pageItems = selectResponseData(page.data, mapping);
    if (!Array.isArray(pageItems)) {
      throw new Error('A paged response must be a list, or have one at "dataPath".');
    }
    for (const item of pageItems) {
      items.push(item);
    }
    const link = readNextLink(page, paginate);
    if (link === undefined || count >= paginate.maxPages) {
      return { [mapping.outputKey ?? 'data']: items, [HAS_MORE_KEY]: link !== undefined };
    }
    currentUrl = resolveNextUrl(link, currentUrl);
    if (seen.has(currentUrl)) {
      throw new Error('The link to the next page repeats an earlier page.');
    }
    seen.add(currentUrl);
    page = await send(currentUrl);
  }
};

/**
 * Runs one declarative HTTP request and applies its response mappings. With `paginate` the same
 * request is repeated for the next pages.
 */
export const executeDeclarativeRequest = async ({
  client,
  request: requestOrVariants,
  input,
  config,
  originConfig = DEFAULT_ORIGIN_CONFIG,
}: ExecuteDeclarativeRequestOptions): Promise<Record<string, unknown>> => {
  const request = selectRequestVariant(requestOrVariants, { input, config });
  const context: TemplateContext = { input, config: config ?? {} };
  const url = buildUrl(request, context, originConfig);
  // A conditional value can drop the headers as a whole.
  const renderedHeaders = toHeaderRecord(renderTemplateValue(request.headers, context) ?? {});
  const renderedQuery = renderTemplateValue(request.query ?? {}, context);
  const renderedBody =
    request.body === undefined ? undefined : renderTemplateValue(request.body, context);
  const data =
    renderedBody === undefined ? undefined : toRequestBody(renderedBody, request.bodyType);
  const headers = withContentType(renderedHeaders, request.bodyType, data !== undefined);
  const mapping = request.response;

  const send = async (requestUrl: string, params?: unknown): Promise<ClientResponse> => {
    const requestConfig: RequestConfig = {
      method: request.method,
      url: requestUrl,
      ...(params !== undefined ? { params } : {}),
      headers,
      ...(data !== undefined ? { data } : {}),
      ...(mapping?.type === 'text' ? { responseType: 'text' } : {}),
      ...(mapping?.type === 'binary' ? { responseType: 'arraybuffer' } : {}),
    };
    const response = await sendRequest(client, requestConfig);
    assertNoReportedError(response.data, mapping?.errorWhen);
    return response;
  };

  const response = await send(url, renderedQuery);
  if (mapping?.paginate) {
    return readPages({ first: response, url, mapping, paginate: mapping.paginate, send });
  }
  const output =
    mapping?.type === 'binary'
      ? toBinaryOutput(response.data, getHeader(response.headers, 'content-type'))
      : selectResponseData(response.data, mapping);
  return withLinkHeader(
    toResult(mapping?.outputKey ? { [mapping.outputKey]: output } : output),
    response,
    mapping?.linkHeader
  );
};
