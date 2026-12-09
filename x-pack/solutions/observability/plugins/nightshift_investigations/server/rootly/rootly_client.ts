/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A JSON:API resource as Rootly returns it. */
export interface RootlyResource {
  id: string;
  type: string;
  attributes: Record<string, unknown>;
  relationships?: Record<string, { data?: unknown } | undefined>;
}

export interface RootlyPage {
  data: RootlyResource[];
  included: RootlyResource[];
  nextPage?: number;
}

/**
 * Runs one request through the Rootly HTTP connector. The connector adds the base URL and the
 * Authorization header; this code never sees the credentials.
 */
export type ExecuteRootlyRequest = (params: {
  method: 'GET';
  path: string;
  query?: Record<string, string | number>;
  headers: Record<string, string>;
}) => Promise<{
  status: 'ok' | 'error';
  data?: unknown;
  message?: string;
  serviceMessage?: string;
}>;

const JSON_API_HEADERS = {
  Accept: 'application/vnd.api+json',
  'Content-Type': 'application/vnd.api+json',
};

/**
 * Rootly rows are large (an incident is about 28 KB) and the connector refuses responses over
 * 1 MiB, so every list is read in small pages.
 */
export const ROOTLY_PAGE_SIZE = 10;

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export class RootlyRequestError extends Error {}

export interface RootlyClient {
  /** One page of a list endpoint. */
  page: (
    path: string,
    query: Record<string, string | number>,
    pageNumber: number
  ) => Promise<RootlyPage>;
  /** One resource with its sideloaded relationships. */
  get: (
    path: string,
    query?: Record<string, string | number>
  ) => Promise<{ data?: RootlyResource; included: RootlyResource[] }>;
  /** Reads pages until `limit` rows are collected, `stop` says so, or the list ends. */
  list: (
    path: string,
    query: Record<string, string | number>,
    options?: { limit?: number; pageSize?: number; stop?: (row: RootlyResource) => boolean }
  ) => Promise<{ data: RootlyResource[]; included: RootlyResource[] }>;
}

export const createRootlyClient = ({
  execute,
}: {
  execute: ExecuteRootlyRequest;
}): RootlyClient => {
  const request = async (path: string, query: Record<string, string | number>) => {
    const response = await execute({ method: 'GET', path, query, headers: JSON_API_HEADERS });
    if (response.status !== 'ok') {
      throw new RootlyRequestError(
        `Rootly request failed: ${response.serviceMessage || response.message || 'unknown error'}`
      );
    }
    const wrapper = asRecord(response.data);
    const httpStatus = typeof wrapper?.status === 'number' ? wrapper.status : undefined;
    if (httpStatus !== undefined && httpStatus >= 400) {
      throw new RootlyRequestError(`Rootly answered with HTTP ${httpStatus}`);
    }
    return asRecord(wrapper?.data) ?? {};
  };

  const toResources = (value: unknown): RootlyResource[] =>
    (Array.isArray(value) ? value : []).filter(
      (row): row is RootlyResource =>
        typeof row === 'object' &&
        row !== null &&
        typeof (row as RootlyResource).id === 'string' &&
        typeof (row as RootlyResource).attributes === 'object'
    );

  const page: RootlyClient['page'] = async (path, query, pageNumber) => {
    const body = await request(path, { ...query, 'page[number]': pageNumber });
    const next = asRecord(body.meta)?.next_page;
    return {
      data: toResources(body.data),
      included: toResources(body.included),
      ...(typeof next === 'number' ? { nextPage: next } : {}),
    };
  };

  return {
    page,
    get: async (path, query = {}) => {
      const body = await request(path, query);
      const [data] = toResources([body.data]);
      return { data, included: toResources(body.included) };
    },
    list: async (path, query, { limit = Infinity, pageSize = ROOTLY_PAGE_SIZE, stop } = {}) => {
      const data: RootlyResource[] = [];
      const included: RootlyResource[] = [];
      let pageNumber: number | undefined = 1;
      while (pageNumber !== undefined && data.length < limit) {
        const result: RootlyPage = await page(
          path,
          { ...query, 'page[size]': pageSize },
          pageNumber
        );
        // Before the rows: a page that ends the read still holds what its rows refer to.
        included.push(...result.included);
        for (const row of result.data) {
          if (stop?.(row)) {
            return { data, included };
          }
          if (data.length < limit) {
            data.push(row);
          }
        }
        pageNumber = result.data.length === 0 ? undefined : result.nextPage;
      }
      return { data, included };
    },
  };
};
