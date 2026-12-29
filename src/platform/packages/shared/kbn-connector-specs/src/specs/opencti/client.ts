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
import { isRecord } from '../../lib/is_record';

interface GraphQlError {
  message: string;
  extensions?: { code?: string };
}

interface GraphQlBody<T> {
  data: T;
  errors?: GraphQlError[];
}

const isGraphqlBody = <T>(body: unknown): body is GraphQlBody<T> =>
  isRecord(body) && ('data' in body || 'errors' in body);

/**
 * A GraphQL error OpenCTI answered with HTTP 200 (authentication, permission, validation and
 * business rule failures). `code` is OpenCTI's `extensions.code`, such as FUNCTIONAL_ERROR.
 */
export class OpenctiGraphqlError extends Error {
  constructor(
    action: string,
    public readonly code: string | undefined,
    public readonly vendorMessage: string
  ) {
    super(`${action} failed${code ? ` (${code})` : ''}: ${vendorMessage}`);
    this.name = 'OpenctiGraphqlError';
  }
}

/**
 * The GraphQL endpoint of the configured platform: `graphql` resolved against the configured
 * address with one trailing slash, so a platform served under a base path keeps it.
 */
export const getGraphqlUrl = (ctx: ActionContext): string => {
  // The config schema requires url.
  const { url } = ctx.config as { url: string };
  return new URL('graphql', url.endsWith('/') ? url : `${url}/`).toString();
};

/**
 * Sends one GraphQL document to OpenCTI and returns `data`. An HTTP failure keeps the axios
 * error (status, headers and body), with the action, the status and OpenCTI's message as its
 * message; a GraphQL
 * `errors` array, which OpenCTI sends with HTTP 200, is thrown as an {@link OpenctiGraphqlError};
 * a 2xx answer that is not a GraphQL body fails too.
 */
export const openctiRequest = async <T>(
  ctx: ActionContext,
  action: string,
  query: string,
  variables: Record<string, unknown>
): Promise<T> => {
  let body: unknown;
  try {
    const response = await ctx.client.post<unknown>(getGraphqlUrl(ctx), {
      query,
      variables,
    });
    body = response.data;
  } catch (error) {
    if (isAxiosError<GraphQlBody<T>>(error) && error.response) {
      const { status, data } = error.response;
      const vendorMessage = data?.errors?.[0]?.message;
      error.message = `${action} failed (HTTP ${status})${vendorMessage ? `: ${vendorMessage}` : ''}`;
    }
    throw error;
  }
  // A wrong base path or a sign-in proxy can answer 2xx with an HTML page.
  if (!isGraphqlBody<T>(body)) {
    throw new Error(
      `${action} failed: OpenCTI did not answer like a GraphQL API; check the URL and its base path`
    );
  }
  const firstError = body.errors?.[0];
  if (firstError) {
    throw new OpenctiGraphqlError(action, firstError.extensions?.code, firstError.message);
  }
  return body.data;
};

type FilterValue = string | number | boolean;

export interface Filter {
  key: string[];
  values: FilterValue[];
  operator: FilterOperator;
  mode: 'or';
}

type FilterOperator = 'eq' | 'gte' | 'lte';

export interface FilterGroup {
  mode: 'and';
  filters: Filter[];
  filterGroups: [];
}

/**
 * A filter on one or more keys (any key may match), its value or values (any may match), and an
 * operator (default `eq`). A filter whose value is undefined is not sent.
 */
export type FilterSpec = [
  key: string | string[],
  value: FilterValue | FilterValue[] | undefined,
  operator?: FilterOperator,
];

/** Combines the filters that are set with `and`; undefined when none is, so none is sent. */
export const buildFilterGroup = (specs: FilterSpec[]): FilterGroup | undefined => {
  const filters = specs
    .filter((spec) => spec[1] !== undefined)
    .map(([key, value, operator = 'eq']) => ({
      key: Array.isArray(key) ? key : [key],
      values: Array.isArray(value) ? value : [value as FilterValue],
      operator,
      mode: 'or' as const,
    }));
  return filters.length > 0 ? { mode: 'and', filters, filterGroups: [] } : undefined;
};

export interface Connection<T> {
  pageInfo: { hasNextPage: boolean; endCursor: string; globalCount: number };
  edges: Array<{ node: T }>;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
}

/** One page of a connection: the nodes, the cursor of the next page (or null) and the total. */
export const toPage = <T>({ pageInfo, edges }: Connection<T>): Page<T> => ({
  items: edges.map(({ node }) => node),
  nextCursor: pageInfo.hasNextPage ? pageInfo.endCursor : null,
  total: pageInfo.globalCount,
});

/** An `EditInput` list for a field patch: one replace per field that is set. */
export const editInputs = (
  fields: Record<string, string | number | boolean | undefined>
): Array<{ key: string; value: Array<string | number | boolean> }> =>
  Object.entries(fields)
    .filter((entry): entry is [string, string | number | boolean] => entry[1] !== undefined)
    .map(([key, value]) => ({ key, value: [value] }));
