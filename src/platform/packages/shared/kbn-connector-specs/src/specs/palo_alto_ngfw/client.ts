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
import { isRecord } from '../../lib/is_record';
import {
  API_PATH,
  DEFAULT_LIST_LIMIT,
  DEFAULT_VSYS,
  DEVICE_XPATH,
  NOT_FOUND_CODES,
  SHARED_XPATH,
  type RULEBASES,
} from './constants';

export interface PanosConfig {
  url: string;
  connectionMode: 'panorama' | 'firewall';
  deviceGroup?: string;
  template?: string;
  vsys?: string;
  targetSerial?: string;
}

/**
 * The connector config. The connector form saves an optional text field left empty as '', so the
 * places that fall back to a default treat '' as unset.
 */
export const getPanosConfig = (ctx: ActionContext): PanosConfig =>
  ctx.config as unknown as PanosConfig;

/** Returns `<origin>/api/` for the configured management URL. */
export const getApiUrl = (ctx: ActionContext): string =>
  `${new URL(getPanosConfig(ctx).url).origin}${API_PATH}`;

/** Escapes a value for XML text or a double-quoted XML attribute. */
export const xmlEscape = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/**
 * Quotes a value for an XPath predicate. XPath 1.0 has no escape character, so a value is put
 * in the quote it does not contain; a value with both quotes cannot be addressed and is refused.
 */
export const xpathLiteral = (value: string): string => {
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"')) return `"${value}"`;
  throw new Error(
    `The name ${value} contains both ' and ", so it cannot be used in an XPath; no request was sent.`
  );
};

/** `<tag><member>a</member><member>b</member></tag>` with every value escaped. */
export const membersXml = (tag: string, values: readonly string[]): string =>
  `<${tag}>${values.map((value) => `<member>${xmlEscape(value)}</member>`).join('')}</${tag}>`;

export const entryXpath = (base: string, name: string): string =>
  `${base}/entry[@name=${xpathLiteral(name)}]`;

/**
 * The configuration location of the connection's objects: the device group on Panorama, the
 * virtual system on a firewall, or /config/shared when `shared` is set.
 */
export const objectXpath = (ctx: ActionContext, action: string, shared?: boolean): string => {
  if (shared) return SHARED_XPATH;
  const config = getPanosConfig(ctx);
  if (config.connectionMode === 'firewall') {
    return entryXpath(`${DEVICE_XPATH}/vsys`, config.vsys || DEFAULT_VSYS);
  }
  if (!config.deviceGroup) {
    throw new Error(
      `${action}: the connector is in Panorama mode but has no device group. Set the device group in the connector settings; no request was sent.`
    );
  }
  return entryXpath(`${DEVICE_XPATH}/device-group`, config.deviceGroup);
};

/** Security rules: the vsys rulebase on a firewall, the pre or post rulebase on Panorama. */
export const rulesXpath = (
  ctx: ActionContext,
  action: string,
  rulebase?: (typeof RULEBASES)[number]
): string => {
  const prefix = objectXpath(ctx, action);
  return getPanosConfig(ctx).connectionMode === 'firewall'
    ? `${prefix}/rulebase/security/rules`
    : `${prefix}/${rulebase ?? 'pre'}-rulebase/security/rules`;
};

/** `target=<serial>` on Panorama when the connection names a managed firewall. */
export const targetParam = (ctx: ActionContext): { target?: string } => {
  const config = getPanosConfig(ctx);
  return config.connectionMode === 'panorama' && config.targetSerial
    ? { target: config.targetSerial }
    : {};
};

/** `vsys=<vsys>` on a firewall connection, for the requests that run in one virtual system. */
export const vsysParam = (ctx: ActionContext): { vsys?: string } => {
  const config = getPanosConfig(ctx);
  return config.connectionMode === 'firewall' ? { vsys: config.vsys || DEFAULT_VSYS } : {};
};

/**
 * Where an operational or User-ID request runs: the managed firewall named by the target serial on
 * Panorama, the virtual system of the connection on a firewall.
 */
export const scopeParams = (ctx: ActionContext): { target?: string; vsys?: string } => ({
  ...targetParam(ctx),
  ...vsysParam(ctx),
});

