/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import { Builder, Parser } from 'xml2js';
import type { ActionContext } from '../../connector_spec';
import { RPC_PATH } from './constants';

/** The device origin from the connector config; the schema already refuses a path or a user name. */
export const getOrigin = (ctx: ActionContext): string => new URL(String(ctx.config?.url)).origin;

const builder = new Builder({ headless: true, renderOpts: { pretty: false } });

/** One device request document; xml2js escapes every attribute and text value. */
export const buildRpc = (name: string, content: object | string = ''): string =>
  builder.buildObject({ [name]: content });

/** A load of `set`/`delete`/`activate`/`deactivate` statements into the candidate configuration. */
export const loadConfigurationBody = (statements: string[]): string =>
  buildRpc('load-configuration', {
    $: { action: 'set', format: 'text' },
    'configuration-set': statements.join('\n'),
  });

export type XmlElement = Record<string, unknown>;

/** A child that holds one element or several, always as a list. */
export const list = (value: unknown): unknown[] =>
  value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];

/** An element's text. xml2js keeps the text under `_` when the element also has attributes. */
export const text = (value: unknown): string | undefined => {
  const raw = (value as XmlElement | null)?._ ?? value;
  return typeof raw === 'string' && raw !== '' ? raw : undefined;
};

export const texts = (value: unknown): string[] =>
  list(value)
    .map(text)
    .filter((item): item is string => item !== undefined);

/** True when the device marked a configuration element `inactive="inactive"`. */
export const isInactive = (element: unknown): boolean =>
  (element as { $?: XmlElement } | null)?.$?.inactive !== undefined;

/** Cuts a list to the caller's limit and says whether it did. */
export const capItems = <T>(items: T[], limit: number): { items: T[]; truncated: boolean } => ({
  items: items.slice(0, limit),
  truncated: items.length > limit,
});

const parser = new Parser({ explicitArray: false, trim: true });

/** The device wraps a reply in a one-part multipart envelope: the payload follows the part headers. */
const payloadOf = (body: string): string => {
  const boundary = body.split('\n', 1)[0].trim();
  if (!boundary.startsWith('--')) return body;
  const part = body.split(boundary)[1] ?? '';
  const blankLine = part.search(/\r?\n\r?\n/);
  return (blankLine < 0 ? part : part.slice(blankLine)).trim();
};

const describe = (element: unknown): string => {
  const record = element as XmlElement;
  const message = text(element) ?? text(record?.message) ?? 'no message';
  const where = [text(record?.['edit-path']), text(record?.statement) ?? text(record?.token)]
    .filter(Boolean)
    .join(' ');
  return where === '' ? message : `${message} (${where})`;
};

/** Puts the device's own answer in front of the HTTP error message and keeps the axios error. */
const withDeviceMessage = (error: unknown): unknown => {
  const data = isAxiosError(error) ? error.response?.data : undefined;
  if (error instanceof Error && typeof data === 'string' && data.trim() !== '') {
    error.message = `${payloadOf(data).slice(0, 300)}: ${error.message}`;
  }
  return error;
};

export interface RpcReply {
  /** The root element of the reply, such as `commit-results`. */
  root: XmlElement;
  /** The device's non-fatal remarks, such as `statement not found` for a delete. */
  warnings: string[];
}

/**
 * Sends one request to the device's RPC path and reads the XML reply. The device answers a refused
 * request with HTTP 200 and `<xnm:error>` elements directly under the reply root (or as the root),
 * so those are thrown with the device's own words; `<xnm:warning>` is returned, never thrown.
 */
export const rpcRequest = async (
  ctx: ActionContext,
  action: string,
  body: string
): Promise<RpcReply> => {
  let data: unknown;
  try {
    ({ data } = await ctx.client.request({
      method: 'POST',
      url: `${getOrigin(ctx)}${RPC_PATH}`,
      headers: { 'Content-Type': 'application/xml', Accept: 'application/xml' },
      data: body,
    }));
  } catch (error) {
    throw withDeviceMessage(error);
  }
  const parsed = (await parser.parseStringPromise(payloadOf(String(data ?? '')))) as XmlElement;
  const [name, value] = Object.entries(parsed ?? {})[0] ?? [];
  // Every device reply carries a root element, so an empty answer is never a confirmation.
  if (name === undefined) {
    throw new Error(`Juniper SRX ${action}: the device answered without a reply document.`);
  }
  const root = (value !== null && typeof value === 'object' ? value : {}) as XmlElement;
  const errors = name === 'xnm:error' ? [value] : list(root['xnm:error']);
  if (errors.length > 0) {
    throw new Error(
      `Juniper SRX ${action} was refused by the device: ${errors.map(describe).join('; ')}`
    );
  }
  return { root, warnings: list(root['xnm:warning']).map(describe) };
};

/** A name from the connector settings, or undefined when it is left empty. */
export const setting = (ctx: ActionContext, field: string): string | undefined => {
  const value = ctx.config?.[field];
  return typeof value === 'string' && value !== '' ? value : undefined;
};

/** A setting an action cannot run without, with the connector field to fill in named in the error. */
export const requireSetting = (
  ctx: ActionContext,
  action: string,
  field: string,
  label: string,
  { callOverride = false }: { callOverride?: boolean } = {}
): string => {
  const value = setting(ctx, field);
  if (value === undefined) {
    const where = callOverride
      ? `in the connector settings (${field}) or in the call`
      : `in the connector settings (${field})`;
    throw new Error(`Juniper SRX ${action}: no ${label} is set. Set it ${where}.`);
  }
  return value;
};
