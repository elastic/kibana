/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError, AxiosRequestConfig, AxiosResponse } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { getResponseContentLengthBytes } from '../../connector_utils';
import { isRecord } from '../../lib/is_record';
import type { Community } from './constants';
import { API_URL, DEFAULT_COMMUNITY, PLAN_MESSAGE, VENDOR } from './constants';

type JsonObject = Record<string, unknown>;

export const apiUrl = (path: string) => `${API_URL}${path}`;

/** The community of the action input, else the connector setting, else the public one. */
export const communityOf = (ctx: ActionContext, input?: Community): Community =>
  input ?? (ctx.config?.community as Community | undefined) ?? DEFAULT_COMMUNITY;

/** PolySwarm names the hash type in the path; it follows from the length. */
export const hashType = (hash: string) =>
  hash.length === 64 ? 'sha256' : hash.length === 40 ? 'sha1' : 'md5';

export const statusOf = (error: unknown): number | undefined =>
  (error as AxiosError | undefined)?.response?.status;

/** Statuses whose error text PolySwarm documents ({"status":"error","errors": text or object}). */
const VENDOR_TEXT_STATUSES = [400, 404, 409, 422];
const MAX_VENDOR_TEXT = 300;

/**
 * The text PolySwarm sent with a refusal: errors as a string, else errors.message, else
 * message. Whitespace is collapsed, links (pre-signed ones too) are dropped, and the text
 * is cut to 300 characters.
 */
const vendorTextOfBody = (body: unknown): string => {
  if (!isRecord(body)) return '';
  const { errors } = body;
  const text =
    typeof errors === 'string'
      ? errors
      : isRecord(errors) && typeof errors.message === 'string'
        ? errors.message
        : body.message;
  return typeof text === 'string'
    ? text
        .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_VENDOR_TEXT)
    : '';
};

/** PolySwarm answers "no result" with no body at all or an empty one, not with an empty list. */
const isEmptyAnswer = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0) ||
  (isRecord(value) && Object.keys(value).length === 0);

/** A 200 answer that carries a refusal: a non-empty errors member or the status error. */
const isRefusal = (data: unknown): boolean =>
  isRecord(data) &&
  (!isEmptyAnswer(data.errors) ||
    (typeof data.status === 'string' && data.status.toLowerCase() === 'error'));

const throwIfRefusal = (data: unknown, action: string) => {
  if (!isRefusal(data)) return;
  const text = vendorTextOfBody(data);
  throw new Error(`${action}: ${VENDOR} answered with an error${text ? `: ${text}` : ''}`);
};

const vendorTextOf = (error: unknown): string =>
  vendorTextOfBody((error as AxiosError | undefined)?.response?.data);

/**
 * Kibana caps every connector response at xpack.actions.maxResponseContentLength and the
 * client reports a larger answer as "maxContentLength size of <limit> exceeded" with no
 * status. Returns the clear error for it (no URL, no cause: the request may hold a signed
 * link), else undefined.
 */
export const responseLimitError = (action: string, error: unknown): Error | undefined => {
  const limit = /maxContentLength size of (\d+) exceeded/.exec(
    String((error as Error | undefined)?.message)
  )?.[1];
  if (!limit) return undefined;
  const size = getResponseContentLengthBytes(error);
  return new Error(
    `${action}: the answer from ${VENDOR}${size ? ` (${size} bytes)` : ''} is larger than the ${limit}-byte limit that Kibana sets for responses (xpack.actions.maxResponseContentLength, 1 MB by default); ask a Kibana administrator to raise it`
  );
};

/**
 * Sends one request. PolySwarm answers a request the plan does not cover with 401
 * (measured live) or 403, and a bad key with 401: the error names the action, both
 * causes and getAccountFeatures. An answer above the Kibana response limit is reported
 * with the setting to raise. A 400, 404, 409 or 422 is thrown as it is, with the
 * message PolySwarm sent appended; every other error is thrown unchanged.
 */
