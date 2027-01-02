/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { buildPath, isHttpFetchError } from '@kbn/core-http-browser';
import type { HttpStart } from '@kbn/core/public';
import { SavedObjectNotFound } from '@kbn/kibana-utils-browser';
import { SavedSearchType, type DiscoverSession } from '@kbn/saved-search-plugin/common';
import {
  DISCOVER_SESSION_API_BASE_PATH,
  DISCOVER_SESSION_API_VERSION,
  DISCOVER_SESSION_INTERNAL_API_BASE_PATH,
  DISCOVER_SESSION_INTERNAL_API_VERSION,
} from '../../common/constants';
import type {
  DiscoverSessionInternalDataInput,
  DiscoverSessionInternalResponse,
  DiscoverSessionInternalGetResponse,
} from '../../server/api/internal_schema';
import type { DiscoverSessionSearchResponse } from '../../server/api/schema';
import type { deserializeEsqlControls } from '../../common/session/control_panels';

export interface DiscoverSessionClient {
  create: (data: DiscoverSessionClientRequestData) => Promise<DiscoverSessionInternalResponse>;
  search: (params: DiscoverSessionClientSearchParams) => Promise<DiscoverSessionSearchResponse>;
  get: (id: string) => Promise<DiscoverSessionClientGetResult>;
  upsert: (
    id: string,
    data: DiscoverSessionClientRequestData
  ) => Promise<DiscoverSessionInternalResponse>;
  delete: (id: string) => Promise<void>;
}

export interface DiscoverSessionClientSearchParams {
  query?: string;
  tags?: string[];
  page?: number;
  perPage?: number;
}

export type DiscoverSessionClientRequestData = Omit<DiscoverSessionInternalDataInput, 'tabs'> & {
  tabs: DiscoverSessionClientRequestTab[];
};

export type DiscoverSessionClientRequestTab<
  Tab = DiscoverSessionInternalDataInput['tabs'][number],
> = {
  [Key in keyof Tab]: Key extends 'control_panels'
    ? ReturnType<typeof deserializeEsqlControls>
    : Tab[Key];
};

export type DiscoverSessionResolveMetadata = Pick<
  NonNullable<DiscoverSession['sharingSavedObjectProps']>,
  'outcome' | 'aliasTargetId' | 'aliasPurpose'
>;

export type DiscoverSessionClientGetResult = DiscoverSessionInternalGetResponse & {
  resolve: DiscoverSessionResolveMetadata;
};

/** Uses the internal session routes so Discover keeps inline Data View IDs. */
export const createDiscoverSessionClient = (http: HttpStart): DiscoverSessionClient => ({
  create: (data) =>
    http.post<DiscoverSessionInternalResponse>(DISCOVER_SESSION_INTERNAL_API_BASE_PATH, {
      version: DISCOVER_SESSION_INTERNAL_API_VERSION,
      body: JSON.stringify(data),
    }),

  // Search only returns summaries, so the public route is enough here
  search: ({ query, tags, page, perPage }) =>
    requestWithReadableError(() =>
      http.get<DiscoverSessionSearchResponse>(DISCOVER_SESSION_API_BASE_PATH, {
        version: DISCOVER_SESSION_API_VERSION,
        query: {
          query: query || undefined,
          tags: tags?.length ? tags : undefined,
          page,
          per_page: perPage,
        },
      })
    ),

  get: (id) =>
    requestWithReadableError(
      async () => {
        const { body, response } = await http.get<DiscoverSessionInternalGetResponse>(
          buildDiscoverSessionPath(id),
          {
            version: DISCOVER_SESSION_INTERNAL_API_VERSION,
            asResponse: true,
          }
        );

        return {
          ...body,
          resolve: {
            outcome: response?.headers.get('kbn-resolve-outcome') ?? undefined,
            aliasTargetId: response?.headers.get('kbn-resolve-alias-target-id') ?? undefined,
            aliasPurpose: response?.headers.get('kbn-resolve-purpose') ?? undefined,
          },
        } as DiscoverSessionClientGetResult;
      },
      () => new SavedObjectNotFound({ type: SavedSearchType, id })
    ),

  upsert: (id, data) =>
    http.put<DiscoverSessionInternalResponse>(buildDiscoverSessionPath(id), {
      version: DISCOVER_SESSION_INTERNAL_API_VERSION,
      body: JSON.stringify(data),
    }),

  delete: (id) =>
    requestWithReadableError(async () => {
      await http.delete(buildDiscoverSessionPath(id), {
        version: DISCOVER_SESSION_INTERNAL_API_VERSION,
      });
    }),
});

/** Builds the path for one Discover session. */
const buildDiscoverSessionPath = (id: string) =>
  buildPath(`${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/{id}`, { id });

/** Preserves the server message through Redux and handles missing sessions separately. */
const requestWithReadableError = async <T>(
  request: () => Promise<T>,
  getNotFoundError?: () => Error
) => {
  try {
    return await request();
  } catch (error) {
    if (getNotFoundError && isHttpFetchError(error) && error.response?.status === 404) {
      throw getNotFoundError();
    }

    if (isHttpFetchError(error)) {
      const message = getResponseErrorMessage(error) || error.message;
      throw new Error(message, { cause: error });
    }

    throw error;
  }
};

/** Returns the human-readable message included in an HTTP error response. */
export const getResponseErrorMessage = (error: unknown): string | undefined => {
  if (!isHttpFetchError(error)) {
    return undefined;
  }

  const { body } = error;
  if (!body || typeof body !== 'object' || !('message' in body)) {
    return undefined;
  }

  const { message } = body;
  return typeof message === 'string' ? message : undefined;
};
