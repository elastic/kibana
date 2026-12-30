/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, KbnClient } from '@kbn/scout-oblt';
import type { ApmDocumentType, RollupInterval } from '@kbn/apm-types';
import type { ServiceMapGroupEdgeResponse } from '@kbn/apm-api-shared';

/** The path prefix of a Kibana space, empty for the default space. */
const spacePath = (spaceId?: string): string => (spaceId ? `s/${spaceId}/` : '');

/**
 * Requests the service map, in the default space unless `spaceId` is set. `kuery` defaults to
 * empty; the query sets the rest. `apiClient` comes first, on its own, so lint can see each test
 * calls the endpoint through it.
 */
export const getServiceMap = (
  apiClient: ApiClientFixture,
  {
    headers,
    query,
    spaceId,
  }: { headers: Record<string, string>; query: Record<string, string>; spaceId?: string }
) =>
  apiClient.get(
    `${spacePath(spaceId)}internal/apm/service-map?${new URLSearchParams({ kuery: '', ...query })}`,
    { headers, responseType: 'json' }
  );

/** Stats for the connections of one group-edge direction. */
export const getServiceMapGroupEdge = (
  apiClient: ApiClientFixture,
  {
    headers,
    query,
    connections,
  }: {
    headers: Record<string, string>;
    query: Record<string, string>;
    connections: Array<{
      source: string;
      target: string;
      serviceName: string;
      resources: string[];
    }>;
  }
) =>
  apiClient.post<ServiceMapGroupEdgeResponse>(
    `internal/apm/service-map/group_edge?${new URLSearchParams(query)}`,
    { headers, body: { connections }, responseType: 'json' }
  );

/** The data source query parameters the service map needs when grouping is enabled. */
export const toSourceQuery = ({
  documentType,
  rollupInterval,
  useDurationSummary,
}: {
  documentType: ApmDocumentType;
  rollupInterval: RollupInterval;
  useDurationSummary: boolean;
}): Record<string, string> => ({
  documentType,
  rollupInterval,
  useDurationSummary: String(useDurationSummary),
});

/** Saves a service group in the given space and returns its id. */
export const createServiceGroup = async (
  kbnClient: KbnClient,
  { spaceId, groupName, kuery }: { spaceId: string; groupName: string; kuery: string }
): Promise<string> => {
  const { data } = await kbnClient.request<{ id: string }>({
    method: 'POST',
    path: `/${spacePath(spaceId)}internal/apm/service-group`,
    body: { groupName, kuery },
  });
  return data.id;
};