export const send = async (
  ctx: ActionContext,
  action: string,
  config: AxiosRequestConfig
): Promise<AxiosResponse> => {
  let response: AxiosResponse;
  try {
    response = await ctx.client.request(config);
  } catch (error) {
    const tooLarge = responseLimitError(action, error);
    if (tooLarge) throw tooLarge;
    const status = statusOf(error);
    if (status === 401 || status === 403) {
      throw new Error(`${action}: ${PLAN_MESSAGE}`);
    }
    if (status !== undefined && VENDOR_TEXT_STATUSES.includes(status) && error instanceof Error) {
      const text = vendorTextOf(error);
      // The same error object keeps its response, which callers read for the status and code.
      if (text) error.message = `${error.message}: ${text}`;
    }
    throw error;
  }
  throwIfRefusal(response.data, action);
  return response;
};

/** The `result` member of the PolySwarm response envelope. */
export const resultOf = (data: unknown): unknown => (isRecord(data) ? data.result : undefined);

/** Paging fields of a list envelope: has_more and the opaque offset of the next page. */
export const pageOf = (data: unknown) => {
  const body = isRecord(data) ? data : {};
  return {
    hasMore: body.has_more === true,
    offset: body.offset === undefined || body.offset === null ? null : String(body.offset),
  };
};

/** The type (and length) of an answer, never its content. */
const describeAnswer = (data: unknown): string => {
  if (typeof data === 'string') return `a string of ${data.length} characters`;
  if (Array.isArray(data)) return `an array of ${data.length} items`;
  return isRecord(data) ? 'an object' : `a ${typeof data}`;
};

/**
 * True when the answer means "no record": empty, or a recognized success envelope (status
 * OK or a `result` member) whose result is absent or an empty list. Any other object, for
 * example a service message, is not an answer and is left to listOf to reject.
 */
export const hasNoRecords = (data: unknown): boolean => {
  if (isEmptyAnswer(data)) return true;
  if (!isRecord(data) || isRefusal(data)) return false;
  const recognized =
    (typeof data.status === 'string' && data.status.toLowerCase() === 'ok') || 'result' in data;
  return (
    recognized &&
    (data.result === undefined ||
      data.result === null ||
      (Array.isArray(data.result) && data.result.length === 0))
  );
};

/**
 * The list in the `result` member. An empty answer is the empty list; an answer that
 * carries errors is thrown with the text PolySwarm sent; any other answer without that
 * list is an error.
 */
export const listOf = (data: unknown, action: string): unknown[] => {
  if (isEmptyAnswer(data)) return [];
  throwIfRefusal(data, action);
  const result = resultOf(data);
  if (!Array.isArray(result)) {
    throw new Error(
      `${action}: ${VENDOR} answered without the list of results (the answer was ${describeAnswer(data)})`
    );
  }
  return result;
};

/** An id PolySwarm returned, as the digit string the follow-up actions accept, else null. */
export const idOf = (value: unknown): string | null => {
  const id = isRecord(value) ? value.id : value;
  const text = typeof id === 'number' && Number.isSafeInteger(id) ? String(id) : id;
  return typeof text === 'string' && /^[0-9]+$/.test(text) ? text : null;
};

/** The id of the work an action started; an answer without it is an error, not a null id. */
export const startedId = (value: unknown, action: string, name: string): string => {
  const id = idOf(value);
  if (id === null) throw new Error(`${action}: ${VENDOR} did not return the ${name}`);
  return id;
};

/** A vendor object without its pre-signed upload link, which is used once and never returned. */
export const withoutUploadUrl = (value: unknown): unknown => {
  if (!isRecord(value)) return value;
  const rest = { ...value };
  delete rest.upload_url;
  return rest;
};

/** Output limits of this connector (not PolySwarm limits) for the summary of a sandbox task. */
const LIST_LIMIT = 25;
const PROCESS_LIMIT = 50;
const TEXT_LIMIT = 300;
const SHORT_TEXT_LIMIT = 200;

