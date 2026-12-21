/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Parser } from 'xml2js';
import type { ActionContext } from '../../connector_spec';
import { RPC_PATH } from './constants';

/**
 * The address of the device REST service, with no path. Every request is built from this origin and
 * the one REST path, never by joining text the caller gave.
 */
export const getBaseUrl = (ctx: ActionContext): string => {
  const url = new URL(String(ctx.config?.url));
  if (url.protocol !== 'https:') {
    throw new Error(
      "Juniper SRX device address must use https. The device's plain HTTP port carries the password in clear text and is not supported."
    );
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error(
      'Juniper SRX device address must not carry a user name or a password. Enter the device account in the connector authentication fields.'
    );
  }
  if (url.search !== '' || url.hash !== '') {
    throw new Error(
      'Juniper SRX device address must not carry a query string or a fragment. Enter only the protocol, the host and the port.'
    );
  }
  // Only the origin is used, so a path would be dropped silently and the request would go somewhere
  // other than what the address says. Refuse it instead of ignoring it.
  if (url.pathname !== '/') {
    throw new Error(
      `Juniper SRX device address must not carry a path. The connector posts to ${RPC_PATH} on the device itself, so "${url.pathname}" would be ignored. Enter only the protocol, the host and the port.`
    );
  }
  return url.origin;
};

const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

/** Escapes one value before it is placed in a request document. */
export const escapeXml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => XML_ESCAPES[character] ?? character);

export interface XmlNode {
  /** Element name. Always a connector constant or an allow-listed value, never free caller text. */
  name: string;
  attributes?: Record<string, string | undefined>;
  text?: string;
  children?: XmlNode[];
}

/** Builds one request document. Attribute values and text are escaped; names are not caller text. */
export const buildXml = (node: XmlNode): string => {
  const attributes = Object.entries(node.attributes ?? {})
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([key, value]) => ` ${key}="${escapeXml(value)}"`)
    .join('');
  const inner =
    node.text !== undefined
      ? escapeXml(node.text)
      : (node.children ?? []).map((child) => buildXml(child)).join('');
  return inner === ''
    ? `<${node.name}${attributes}/>`
    : `<${node.name}${attributes}>${inner}</${node.name}>`;
};

/**
 * The change document. The action attribute is spelled out: the device's own default is a merge,
 * and a silent merge where a set was meant would change something the caller did not ask for.
 */
export const loadConfigurationBody = (statements: string[]): string =>
  buildXml({
    name: 'load-configuration',
    attributes: { action: 'set', format: 'text' },
    children: [{ name: 'configuration-set', text: statements.join('\n') }],
  });

const xmlParser = new Parser({ explicitArray: false, explicitRoot: true, trim: true });

export type RpcFormat = 'json' | 'xml' | 'text';

export interface RpcAnswer {
  /** Which of the three forms the payload arrived in. */
  format: RpcFormat;
  /** The parsed payload for json and xml; the plain text itself otherwise. */
  body: unknown;
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

const ANSWER_EXCERPT_LENGTH = 300;

/** The start of a device answer for an error message, so a long body never fills the message. */
const truncate = (text: string): string =>
  text.length > ANSWER_EXCERPT_LENGTH ? `${text.slice(0, ANSWER_EXCERPT_LENGTH)}...` : text;

const jsonParseMessage = (text: string): string => {
  try {
    JSON.parse(text);
    return 'no parse error';
  } catch (error) {
    return (error as Error).message;
  }
};

/** A part of a multipart answer carries its own headers, a blank line, and then the payload. */
const stripPartHeaders = (part: string): string => {
  if (!/^[A-Za-z][A-Za-z-]*:\s/.test(part)) return part;
  const blankLine = part.search(/\r?\n\r?\n/);
  return blankLine < 0 ? part : part.slice(blankLine).trim();
};

/**
 * The payload out of the multipart envelope the device wraps every reply in once the request has
 * reached its request layer. No vendor page documents that envelope, and a transport failure
 * answers without one - an authentication failure is bare text and a malformed request is an empty
 * body - so a body with no boundary line is read whole rather than split.
 */
export const multipartPayload = (text: string): string => {
  const [firstLine = ''] = text.split('\n', 1);
  const boundary = firstLine.trim();
  if (!boundary.startsWith('--') || boundary.length < 3) return text;
  const payloads = text
    .split(boundary)
    .map((part) => stripPartHeaders(part.trim()))
    .filter((part) => part !== '' && part !== '--');
  // The declared Content-Type of a part is not trusted: a load-configuration reply announces
  // text/plain and carries XML.
  return payloads.find((part) => part.startsWith('<') || part.startsWith('{')) ?? payloads[0] ?? '';
};

/**
 * Reads an answer in whichever form arrived: a multipart envelope holding XML or JSON, bare text,
 * or an empty body. The form is decided by looking at the payload, never by its declared type.
 */
export const readAnswer = async (data: unknown): Promise<RpcAnswer> => {
  if (data !== null && typeof data === 'object') return { format: 'json', body: data };
  const text = multipartPayload(data === null || data === undefined ? '' : String(data)).trim();
  if (text.startsWith('{') || text.startsWith('[')) {
    const parsed = parseJson(text);
    // A body that announces itself as JSON and does not parse is a cut or damaged answer. Read as
    // plain text it would turn a list read into an empty list and look like success.
    if (parsed === undefined) {
      throw new Error(
        `Juniper SRX: the device answered with JSON that could not be parsed (${jsonParseMessage(text)}). Start of the answer: ${truncate(text)}`
      );
    }
    return { format: 'json', body: parsed };
  }
  if (text.startsWith('<')) {
    return { format: 'xml', body: (await xmlParser.parseStringPromise(text)) as unknown };
  }
  return { format: 'text', body: text };
};

/**
 * One value out of an answer. The device serves two different JSON shapes: an operational read puts
 * every leaf under a `data` key inside an array, while a configuration read carries direct leaf
 * values beside a `name` key. Both, and the XML form that xml2js leaves under `_` when a value sits
 * beside attributes, are read here, in one place.
 */
export const junosText = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value.trim() === '' ? undefined : value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.length === 0 ? undefined : junosText(value[0]);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if ('data' in record) return junosText(record.data);
    if ('_' in record) return junosText(record._);
  }
  return undefined;
};