/** Refuses an operational command that only a firewall can answer when no firewall is named. */
export const requireFirewallTarget = (ctx: ActionContext, action: string): void => {
  const config = getPanosConfig(ctx);
  if (config.connectionMode === 'panorama' && !config.targetSerial) {
    throw new Error(
      `${action} runs on a firewall: set the managed firewall serial in the connector settings of this Panorama connection; no request was sent.`
    );
  }
};

/** XML elements that repeat: always returned as arrays. */
const LIST_KEYS = new Set(['entry', 'member', 'line']);
/**
 * Audit attributes PAN-OS adds to every candidate-configuration node changed and not yet
 * committed. They are renamed at parse time (an element may share the name `time`) and dropped.
 */
const AUDIT_ATTRIBUTES = new Set(['admin', 'dirtyId', 'time']);
/** Not a valid XML name, so no element or other attribute can carry it. */
const AUDIT_PREFIX = '#audit:';
const markAuditAttribute = (name: string): string =>
  AUDIT_ATTRIBUTES.has(name) ? `${AUDIT_PREFIX}${name}` : name;
/** List items that are plain text in PAN-OS answers. */
const TEXT_LIST_KEYS = new Set(['member', 'line']);

/** The text of a parsed node: its own text, or the text of its children joined by spaces. */
export const textOf = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).trim();
  }
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(' ');
  const node = value as Record<string, unknown>;
  if ('_' in node) return textOf(node._);
  return Object.entries(node)
    .filter(([key]) => !key.startsWith(AUDIT_PREFIX))
    .map(([, child]) => textOf(child))
    .filter(Boolean)
    .join(' ');
};

/**
 * The text of a message node with the attribute values next to it. A User-ID answer puts the result
 * of each entry in attributes beside the text (an entry names the user and says Failed to register).
 */
const messageOf = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'object') return String(value).trim();
  if (Array.isArray(value)) return value.map(messageOf).filter(Boolean).join(' ');
  const { _: text, ...rest } = value as Record<string, unknown>;
  const parts = Object.entries(rest)
    .filter(([key]) => !key.startsWith(AUDIT_PREFIX))
    .map(([, child]) => child);
  return [text, ...parts].map(messageOf).filter(Boolean).join(' ');
};

/**
 * Normalises an xml2js tree: `entry`, `member` and `line` are always arrays, and `member` and
 * `line` items are plain strings, so a one-item list has the same shape as a longer one. The
 * audit attributes of uncommitted nodes are dropped, so a changed node has the same shape as a
 * committed one (`<action admin="..">deny</action>` is `deny`, `<hourly admin=".."/>` is '').
 */
export const normalizeXml = (value: unknown, key?: string): unknown => {
  if (key !== undefined && LIST_KEYS.has(key)) {
    const items = Array.isArray(value) ? value : [value];
    return items.map((item) => (TEXT_LIST_KEYS.has(key) ? textOf(item) : normalizeXml(item)));
  }
  if (Array.isArray(value)) return value.map((item) => normalizeXml(item));
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    const kept = entries.filter(([childKey]) => !childKey.startsWith(AUDIT_PREFIX));
    if (kept.length < entries.length) {
      if (kept.length === 0) return '';
      if (kept.length === 1 && kept[0][0] === '_') return kept[0][1];
    }
    return Object.fromEntries(
      kept.map(([childKey, child]) => [childKey, normalizeXml(child, childKey)])
    );
  }
  return value;
};

/** A parsed node as an object; text-only and empty nodes become an empty object. */
export const asObject = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});

/** A normalised list (`entry`) as an array; absent means empty. */
export const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The `message` of each entry of a User-ID error answer, one per tag the device did not register. */
const uidEntryMessages = (msg: unknown): string[] => {
  const uidResponse = asObject(asObject(asObject(msg).line)['uid-response']);
  return Object.values(asObject(uidResponse.payload))
    .flatMap((operation) => asObject(operation).entry ?? [])
    .map((entry) => textOf(asObject(entry).message));
};

export interface PanosResponse {
  status: string;
  code?: string;
  message?: string;
  /** The messages of the entries of a User-ID answer (type=user-id); empty for other answers. */
  entryMessages: string[];
  /** The normalised <result> node, when the answer has one. */
  result?: unknown;
  /** True when the answer says the object named by the request does not exist. */
  notFound: boolean;
}

