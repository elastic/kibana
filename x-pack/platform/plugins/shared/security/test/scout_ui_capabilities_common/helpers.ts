/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientOptions, CookieHeader, KbnClient } from '@kbn/scout';

import type { Feature } from './constants';
import { COMMON_HEADERS } from './constants';

interface GetFeaturesOptions {
  /** Also list the features a license doesn't allow, which the basic license hides by default. */
  ignoreValidLicenses?: boolean;
}

export const getFeatures = async (
  kbnClient: KbnClient,
  { ignoreValidLicenses = false }: GetFeaturesOptions = {}
): Promise<Feature[]> => {
  const { data } = await kbnClient.request<Feature[]>({
    method: 'GET',
    path: '/api/features',
    query: { ignoreValidLicenses },
  });
  return data;
};

/** The application ids to resolve capabilities for, like the Kibana UI requests them. */
export const getApplications = (features: Feature[]): string[] => [
  ...features.flatMap(({ app }) => app).filter(Boolean),
  'kibana:stack_management',
];

/** Path of the capabilities endpoint. Omit `spaceId` to resolve capabilities in the default space. */
export const getCapabilitiesPath = (spaceId?: string): string =>
  `${spaceId ? `/s/${spaceId}` : ''}/api/core/capabilities`;

interface CapabilitiesRequestOptions {
  applications: string[];
  authHeaders: CookieHeader;
}

/** Options for `POST /api/core/capabilities`; specs make the call so the endpoint stays visible. */
export const getCapabilitiesRequestOptions = ({
  applications,
  authHeaders,
}: CapabilitiesRequestOptions): ApiClientOptions => ({
  headers: { ...COMMON_HEADERS, ...authHeaders },
  body: { applications },
  responseType: 'json',
});
