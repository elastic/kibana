/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core-http-browser';
import { buildPath, isHttpFetchError } from '@kbn/core-http-browser';
import type {
  ListProvidersResponse,
  ObjectInsightsResponse,
  SearchProviderObjectsResponse,
} from '../../common';
import { CHANGE_HISTORY_INSIGHTS_API_BASE_PATH } from '../../common';
import type { GetInsightsParams } from '../types';

export interface FetchProvidersParams {
  readonly signal?: AbortSignal;
}

export interface FetchProviderObjectsParams {
  readonly providerId: string;
  readonly search?: string;
  readonly size?: number;
  readonly signal?: AbortSignal;
}

const PROVIDERS_PATH = `${CHANGE_HISTORY_INSIGHTS_API_BASE_PATH}/providers`;

export const fetchProviders = (
  http: HttpStart,
  { signal }: FetchProvidersParams = {}
): Promise<ListProvidersResponse> => http.get<ListProvidersResponse>(PROVIDERS_PATH, { signal });

export const fetchProviderObjects = (
  http: HttpStart,
  { providerId, search, size, signal }: FetchProviderObjectsParams
): Promise<SearchProviderObjectsResponse> =>
  http.get<SearchProviderObjectsResponse>(
    buildPath(`${PROVIDERS_PATH}/{providerId}/objects`, { providerId }),
    { query: { search, size }, signal }
  );

export const fetchObjectInsights = (
  http: HttpStart,
  { providerId, objectId, limit, signal }: GetInsightsParams
): Promise<ObjectInsightsResponse> =>
  http.get<ObjectInsightsResponse>(
    buildPath(`${PROVIDERS_PATH}/{providerId}/objects/{objectId}`, {
      providerId,
      objectId,
    }),
    { query: { limit }, signal }
  );

export const getErrorMessage = (error: Error): string => {
  if (isHttpFetchError(error)) {
    const { body } = error;
    if (typeof body === 'object' && body !== null && 'message' in body) {
      const { message } = body;
      if (typeof message === 'string' && message.length > 0) {
        return message;
      }
    }
  }
  return error.message;
};