/** Parses a PAN-OS XML API answer: `<response status code><msg/><result/></response>`. */
export const parsePanosXml = async (
  action: string,
  httpStatus: number,
  body: unknown
): Promise<Omit<PanosResponse, 'notFound'>> => {
  const notPanos = new Error(
    `${action}: the answer (HTTP ${httpStatus}) is not a PAN-OS XML API response. Check that the URL points at the management interface of the firewall or Panorama, not at a portal or a proxy.`
  );
  if (typeof body !== 'string' || body.trim() === '') throw notPanos;
  let parsed: unknown;
  try {
    parsed = await new Parser({
      explicitArray: false,
      mergeAttrs: true,
      attrNameProcessors: [markAuditAttribute],
    }).parseStringPromise(body);
  } catch {
    throw notPanos;
  }
  const response = asObject(asObject(parsed).response);
  if (typeof response.status !== 'string') throw notPanos;
  const normalized = asObject(normalizeXml(response));
  const message = messageOf(response.msg) || messageOf(asObject(response.result).msg);
  return {
    status: response.status,
    ...(typeof response.code === 'string' ? { code: response.code } : {}),
    ...(message ? { message } : {}),
    entryMessages: uidEntryMessages(response.msg),
    ...(normalized.result !== undefined ? { result: normalized.result } : {}),
  };
};

export interface PanosRequest {
  /** Action name used in error messages. */
  action: string;
  /** `type`, `action` and `log-type`, sent in the query string. */
  query: Record<string, string>;
  /** Every other parameter (xpath, element, cmd, target, vsys, where, dst), sent as a form body. */
  form?: Record<string, string | undefined>;
  /** Return a not-found answer (code 7 or 13) as `notFound` instead of failing. */
  allowNotFound?: boolean;
  /** Error codes that are an answer, not a failure, for this action (moveRule: 14). */
  acceptCodes?: readonly string[];
  /** Return a User-ID error answer instead of failing when the message of every entry matches. */
  acceptEntryMessage?: RegExp;
}

/**
 * Sends exactly one XML API request and returns the parsed answer. The API key travels in the
 * X-PAN-KEY header set by the auth type. PAN-OS answers most errors with HTTP 200 and
 * `status="error"`, so the body is checked on every answer; a non-2xx answer is thrown as the
 * platform error with its status, with the PAN-OS code and message of its XML body (such as
 * `API Error: Invalid Credential` on a 403) added to the message. Nothing is retried.
 */
export const panosRequest = async (
  ctx: ActionContext,
  {
    action,
    query,
    form = {},
    allowNotFound = false,
    acceptCodes = [],
    acceptEntryMessage,
  }: PanosRequest
): Promise<PanosResponse> => {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(form)) {
    if (value !== undefined) body.append(key, value);
  }
  const response = await ctx.client
    .request<string>({
      method: 'POST',
      url: getApiUrl(ctx),
      params: query,
      data: body.toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      responseType: 'text',
    })
    .catch(async (error: AxiosError<string>) => {
      if (error.response) {
        const vendor = await parsePanosXml(
          action,
          error.response.status,
          error.response.data
        ).catch(() => undefined);
        if (vendor?.message) {
          error.message = `${action} failed: ${error.message}: PAN-OS ${
            vendor.code ? `code ${vendor.code}: ` : ''
          }${vendor.message}`;
        }
      }
      throw error;
    });
  const parsed = await parsePanosXml(action, response.status, response.data);
  const notFoundCode = parsed.code !== undefined && NOT_FOUND_CODES.includes(parsed.code);
  if (parsed.status === 'success') {
    return { ...parsed, notFound: parsed.code === '7' };
  }
  if (allowNotFound && notFoundCode) return { ...parsed, notFound: true };
  if (parsed.code !== undefined && acceptCodes.includes(parsed.code)) {
    return { ...parsed, notFound: false };
  }
  if (
    acceptEntryMessage &&
    parsed.entryMessages.length > 0 &&
    parsed.entryMessages.every((entryMessage) => acceptEntryMessage.test(entryMessage))
  ) {
    return { ...parsed, notFound: false };
  }
  throw new Error(
    `${action} failed: PAN-OS ${
      parsed.code ? `code ${parsed.code}` : 'error'
    }: ${parsed.message ?? 'the device gave no message'}`
  );
};

