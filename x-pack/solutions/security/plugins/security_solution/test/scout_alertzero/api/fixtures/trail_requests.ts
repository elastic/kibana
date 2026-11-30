/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, KibanaRole, SamlAuth } from '@kbn/scout-security';
import { spaceUrl, withHuntHeaders } from './helpers';

export type TrailQuery = Record<string, string | number>;

/**
 * Request headers for a user holding `role`. Scout backs every custom role of a worker with one
 * user, so a role is applied right before its requests, never once up front for several roles.
 */
export const asRole = async (
  samlAuth: SamlAuth,
  role: KibanaRole
): Promise<Record<string, string>> => {
  const { cookieHeader } = await samlAuth.asInteractiveUser(role);
  return withHuntHeaders(cookieHeader);
};

/** GET a trails route in a space; `query` becomes the query string. */
export const getTrailRoute = (
  apiClient: ApiClientFixture,
  headers: Record<string, string>,
  spaceId: string,
  path: string,
  query: TrailQuery = {}
) => {
  const queryString = new URLSearchParams(
    Object.entries(query).map(([key, value]) => [key, String(value)])
  ).toString();
  const url = spaceUrl(path, spaceId);
  return apiClient.get(queryString ? `${url}?${queryString}` : url, {
    headers,
    responseType: 'json',
  });
};
