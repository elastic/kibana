/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import {
  MAX_REPORT_BYTES,
  type DownloadReportInput,
  type SubmitSampleInput,
  type SubmitUrlInput,
} from './types';

/** The Joe Sandbox Web API answer: the result is in data; listAnalyses adds pagination. */
export interface JoeSandboxEnvelope<T> {
  data: T;
  pagination?: { next?: string | null };
}

type FormFields = Record<string, string | undefined>;

const FORM_HEADERS = { 'Content-Type': 'application/x-www-form-urlencoded' };

/** The Web API reads the key from the form field apikey, so every request copies it there. */
const apiKey = (ctx: ActionContext): string => (ctx.secrets as { apikey: string }).apikey;

const endpoint = (ctx: ActionContext, path: string): string => {
  const { origin, pathname } = new URL(ctx.config?.apiUrl as string);
  return `${origin}${pathname.replace(/\/+$/, '')}/v2/${path}`;
};

const toForm = (ctx: ActionContext, fields: FormFields): URLSearchParams => {
  const form = new URLSearchParams({ apikey: apiKey(ctx) });
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) form.append(key, value);
  }
  return form;
};

interface ErrorBody {
  errors?: Array<{ code?: unknown; message?: unknown }>;
}

/** The Web API error body ({ errors: [{ code, message }] }), also when it arrives as bytes. */
const errorBody = (data: unknown): ErrorBody | undefined => {
  const isBytes =
    ArrayBuffer.isView(data) || Object.prototype.toString.call(data) === '[object ArrayBuffer]';
  if (typeof data !== 'string' && !isBytes) return data as ErrorBody | undefined;
  try {
    return JSON.parse(
      typeof data === 'string' ? data : new TextDecoder().decode(data as ArrayBuffer)
    );
  } catch {
    return undefined;
  }
};

/**
 * Sends one POST. A failed request is thrown as the platform error (status and headers kept),
 * with the Joe Sandbox error code and message added to its message; secret values are redacted.
 */
const send = async <T>(
  ctx: ActionContext,
  action: string,
  url: string,
  body: URLSearchParams | FormData,
  options:
    | { headers?: Record<string, string>; responseType?: 'arraybuffer'; maxContentLength?: number }
    | undefined,
  redact: Array<string | undefined> = []
) => {
  try {
    return await ctx.client.post<T>(url, body, options);
  } catch (error) {
    const data = (error as { response?: { data?: unknown } } | undefined)?.response?.data;
    const vendor = errorBody(data)?.errors?.[0];
    if (error instanceof Error && typeof vendor?.message === 'string') {
      let detail = `Joe Sandbox ${action} error${
        vendor.code === undefined ? '' : ` code ${String(vendor.code)}`
      }: ${vendor.message}`;
      for (const secret of [apiKey(ctx), ...redact]) {
        if (secret) detail = detail.split(secret).join('[REDACTED]');
      }
      error.message = `${error.message}. ${detail}`;
    }
    throw error;
  }
};

/** One urlencoded POST. */
export const postForm = async <T>(
  ctx: ActionContext,
  action: string,
  path: string,
  fields: FormFields
): Promise<JoeSandboxEnvelope<T>> => {
  const response = await send<JoeSandboxEnvelope<T>>(
    ctx,
    action,
    endpoint(ctx, path),
    toForm(ctx, fields),
    { headers: FORM_HEADERS }
  );
  return response.data;
};

const bit = (value: boolean | undefined): string | undefined =>
  value === undefined ? undefined : value ? '1' : '0';

const str = (value: number | string | undefined): string | undefined =>
  value === undefined ? undefined : String(value);

type SubmitOptions = Omit<SubmitSampleInput, 'file' | 'filename'> & Omit<SubmitUrlInput, 'url'>;

/** The password inputs of a submission, redacted from a vendor error message. */
const passwords = (input: Partial<SubmitOptions>): Array<string | undefined> => [
  input.documentPassword,
  input.archivePassword,
  input.encryptWithPassword,
];

