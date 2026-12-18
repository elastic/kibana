/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';

export const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

/**
 * Path segment for a user. Graph reads a leading '$' as a system segment, even when it is
 * percent-encoded, so a user principal name that starts with '$' goes in the users('...') key form.
 */
const userSegment = (mailbox: string): string =>
  mailbox.startsWith('$')
    ? `users('${encodeURIComponent(mailbox.replace(/'/g, "''"))}')`
    : `users/${encodeURIComponent(mailbox)}`;

/** `https://graph.microsoft.com/v1.0/users/{mailbox}`, the base of every mailbox route. */
export const userUrl = (mailbox: string): string => `${GRAPH_BASE}/${userSegment(mailbox)}`;

/**
 * A `nextLink` from the previous page is followed only when it points at Microsoft Graph v1.0 and
 * at the collection of the same action, so the connector can't be sent to another URL.
 */
export const checkNextLink = (nextLink: string, collection: RegExp): string => {
  const graph = new URL(GRAPH_BASE);
  const url = URL.canParse(nextLink) ? new URL(nextLink) : undefined;
  if (
    !url ||
    url.origin !== graph.origin ||
    !url.pathname.startsWith(`${graph.pathname}/`) ||
    !collection.test(url.pathname)
  ) {
    throw new Error(
      'nextLink must be the @odata.nextLink returned by the previous page of the same action'
    );
  }
  return url.toString();
};

// A request sent with responseType 'text' (getMessageAsEml) gets the JSON error body as a string.
const parseBody = (data: unknown): unknown => {
  if (typeof data !== 'string') return data;
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
};

/**
 * Adds the Microsoft Graph error code and message to a failed request and rethrows the same
 * error, so its HTTP status and response (with Retry-After) are kept.
 */
export const withGraphError = (error: unknown): never => {
  if (isAxiosError(error)) {
    const data = parseBody(error.response?.data) as {
      error?: { code?: unknown; message?: unknown };
    };
    const code = typeof data?.error?.code === 'string' ? data.error.code : undefined;
    const message = typeof data?.error?.message === 'string' ? data.error.message.trim() : '';
    if (code || message) {
      error.message = `${error.message}: ${[code, message].filter(Boolean).join(': ')}`;
    }
  }
  throw error;
};

/** GET of one page of a collection: the first page with `params`, or the page `nextLink` points at. */
export const getPage = async (
  ctx: ActionContext,
  url: string,
  options: { params?: Record<string, unknown>; headers?: Record<string, string> },
  nextLink: string | undefined,
  collection: RegExp
) => {
  const { headers } = options;
  const response = await ctx.client
    .get(nextLink ? checkNextLink(nextLink, collection) : url, nextLink ? { headers } : options)
    .catch(withGraphError);
  return response.data;
};