/** The answer of a configuration write: the device status, code and message. */
export const writeResult = (response: PanosResponse) => ({
  status: response.status,
  ...(response.code !== undefined ? { code: response.code } : {}),
  ...(response.message !== undefined ? { message: response.message } : {}),
});

/** Sends a configuration request (type=config) for one xpath. */
export const configRequest = (
  ctx: ActionContext,
  action: string,
  configAction: 'get' | 'set' | 'edit' | 'delete' | 'move',
  form: Record<string, string | undefined>,
  allowNotFound = false
): Promise<PanosResponse> =>
  panosRequest(ctx, {
    action,
    query: { type: 'config', action: configAction },
    form,
    allowNotFound,
  });

/**
 * Reads one configuration entry. A missing entry answers code 7 with an empty result (or, on
 * some releases, an error with code 7 or 13); both are returned as `undefined`.
 */
export const getEntry = async (
  ctx: ActionContext,
  action: string,
  xpath: string
): Promise<Record<string, unknown> | undefined> => {
  const response = await configRequest(ctx, action, 'get', { xpath }, true);
  if (response.notFound) return undefined;
  const entry = asArray(asObject(response.result).entry)[0];
  return entry === undefined ? undefined : asObject(entry);
};

/** The entries of a window that was read with one entry more than `limit`, to tell whether more follow. */
export const windowResult = (entries: unknown[], limit: number) => ({
  truncated: entries.length > limit,
  entry: entries.slice(0, limit),
});

/**
 * One window of a configuration list (address groups, external dynamic lists, rules), cut on the
 * device with a position() predicate, so a large list stays below the response limit of the
 * actions client. One entry more than the window is asked for, to tell whether more follow.
 */
export const listConfigWindow = async (
  ctx: ActionContext,
  action: string,
  xpath: string,
  window: { limit?: number; offset?: number },
  defaultLimit: number = DEFAULT_LIST_LIMIT
) => {
  const offset = window.offset ?? 0;
  const limit = window.limit ?? defaultLimit;
  const response = await configRequest(
    ctx,
    action,
    'get',
    {
      xpath: `${xpath}/entry[position() > ${offset} and position() <= ${offset + limit + 1}]`,
    },
    true
  );
  const entries = response.notFound ? [] : asArray(asObject(response.result).entry);
  return windowResult(entries, limit);
};

/** Deletes one configuration node and reports `deleted` or `notFound`. */
export const deleteNode = async (ctx: ActionContext, action: string, xpath: string) => {
  const response = await configRequest(ctx, action, 'delete', { xpath }, true);
  return {
    ...writeResult(response),
    outcome: response.notFound ? ('notFound' as const) : ('deleted' as const),
  };
};

/** Sends an operational command (type=op). */
export const opRequest = (
  ctx: ActionContext,
  action: string,
  cmd: string,
  extra: Record<string, string | undefined> = {},
  allowNotFound = false
): Promise<PanosResponse> =>
  panosRequest(ctx, {
    action,
    query: { type: 'op' },
    form: { cmd, ...extra },
    allowNotFound,
  });

/** The job id of an asynchronous answer (`<result><job>N</job></result>`), when there is one. */
export const jobIdOf = (response: PanosResponse): string | undefined => {
  const job = textOf(asObject(response.result).job);
  return job === '' ? undefined : job;
};

/** Reads a job (`show jobs id`): commit, commit-all and other asynchronous jobs. */
export const showJob = async (ctx: ActionContext, action: string, jobId: string) => {
  const response = await opRequest(
    ctx,
    action,
    `<show><jobs><id>${xmlEscape(jobId)}</id></jobs></show>`
  );
  return { job: asObject(asObject(response.result).job) };
};

/**
 * Sends a User-ID message (type=user-id): the virtual system on a firewall connection, the
 * managed firewall named by the target serial on Panorama when one is set.
 */
export const userIdRequest = (
  ctx: ActionContext,
  action: string,
  payload: string,
  options: Pick<PanosRequest, 'allowNotFound' | 'acceptEntryMessage'> = {}
): Promise<PanosResponse> =>
  panosRequest(ctx, {
    action,
    query: { type: 'user-id' },
    form: {
      cmd: `<uid-message><version>1.0</version><type>update</type><payload>${payload}</payload></uid-message>`,
      ...scopeParams(ctx),
    },
    ...options,
  });