/** A member that holds one item or a list of them, always as a list, with valueless leaves dropped. */
export const toArray = (value: unknown): Array<Record<string, unknown>> => {
  if (Array.isArray(value)) {
    return value.filter(
      (item): item is Record<string, unknown> => item !== null && typeof item === 'object'
    );
  }
  if (value !== null && typeof value === 'object') return [value as Record<string, unknown>];
  return [];
};

/**
 * The element metadata of a configuration node: the JSON answer carries it under `@`, the XML
 * answer as attributes, which xml2js keeps under `$`.
 */
const metadataOf = (node: Record<string, unknown>): Record<string, unknown> => {
  const json = node['@'];
  if (json !== null && typeof json === 'object') return json as Record<string, unknown>;
  const xml = node.$;
  if (xml !== null && typeof xml === 'object') return xml as Record<string, unknown>;
  return {};
};

/**
 * True when the device marked this configuration element inactive. The marker is
 * `inactive="inactive"` in XML and `"@": { "inactive": true }` in JSON.
 */
export const isInactive = (node: Record<string, unknown>): boolean =>
  'inactive' in metadataOf(node);

/**
 * The connector's own cap on a list answer, shared by the three list actions. Juniper documents no
 * paging and no response size limit for these reads, so without a cap one call can return more than
 * an agent tool result can carry. The caller is told when the answer was cut.
 */
export const capItems = <T>(items: T[], limit: number): { items: T[]; truncated: boolean } => ({
  items: items.slice(0, limit),
  truncated: items.length > limit,
});

const MAX_WALK_DEPTH = 10;

/** Every node the device filed under a matching element name, at any depth. */
const collectNodes = (value: unknown, key: RegExp, depth = 0): unknown[] => {
  if (depth > MAX_WALK_DEPTH || value === null || typeof value !== 'object') return [];
  const found: unknown[] = [];
  for (const [name, child] of Object.entries(value as Record<string, unknown>)) {
    if (key.test(name)) found.push(...(Array.isArray(child) ? child : [child]));
    else found.push(...collectNodes(child, key, depth + 1));
  }
  return found;
};

