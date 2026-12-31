/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosResponse } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { isRecord } from '../../lib/is_record';
import { API_PREFIX } from './constants';

type Segment = string | number;
type Params = Record<string, string | number>;

/** The configured CAPE web server address without a trailing slash. */
export const getBaseUrl = (ctx: ActionContext): string =>
  String(ctx.config?.url ?? '').replace(/\/+$/, '');

/** The absolute URL of a CAPE route; every segment is encoded and the route ends with a slash. */
export const apiUrl = (ctx: ActionContext, ...segments: Segment[]): string =>
  `${getBaseUrl(ctx)}${API_PREFIX}/${segments
    .map((segment) => encodeURIComponent(segment))
    .join('/')}/`;

const header = (response: AxiosResponse, name: string): string =>
  String(response.headers?.[name] ?? '').toLowerCase();

const unexpectedPage = (action: string, status: number) =>
  new Error(
    `${action}: CAPE answered an HTML page instead of the API answer (HTTP ${status}); check the URL and the user's permissions`
  );

/**
 * CAPE answers most failures with HTTP 200 and {error: true, error_value}; deleteTask puts its
 * text in `failed`. Only error === true is a failure: a successful answer carries error: [] or false.
 */
export const throwIfCapeError = (action: string, body: unknown): void => {
  if (isRecord(body) && body.error === true) {
    const text = [body.error_value, body.failed].find((value) => typeof value === 'string');
    throw new Error(`${action}: ${text ?? 'CAPE reported an error without a message'}`);
  }
};

/** The JSON answer of a CAPE route, after the HTML and error-envelope checks. */
export const readJson = (action: string, response: AxiosResponse): Record<string, unknown> => {
  if (header(response, 'content-type').includes('text/html') || !isRecord(response.data)) {
    throw unexpectedPage(action, response.status);
  }
  throwIfCapeError(action, response.data);
  return response.data;
};

export const getJson = async (
  ctx: ActionContext,
  action: string,
  segments: Segment[],
  params?: Params
): Promise<Record<string, unknown>> =>
  readJson(action, await ctx.client.get(apiUrl(ctx, ...segments), params ? { params } : {}));

const tooLarge = (action: string, limitBytes: number, hint?: string) =>
  new Error(
    `${action}: the file is larger than the limit of ${limitBytes} bytes${hint ? `. ${hint}` : ''}`
  );

export interface Download {
  status: number;
  body: Buffer;
  contentType: string;
  fileName?: string;
}

/**
 * GET a CAPE file download as bytes. The size limit is checked on Content-Length and on the
 * bytes received; an HTML page is refused. A JSON answer is returned for the caller to read.
 * `tooLargeHint` is added to the error of a file over the limit.
 */
export const download = async (
  ctx: ActionContext,
  action: string,
  segments: Segment[],
  limitBytes: number,
  params?: Params,
  tooLargeHint?: string
): Promise<Download> => {
  const response = await ctx.client.get(apiUrl(ctx, ...segments), {
    responseType: 'arraybuffer',
    ...(params ? { params } : {}),
  });
  const declared = Number(response.headers?.['content-length']);
  if (Number.isFinite(declared) && declared > limitBytes) {
    throw tooLarge(action, limitBytes, tooLargeHint);
  }
  const contentType = header(response, 'content-type');
  if (contentType.includes('text/html')) {
    throw unexpectedPage(action, response.status);
  }
  const body = Buffer.from(response.data ?? []);
  if (body.byteLength > limitBytes) {
    throw tooLarge(action, limitBytes, tooLargeHint);
  }
  const fileName = /filename="?([^";]+)"?/i.exec(
    String(response.headers?.['content-disposition'] ?? '')
  )?.[1];
  return { status: response.status, body, contentType, fileName };
};

/** Parse a JSON download body; a body that is not JSON is refused like an HTML page. */
export const parseJsonBody = (action: string, file: Download): unknown => {
  try {
    return JSON.parse(file.body.toString('utf8'));
  } catch {
    throw unexpectedPage(action, file.status);
  }
};
