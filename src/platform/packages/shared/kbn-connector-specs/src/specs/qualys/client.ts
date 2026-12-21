/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError, AxiosRequestConfig, AxiosResponse } from 'axios';
import { Parser } from 'xml2js';
import type { ActionContext } from '../../connector_spec';
import {
  CUSTOM_PLATFORM,
  DEFAULT_PLATFORM,
  DIGITS_PATTERN,
  PLATFORM_HOSTS,
  QUALYS_HOST_PATTERN,
  REQUESTED_WITH,
  type SharedPlatform,
} from './constants';

export type XmlNode = Record<string, unknown>;
type Params = Record<string, string | number | undefined>;

/**
 * The API server of the configured platform. A shared platform maps to its fixed host; a private
 * platform (CUSTOM) uses customPlatformUrl, which must be https on a Qualys domain with no path.
 */
export const getBaseUrl = (ctx: ActionContext): string => {
  const platform = String(ctx.config?.region ?? DEFAULT_PLATFORM);
  if (platform !== CUSTOM_PLATFORM) {
    const host = PLATFORM_HOSTS[platform as SharedPlatform];
    if (!host) throw new Error(`Qualys platform ${platform} is not known.`);
    return `https://${host}`;
  }
  const raw = ctx.config?.customPlatformUrl;
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error('Qualys platform CUSTOM needs the custom platform URL.');
  }
  const url = new URL(raw.trim());
  if (url.protocol !== 'https:' || !QUALYS_HOST_PATTERN.test(url.hostname)) {
    throw new Error('Qualys custom platform URL must be https on a Qualys domain.');
  }
  return url.origin;
};

const xmlParser = new Parser({
  explicitArray: false,
  explicitRoot: true,
  mergeAttrs: true,
  trim: true,
});

/**
 * The text before the root element: the XML declaration, comments and the DOCTYPE with its
 * internal subset, the only place an entity can be declared.
 */
const prologOf = (body: string): string => {
  let at = body.indexOf('<');
  while (at !== -1) {
    if (body.startsWith('<!--', at)) {
      const close = body.indexOf('-->', at + 4);
      if (close === -1) return body;
      at = body.indexOf('<', close + 3);
    } else if (body[at + 1] === '?' || body[at + 1] === '!') {
      at = body.indexOf('<', at + 2);
    } else {
      return body.slice(0, at);
    }
  }
  return body;
};

/**
 * Parses a Qualys XML answer. An answer whose prolog declares entities is refused; entity text
 * inside an element (for example a KnowledgeBase diagnosis) is data. The parser never expands
 * or fetches entities.
 */
export const parseXml = async (action: string, body: string): Promise<XmlNode> => {
  if (/<!ENTITY/i.test(prologOf(body))) {
    throw new Error(`${action} failed: the Qualys answer declares XML entities.`);
  }
  try {
    return ((await xmlParser.parseStringPromise(body)) ?? {}) as XmlNode;
  } catch {
    throw new Error(`${action} failed: Qualys did not answer with XML.`);
  }
};

/** Text of an element; an element with attributes keeps its text under `_`. */
export const text = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (value !== null && typeof value === 'object' && '_' in value) {
    return text((value as XmlNode)._);
  }
  return undefined;
};

export const num = (value: unknown): number | undefined => {
  const t = text(value);
  if (t === undefined || t === '') return undefined;
  const n = Number(t);
  return Number.isNaN(n) ? undefined : n;
};

/** xml2js collapses a one-element list into an object; callers always want the list. */
export const toArray = (value: unknown): XmlNode[] => {
  if (Array.isArray(value)) return value as XmlNode[];
  if (value !== null && typeof value === 'object') return [value as XmlNode];
  return [];
};

export const child = (node: unknown, key: string): XmlNode | undefined => {
  if (node === null || typeof node !== 'object') return undefined;
  const value = (node as XmlNode)[key];
  return value !== null && typeof value === 'object' ? (value as XmlNode) : undefined;
};

/**
 * Throws the Qualys application error carried by an answer: a SIMPLE_RETURN with a CODE (the FO
 * APIs) or an ERROR element with a number (the ticket APIs). Success answers carry neither.
 */