/** True when the answer carries an element of this name, such as load-success or commit-success. */
export const hasElement = (value: unknown, name: string, depth = 0): boolean => {
  if (depth > MAX_WALK_DEPTH || value === null || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (name in record) return true;
  return Object.values(record).some((child) => hasElement(child, name, depth + 1));
};

/** The single child of an answer, whatever the device named its root element. */
export const answerRoot = (answer: RpcAnswer): Array<Record<string, unknown>> => {
  if (answer.body === null || typeof answer.body !== 'object') return [];
  const [root] = Object.values(answer.body as Record<string, unknown>);
  return toArray(root);
};

/** The device's own message text, when its answer carried one. */
export const answerMessage = (answer: RpcAnswer): string | undefined => {
  if (answer.format === 'text') {
    const text = String(answer.body);
    return text === '' ? undefined : text;
  }
  const [root] = answerRoot(answer);
  return root === undefined ? undefined : (junosText(root.message) ?? junosText(root.output));
};

export interface DeviceError {
  message: string;
  token?: string;
  source?: string;
  path?: string;
}

// The device files a refusal under an `xnm:error` element and a non-fatal remark under
// `xnm:warning`. A warning is never a failure: a successful commit on a device whose policies were
// ordered by somebody else carries one every time.
const ERROR_KEY = /(?:^|:)(?:rpc-error|error)$/;
const WARNING_KEY = /(?:^|:)warning$/;

const messageOf = (node: unknown): string | undefined => {
  if (typeof node === 'string') return node.trim() === '' ? undefined : node.trim();
  if (node === null || typeof node !== 'object') return undefined;
  const record = node as Record<string, unknown>;
  return junosText(record.message) ?? junosText(record['error-message']);
};

const toDeviceError = (node: unknown): DeviceError | undefined => {
  const message = messageOf(node);
  if (message === undefined) return undefined;
  const record = node !== null && typeof node === 'object' ? (node as Record<string, unknown>) : {};
  return {
    message,
    token: junosText(record.token) ?? junosText(record['bad-element']),
    source: junosText(record['source-daemon']),
    path: junosText(record['error-path']) ?? junosText(record['edit-path']),
  };
};

const isDefined = <T>(value: T | undefined): value is T => value !== undefined;

/**
 * Every refusal in an answer. One reply can carry several, and the device answers a refused request
 * with HTTP 200, so the body is the only thing that says whether the request worked.
 */
export const deviceErrors = (answer: RpcAnswer): DeviceError[] =>
  collectNodes(answer.body, ERROR_KEY).map(toDeviceError).filter(isDefined);

/** The remarks the device added to an answer that otherwise succeeded. */
export const deviceWarnings = (answer: RpcAnswer): string[] =>
  collectNodes(answer.body, WARNING_KEY).map(messageOf).filter(isDefined);

/** Fails the action when the device refused the request, with the device's own words. */
export const throwOnDeviceError = (action: string, answer: RpcAnswer): void => {
  const refusals = deviceErrors(answer);
  if (refusals.length === 0) return;
  const described = refusals.map((refusal) => {
    const details = [
      refusal.path === undefined ? undefined : `path ${refusal.path}`,
      refusal.token === undefined ? undefined : `element ${refusal.token}`,
      refusal.source === undefined ? undefined : `reported by ${refusal.source}`,
    ].filter(isDefined);
    return details.length === 0 ? refusal.message : `${refusal.message} (${details.join(', ')})`;
  });
  throw new Error(`Juniper SRX ${action} was refused by the device: ${described.join('; ')}`);
};

/** The device's answer as short text for an error message: its own words, or a trimmed body. */
export const describeAnswer = (answer: RpcAnswer): string =>
  answerMessage(answer) ??
  truncate(typeof answer.body === 'string' ? answer.body : (JSON.stringify(answer.body) ?? ''));

/**
 * Fails the action when the device did not confirm that it loaded the statements. An answer with
 * neither a refusal nor `load-success` has not been proven to have staged anything, so it is never
 * reported as staged.
 */
export const requireLoadSuccess = (
  action: string,
  answer: RpcAnswer,
  statements: string[]
): void => {
  if (hasElement(answer.body, 'load-success')) return;
  throw new Error(
    `Juniper SRX ${action}: the device did not confirm that it loaded the configuration (no load-success in its answer), so nothing is reported as staged. Sent: ${statements.join('; ')}. The device answered: ${describeAnswer(answer)}. Run commitConfig with check true to read the candidate difference before you run the action again.`
  );
};

/**
 * The HTTP response of a failed request, to copy onto an error the connector builds around it. The
 * executor reads the status and headers from `error.response`, so a wrapper that dropped it would
 * lose the status of the failure it describes.
 */
export const responseOf = (error: unknown): { response?: unknown } => {
  const response = (error as { response?: unknown } | null | undefined)?.response;
  return response === undefined ? {} : { response };
};

export interface RpcRequestOptions {
  /** The action the caller ran, used when the device refuses the request. */
  action: string;
  /** The request document the connector built. */
  body: string;
  /** Ask for JSON. Only read requests answer in JSON; results and refusals stay XML. */
  json?: boolean;
}

/**
 * Sends one device request and returns its answer. A refused HTTP call is thrown as it is, with its
 * status, and nothing is retried. The device answers a refused request with HTTP 200 and an error
 * element in the body, so every answer is checked for one before it is returned.
 */
export const rpcRequest = async (
  ctx: ActionContext,
  options: RpcRequestOptions
): Promise<RpcAnswer> => {
  const response = await ctx.client.request({
    method: 'POST',
    url: `${getBaseUrl(ctx)}${RPC_PATH}`,
    headers: {
      'Content-Type': 'application/xml',
      Accept: options.json === true ? 'application/json' : 'application/xml',
    },
    data: options.body,
  });
  const answer = await readAnswer(response.data);
  throwOnDeviceError(options.action, answer);
  return answer;
};

/**
 * A name from the connector settings. The settings schema checks the character set, so only the
 * difference between "set" and "left empty" is decided here.
 */
export const setting = (ctx: ActionContext, field: string): string | undefined => {
  const value = ctx.config?.[field];
  return typeof value === 'string' && value !== '' ? value : undefined;
};

/** A setting an action cannot run without, with the connector field to fill in named in the error. */
export const requireSetting = (
  ctx: ActionContext,
  action: string,
  field: string,
  label: string
): string => {
  const value = setting(ctx, field);
  if (value === undefined) {
    throw new Error(
      `Juniper SRX ${action}: no ${label} is set. Set it in the connector settings (${field}) and run the action again.`
    );
  }
  return value;
};