/** Text fields and repeated array fields of a submission, in wire names. */
const submissionFields = (input: Partial<SubmitOptions>): Array<[string, string]> => {
  const single: FormFields = {
    'accept-tac': '1',
    'internet-access': bit(input.internetAccess),
    'internet-simulation': bit(input.internetSimulation),
    'analysis-time': str(input.analysisTime),
    'office-files-password': input.documentPassword,
    'archive-password': input.archivePassword,
    'delete-after-days': str(input.deleteAfterDays),
    comments: input.comments,
    'report-cache': bit(input.reportCache),
    'fast-mode': bit(input.fastMode),
    'secondary-results': bit(input.secondaryResults),
    'localized-internet-country': input.localizedInternetCountry,
    'language-and-locale': input.languageAndLocale,
    'command-line-argument': input.commandLineArgument,
    'encrypt-with-password': input.encryptWithPassword,
    priority: str(input.priority),
    browser: input.browser,
  };
  for (const [key, value] of Object.entries(input.otherParams ?? {})) {
    single[key] = typeof value === 'boolean' ? bit(value) : value;
  }
  const fields: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(single)) {
    if (value !== undefined) fields.push([key, value]);
  }
  for (const system of input.systems ?? []) fields.push(['systems[]', system]);
  for (const tag of input.tags ?? []) fields.push(['tags[]', tag]);
  return fields;
};

/** submitSample: one multipart POST with the decoded file in the part sample. */
export const submitSample = async (
  ctx: ActionContext,
  { file, filename, ...options }: SubmitSampleInput
): Promise<unknown> => {
  const form = new FormData();
  form.append('apikey', apiKey(ctx));
  for (const [key, value] of submissionFields(options)) form.append(key, value);
  form.append('sample', new Blob([Buffer.from(file, 'base64')]), filename ?? 'sample');
  const response = await send<JoeSandboxEnvelope<unknown>>(
    ctx,
    'submitSample',
    endpoint(ctx, 'submission/new'),
    form,
    undefined,
    passwords(options)
  );
  return response.data.data;
};

/** submitUrl: one urlencoded POST with the URL. */
export const submitUrl = async (
  ctx: ActionContext,
  { url, ...options }: SubmitUrlInput
): Promise<unknown> => {
  const form = toForm(ctx, { url });
  for (const [key, value] of submissionFields(options)) form.append(key, value);
  const response = await send<JoeSandboxEnvelope<unknown>>(
    ctx,
    'submitUrl',
    endpoint(ctx, 'submission/new'),
    form,
    { headers: FORM_HEADERS },
    passwords(options)
  );
  return response.data.data;
};

const TEXT_TYPE = /^(text\/.+|application\/(json|xml)|application\/.+\+(json|xml))$/;

/** downloadReport: the report bytes, as text for text media types and base64 otherwise. */
export const downloadReport = async (
  ctx: ActionContext,
  { webid, type, run }: DownloadReportInput
) => {
  // The HTTP client stops reading at the cap and fails with its own "maxContentLength size of N
  // exceeded" error. The cap never goes above Kibana's own response limit.
  const kibanaLimit = ctx.client.defaults?.maxContentLength;
  const maxContentLength =
    typeof kibanaLimit === 'number' && kibanaLimit > 0
      ? Math.min(kibanaLimit, MAX_REPORT_BYTES)
      : MAX_REPORT_BYTES;
  const response = await send<ArrayBuffer>(
    ctx,
    'downloadReport',
    endpoint(ctx, 'analysis/download'),
    toForm(ctx, { webid, type, run: str(run) }),
    { headers: FORM_HEADERS, responseType: 'arraybuffer', maxContentLength }
  );
  const buffer = Buffer.from(response.data);
  const contentType = String(response.headers['content-type'] ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const disposition = String(response.headers['content-disposition'] ?? '');
  const filename = /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? type;
  const isText = TEXT_TYPE.test(contentType);
  return {
    filename,
    contentType,
    sizeBytes: buffer.byteLength,
    encoding: isText ? 'utf-8' : 'base64',
    content: buffer.toString(isText ? 'utf8' : 'base64'),
  };
};
