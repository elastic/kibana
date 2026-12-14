/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';

export const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

export const MAX_LIST_PAGES = 10;

export const userUrl = (userId: string): string =>
  `${GRAPH_BASE}/users/${encodeURIComponent(userId)}`;

export interface GraphListResult {
  value: unknown[];
  truncated: boolean;
}

interface GraphCollectionPage {
  value?: unknown[];
  '@odata.nextLink'?: string;
}

/**
 * Follows `@odata.nextLink` up to MAX_LIST_PAGES. The link already carries the query
 * (including $skiptoken), so `params` is only sent on the first request. A link whose
 * origin differs from the first request is not followed, since `ctx.client` carries
 * the connector's bearer token.
 */
export const listAllPages = async (
  ctx: ActionContext,
  url: string,
  params?: Record<string, string | number>
): Promise<GraphListResult> => {
  const requested = new URL(ctx.client.getUri({ url, params }));
  const value: unknown[] = [];
  let nextUrl: string | undefined;

  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const response = nextUrl
      ? await ctx.client.get<GraphCollectionPage>(nextUrl)
      : await ctx.client.get<GraphCollectionPage>(url, { params });
    value.push(...(response.data.value ?? []));

    const nextLink = response.data['@odata.nextLink'];
    if (!nextLink) {
      return { value, truncated: false };
    }
    const next = new URL(nextLink, requested);
    if (next.origin !== requested.origin) {
      ctx.log.warn(`Microsoft Graph returned an off-origin nextLink; stopping pagination`);
      return { value, truncated: true };
    }
    nextUrl = next.href;
  }

  return { value, truncated: true };
};