/** Cuts every text to 300 characters and every list to 25 entries; a list member keeps its real total as `<name>Total`. */
const cut = (value: unknown): unknown => {
  if (typeof value === 'string') return value.slice(0, TEXT_LIMIT);
  if (Array.isArray(value)) return value.slice(0, LIST_LIMIT).map(cut);
  if (!isRecord(value)) return value;
  const out: JsonObject = {};
  for (const [key, member] of Object.entries(value)) {
    out[key] = cut(member);
    if (Array.isArray(member) && member.length > LIST_LIMIT) out[`${key}Total`] = member.length;
  }
  return out;
};

const pick = (value: unknown, keys: string[]): JsonObject => {
  const source = isRecord(value) ? value : {};
  const out: JsonObject = {};
  for (const key of keys) if (source[key] !== undefined) out[key] = source[key];
  return out;
};

/** Sets a list to its first 25 entries (each reduced), and always its real total as `<key>Total`. */
const setList = (
  out: JsonObject,
  key: string,
  list: unknown,
  reduce: (item: unknown) => unknown = (item) => item
) => {
  if (!Array.isArray(list)) {
    out[key] = cut(list);
    return;
  }
  out[key] = list.slice(0, LIST_LIMIT).map((item) => cut(reduce(item)));
  out[`${key}Total`] = list.length;
};

const signatureOf = (item: unknown): unknown => {
  const signature = pick(item, [
    'name',
    'description',
    'severity',
    'confidence',
    'weight',
    'alert',
    'categories',
    'families',
  ]);
  if (typeof signature.description === 'string') {
    signature.description = signature.description.slice(0, SHORT_TEXT_LIMIT);
  }
  return signature;
};

const fileOf = (item: unknown): unknown =>
  pick(item, [
    'name',
    'path',
    'sha256',
    'md5',
    'sha1',
    'size',
    'type',
    'cape_type',
    'process_name',
    'pid',
  ]);

/** The process tree as a flat list: its first 50 processes (pid, parent, name, command line) and the real total. */
const flattenProcessTree = (tree: unknown[]): { processes: JsonObject[]; total: number } => {
  const processes: JsonObject[] = [];
  let total = 0;
  const pending = [...tree].reverse();
  while (pending.length > 0) {
    const node = pending.pop();
    if (isRecord(node)) {
      total += 1;
      if (processes.length < PROCESS_LIMIT) {
        const entry = pick(node, ['pid', 'parent_id', 'name']);
        const commandLine = isRecord(node.environ) ? node.environ.CommandLine : undefined;
        if (typeof commandLine === 'string')
          entry.commandLine = commandLine.slice(0, SHORT_TEXT_LIMIT);
        processes.push(cut(entry) as JsonObject);
      }
      if (Array.isArray(node.children)) {
        for (let i = node.children.length - 1; i >= 0; i--) pending.push(node.children[i]);
      }
    }
  }
  return { processes, total };
};

const summarizeBehavior = (behavior: JsonObject): JsonObject => {
  const { processes, processtree, summary, ...rest } = behavior;
  const out = cut(rest) as JsonObject;
  if (Array.isArray(processes)) {
    out.processCount = processes.length;
    out.processesOmitted = true;
  } else if (processes !== undefined) {
    out.processes = cut(processes);
  }
  if (Array.isArray(processtree)) {
    const flat = flattenProcessTree(processtree);
    out.processtree = flat.processes;
    out.processtreeTotal = flat.total;
  } else if (processtree !== undefined) {
    out.processtree = cut(processtree);
  }
  if (isRecord(summary)) {
    const counts: JsonObject = {};
    for (const [key, member] of Object.entries(summary)) {
      if (Array.isArray(member)) counts[`${key}Total`] = member.length;
      else counts[key] = cut(member);
    }
    out.summary = counts;
  } else if (summary !== undefined) {
    out.summary = cut(summary);
  }
  return out;
};

