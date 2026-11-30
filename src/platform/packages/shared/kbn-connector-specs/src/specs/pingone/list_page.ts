/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import type { Params } from './client';
import { checkNextLink, nextLinkOf, numberOrNull, pageUrl, pingRequest } from './client';
import { VENDOR } from './constants';

export interface PageRequest {
  action: string;
  /** Path below /v1 of the collection; a caller nextLink must point to exactly this path. */
  path: string;
  /** Query of the first page; not used with a nextLink, which carries its own. */
  params: Params;
  nextLink?: string;
  notFound?: string;
  /** For a search sent as POST: the first page's body. A nextLink is always read with GET. */
  body?: unknown;
}

export interface Page {
  data: unknown;
  /** PingOne's total number of results, when it reports one. */
  count: number | null;
  /** Number of results on this page, when PingOne reports it. */
  size: number | null;
  next: string | null;
}

/**
 * A next link is handed back only when the caller can pass it back unchanged: it must pass the same check
 * as a caller nextLink. Otherwise the read fails now, instead of ending as a result that cannot be paged
 * (or as a last page, which would hide that results are missing).
 */
const returnableLink = (ctx: ActionContext, next: string, req: PageRequest): string => {
  try {
    checkNextLink(ctx, next, req.path);
    return next;
  } catch (error) {
    throw new Error(
      `${VENDOR} returned a next link that cannot be followed (${
        (error as Error).message.split(';')[0]
      }), so the remaining results cannot be read`
    );
  }
};

/** Reads one page: the first one, or the page a checked caller nextLink names. */
export const readPage = async (ctx: ActionContext, req: PageRequest): Promise<Page> => {
  const url = req.nextLink ? checkNextLink(ctx, req.nextLink, req.path) : undefined;
  const firstPagePost = url === undefined && req.body !== undefined;
  const { data } = await pingRequest(ctx, {
    action: req.action,
    method: firstPagePost ? 'POST' : 'GET',
    path: req.path,
    url,
    params: firstPagePost ? undefined : req.params,
    data: firstPagePost ? req.body : undefined,
    mutating: false,
    notFound: req.notFound,
  });
  const body = (data ?? {}) as { count?: unknown; size?: unknown };
  const next = nextLinkOf(
    ctx,
    data,
    url ?? pageUrl(ctx, req.path, firstPagePost ? {} : req.params)
  );
  return {
    data,
    count: numberOrNull(body.count),
    size: numberOrNull(body.size),
    next: next === null ? null : returnableLink(ctx, next, req),
  };
};
