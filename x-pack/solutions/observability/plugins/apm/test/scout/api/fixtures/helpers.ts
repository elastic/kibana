/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, KbnClient } from '@kbn/scout-oblt';
import type { ApmDocumentType, RollupInterval } from '@kbn/apm-types';

/**
 * Requests the service map. `kuery` defaults to empty; the query sets the rest. `apiClient` comes
 * first, on its own, so lint can see each test calls the endpoint through it.
 */
export const getServiceMap = (
  apiClient: ApiClientFixture,
  { headers, query }: { headers: Record<string, string>; query: Record<string, string> }
) =>
  apiClient.get(`internal/apm/service-map?${new URLSearchParams({ kuery: '', ...query })}`, {
    headers,
    responseType: 'json',
  });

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

/** Saves a service group in the default space and returns its id. */
export const createServiceGroup = async (
  kbnClient: KbnClient,
  { groupName, kuery }: { groupName: string; kuery: string }
): Promise<string> => {
  const { data } = await kbnClient.request<{ id: string }>({
    method: 'POST',
    path: '/internal/apm/service-group',
    body: { groupName, kuery },
  });
  return data.id;
};

/** Deletes every service group in the default space with one of the given names. */
export const deleteServiceGroupsByName = async (
  kbnClient: KbnClient,
  groupNames: readonly string[]
): Promise<void> => {
  const { data } = await kbnClient.request<{
    serviceGroups: Array<{ id: string; groupName: string }>;
  }>({
    method: 'GET',
    path: '/internal/apm/service-groups',
  });

  for (const { id, groupName } of data.serviceGroups) {
    if (groupNames.includes(groupName)) {
      await kbnClient.request({
        method: 'DELETE',
        path: '/internal/apm/service-group',
        query: { serviceGroupId: id },
      });
    }
  }
};