/** Network: the count of every list, and the first 25 hosts, domains and IPs. */
const summarizeNetwork = (network: JsonObject): JsonObject => {
  const out: JsonObject = {};
  for (const [key, member] of Object.entries(network)) {
    if (Array.isArray(member)) {
      out[`${key}Total`] = member.length;
      if (['hosts', 'dead_hosts', 'domains', 'ips'].includes(key)) out[key] = cut(member);
    } else {
      out[key] = cut(member);
    }
  }
  return out;
};

const summarizeReport = (report: JsonObject): JsonObject => {
  const { behavior, network, signatures, dropped, cape_filter: capeFilter, ...rest } = report;
  const out = cut(rest) as JsonObject;
  if (isRecord(behavior)) out.behavior = summarizeBehavior(behavior);
  else if (behavior !== undefined) out.behavior = cut(behavior);
  if (isRecord(network)) out.network = summarizeNetwork(network);
  else if (network !== undefined) out.network = cut(network);
  if (signatures !== undefined) setList(out, 'signatures', signatures, signatureOf);
  if (dropped !== undefined) setList(out, 'dropped', dropped, fileOf);
  if (capeFilter !== undefined) setList(out, 'cape_filter', capeFilter, fileOf);
  return out;
};

/**
 * A summary of a sandbox task, without its pre-signed upload link: a finished file
 * detonation is about 7.5 MB at PolySwarm, almost all of it raw traces. The status, ids,
 * hashes and configuration are kept; of the report the signatures (name, description,
 * severity), the dropped files, the flat process list, the counts of the behavior summary
 * and the network lists and the first hosts and domains. Texts are cut to 300 characters
 * (command lines and descriptions to 200) and lists to 25 entries (processes 50), with the
 * real total next to the list. These cuts are limits of this connector, not of PolySwarm.
 */
export const compactSandboxTask = (task: unknown): unknown => {
  const withoutLink = withoutUploadUrl(task);
  if (!isRecord(withoutLink)) return withoutLink;
  const { report, sandbox_artifacts: artifacts, ...rest } = withoutLink;
  const out = cut(rest) as JsonObject;
  if (isRecord(report)) out.report = summarizeReport(report);
  else if (report !== undefined) out.report = cut(report);
  if (artifacts !== undefined) setList(out, 'sandbox_artifacts', artifacts);
  return out;
};

interface Submission {
  action: string;
  /** Path that creates the submission and returns its id and pre-signed upload link. */
  path: string;
  body: JsonObject;
  /** File bytes, or the URL text of a URL submission. */
  content: Buffer | string;
  community: Community;
}

/**
 * The three-step PolySwarm submission: create it, PUT the content to the pre-signed
 * link (without the API key), then start it. Returns the started submission.
 */
export const submit = async (ctx: ActionContext, submission: Submission) => {
  const { action, path, body, content, community } = submission;
  const created = resultOf(
    (await send(ctx, action, { method: 'POST', url: apiUrl(path), data: body })).data
  );
  const id = idOf(created);
  const uploadUrl = isRecord(created) ? created.upload_url : undefined;
  if (id === null || typeof uploadUrl !== 'string') {
    throw new Error(
      `${action}: ${VENDOR} did not return the id and upload link of the new submission`
    );
  }
  try {
    await ctx.client.request({
      method: 'PUT',
      url: uploadUrl,
      data: content,
      // The link carries its own signature; the API key must not go to the storage host.
      headers: { Authorization: undefined },
      transformRequest: [(data: unknown) => data],
    });
  } catch (error) {
    // The error of the shared client holds the signed link: report only the status.
    throw new Error(
      `${action}: uploading the content failed (status ${statusOf(error) ?? 'none'}); submission ${id} was created but not started`
    );
  }
  const started = await send(ctx, action, {
    method: 'PUT',
    url: apiUrl(path),
    params: { id },
    data: { community },
  });
  const result = withoutUploadUrl(resultOf(started.data));
  return { id: idOf(result) ?? id, result };
};