export const throwOnQualysError = (action: string, parsed: XmlNode): void => {
  const simple = child(child(parsed, 'SIMPLE_RETURN'), 'RESPONSE');
  const code = text(simple?.CODE);
  if (simple && code) {
    throw new Error(`${action} failed: Qualys error ${code}: ${text(simple.TEXT) ?? ''}`.trim());
  }
  const [root] = Object.values(parsed);
  const error = child(root, 'ERROR') ?? (root as XmlNode | undefined)?.ERROR;
  if (error !== undefined) {
    const number = (error as XmlNode)?.number;
    throw new Error(
      `${action} failed: Qualys error ${number ?? 'unknown'}: ${text(error) ?? ''}`.trim()
    );
  }
};

/** The single child of the answer's root element (for example RESPONSE of a list output). */
export const rootOf = (parsed: XmlNode, rootName: string, action: string): XmlNode => {
  if (!(rootName in parsed)) {
    const got = Object.keys(parsed)[0] ?? 'no XML';
    throw new Error(`${action} failed: expected ${rootName} from Qualys, got ${got}.`);
  }
  // An empty root element (<REMEDIATION_TICKETS/>) parses to an empty string.
  return child(parsed, rootName) ?? {};
};

/** The id_min of the next page, read from the WARNING URL of a truncated list. */
export const nextIdMin = (response: XmlNode | undefined): string | undefined => {
  const url = text(child(response, 'WARNING')?.URL);
  if (!url) return undefined;
  const value = /[?&]id_min=([^&]+)/.exec(url)?.[1];
  return value !== undefined && DIGITS_PATTERN.test(value) ? value : undefined;
};

export interface QualysRequest {
  action: string;
  method: 'GET' | 'POST';
  path: string;
  /** Query string parameters; `action` (the Qualys sub-command) goes here. */
  params: Params;
  /** Form body parameters, sent as application/x-www-form-urlencoded. */
  form?: Params;
  /**
   * Extra request settings for this call only (the download size cap of fetchReport and
   * getScanResults).
   */
  config?: Partial<AxiosRequestConfig>;
}

const defined = (params: Params): Record<string, string> =>
  Object.fromEntries(
    Object.entries(params)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)])
  );

/**
 * Sends one request and returns the raw response with its body as text. Nothing is retried. A
 * failed request is thrown as the platform error, except a 400 carrying a Qualys SIMPLE_RETURN,
 * whose CODE and TEXT name the reason (the response stays on the error).
 */
export const sendRequest = async (
  ctx: ActionContext,
  req: QualysRequest
): Promise<AxiosResponse<string>> => {
  try {
    return await ctx.client.request<string>({
      ...req.config,
      method: req.method,
      url: `${getBaseUrl(ctx)}${req.path}`,
      params: defined(req.params),
      headers: {
        'X-Requested-With': REQUESTED_WITH,
        ...(req.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      ...(req.form ? { data: new URLSearchParams(defined(req.form)).toString() } : {}),
      responseType: 'text',
    });
  } catch (error) {
    const response = (error as AxiosError<string>)?.response;
    if (response?.status === 400 && typeof response.data === 'string') {
      const parsed = await parseXml(req.action, response.data).catch(() => undefined);
      if (parsed) {
        try {
          throwOnQualysError(req.action, parsed);
        } catch (qualysError) {
          throw Object.assign(qualysError as Error, { response });
        }
      }
    }
    throw error;
  }
};

/** Sends one request and returns its XML answer, parsed, after checking for a Qualys error. */
export const qualysXml = async (ctx: ActionContext, req: QualysRequest): Promise<XmlNode> => {
  const response = await sendRequest(ctx, req);
  const parsed = await parseXml(req.action, String(response.data ?? ''));
  throwOnQualysError(req.action, parsed);
  return parsed;
};

/** Sends one request whose answer must be a SIMPLE_RETURN; returns its TEXT and ITEM values. */
export const qualysSimple = async (
  ctx: ActionContext,
  req: QualysRequest
): Promise<{ message: string | undefined; items: Record<string, string> }> => {
  const parsed = await qualysXml(ctx, req);
  const response = child(rootOf(parsed, 'SIMPLE_RETURN', req.action), 'RESPONSE');
  const items: Record<string, string> = {};
  for (const item of toArray(child(response, 'ITEM_LIST')?.ITEM)) {
    const key = text(item.KEY);
    const value = text(item.VALUE);
    if (key !== undefined && value !== undefined) items[key] = value;
  }
  return { message: text(response?.TEXT), items };
};

export const joinList = (values: readonly string[] | undefined): string | undefined =>
  values && values.length > 0 ? values.join(',') : undefined;

export const flag = (value: boolean | undefined): string | undefined => (value ? '1' : undefined);
