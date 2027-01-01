/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError, AxiosRequestConfig } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { isRecord } from '../../lib/is_record';
import type { Community } from './constants';
import { API_URL } from './constants';

/** The PolySwarm response envelope; has_more and offset are set on lists. */
export interface Answer<T = unknown> {
  result?: T;
  has_more?: boolean;
  offset?: string | null;
}

export const apiUrl = (path: string) => `${API_URL}${path}`;

/** The community of the action input, else the connector setting (which has no default). */
export const communityOf = (ctx: ActionContext, input?: Community): Community =>
  input ?? (ctx.config?.community as Community);

/** PolySwarm names the hash type in the path; it follows from the length. */
export const hashType = (hash: string) =>
  hash.length === 64 ? 'sha256' : hash.length === 40 ? 'sha1' : 'md5';

export const statusOf = (error: unknown): number | undefined =>
  (error as AxiosError | undefined)?.response?.status;

/** Statuses whose error text PolySwarm documents ({"status":"error","errors": text or object}). */
const VENDOR_TEXT_STATUSES = [400, 404, 409, 422];
/** Long enough for the ten sha256 values PolySwarm lists for an ambiguous short hash. */
const MAX_VENDOR_TEXT = 1000;

/** The text PolySwarm sent with a refusal, without links (they can be pre-signed). */
const vendorTextOf = (error: unknown): string => {
  const body = (error as AxiosError<{ errors?: unknown; message?: unknown }>).response?.data;
  const errors = body?.errors;
  const text = isRecord(errors)
    ? (errors.message ?? JSON.stringify(errors))
    : (errors ?? body?.message);
  return typeof text === 'string'
    ? text
        .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_VENDOR_TEXT)
    : '';
};

/**
 * Sends one request and returns the PolySwarm answer (an empty body, which PolySwarm sends
 * for an empty list, as an empty object). A failed request is rethrown as it is; the message
 * PolySwarm sent with a 400, 404, 409 or 422 is added to its message.
 */
export const send = async <T = unknown>(
  ctx: ActionContext,
  config: AxiosRequestConfig
): Promise<Answer<T>> => {
  try {
    const { data } = await ctx.client.request<Answer<T>>(config);
    return data || {};
  } catch (error) {
    if (error instanceof Error && VENDOR_TEXT_STATUSES.includes(statusOf(error) ?? 0)) {
      const text = vendorTextOf(error);
      if (text) error.message = `${error.message}: ${text}`;
    }
    throw error;
  }
};

/** Paging fields of a list: whether there is a next page, and its opaque offset. */
export const pageOf = ({ has_more: hasMore, offset }: Answer) => ({
  hasMore: hasMore === true,
  offset: offset ?? null,
});

/** A vendor object without its pre-signed upload link, which is used once and never returned. */
export const withoutUploadUrl = (value: unknown): unknown => {
  if (!isRecord(value)) return value;
  const rest = { ...value };
  delete rest.upload_url;
  return rest;
};

interface Submission {
  action: string;
  /** Path that creates the submission and returns its id and pre-signed upload link. */
  path: string;
  body: Record<string, unknown>;
  /** File bytes, or the URL text of a URL submission. */
  content: Buffer | string;
  community: Community;
}

/**
 * The three-step PolySwarm submission: create it, PUT the content to the pre-signed
 * link (without the API key), then start it. Returns the id and the started submission.
 */
export const submit = async (ctx: ActionContext, submission: Submission) => {
  const { action, path, body, content, community } = submission;
  const { result: created } = await send<{ id: string; upload_url: string }>(ctx, {
    method: 'POST',
    url: apiUrl(path),
    data: body,
  });
  // The link is a signed storage link: its host can change, so only the scheme is checked.
  if (!/^https:\/\//i.test(created?.upload_url ?? '')) {
    throw new Error(
      `${action}: PolySwarm returned an upload link that is not https; submission ${created?.id} was created but not started`
    );
  }
  try {
    await ctx.client.request({
      method: 'PUT',
      url: created?.upload_url,
      data: content,
      // The link carries its own signature; the API key must not go to the storage host.
      headers: { Authorization: undefined },
      transformRequest: [(data: unknown) => data],
    });
  } catch (error) {
    // The error of the shared client holds the signed link: report only the status.
    throw new Error(
      `${action}: uploading the content failed (status ${statusOf(error) ?? 'none'}); submission ${created?.id} was created but not started`
    );
  }
  const { result } = await send(ctx, {
    method: 'PUT',
    url: apiUrl(path),
    params: { id: created?.id },
    data: { community },
  });
  return { id: created?.id, result: withoutUploadUrl(result) };
};
