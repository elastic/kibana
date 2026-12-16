/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient, ScoutLogger } from '@kbn/scout';
import { measurePerformanceAsync } from '@kbn/scout';
import type { CreateExternalSourceData, ExternalSourceResponse } from '@kbn/alerting-v2-schemas';
import {
  COMMON_HEADERS,
  INTERNAL_EXTERNAL_SOURCE_API_PATH,
  EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
} from '../constants';
import { getConnectorUrl } from '../urls';

const KBN_CLIENT_SO_PATH = '/internal/ftr/kbn_client_so';
const FIND_PAGE_SIZE = 100;

interface FoundExternalSources {
  saved_objects: Array<{ references: Array<{ type: string; id: string }> }>;
  total: number;
}

export interface ExternalSourcesApiService {
  create: (data: CreateExternalSourceData) => Promise<ExternalSourceResponse>;
  /** Whether an external source saved object with this id exists. */
  exists: (id: string) => Promise<boolean>;
  /** Deletes every external source and the connector each one references. */
  cleanUp: () => Promise<void>;
}

/**
 * Seeds external sources through the create route, which also creates their connectors. Deleting an
 * external source keeps its connector, so `cleanUp` deletes the connectors itself.
 */
export const getExternalSourcesApiService = ({
  log,
  kbnClient,
}: {
  log: ScoutLogger;
  kbnClient: KbnClient;
}): ExternalSourcesApiService => {
  // Deleting an external source keeps its connector, so a connector outlives its saved object and
  // is only known here by the id the create route returned.
  const createdConnectorIds = new Set<string>();

  const findAllExternalSources = async (): Promise<FoundExternalSources['saved_objects']> => {
    const found: FoundExternalSources['saved_objects'] = [];
    let total = 0;
    let page = 1;
    do {
      const { data } = await kbnClient.request<FoundExternalSources>({
        method: 'GET',
        path: `${KBN_CLIENT_SO_PATH}/_find`,
        query: { type: EXTERNAL_SOURCE_SAVED_OBJECT_TYPE, per_page: FIND_PAGE_SIZE, page },
      });
      found.push(...data.saved_objects);
      ({ total } = data);
      page += 1;
      // An empty page ends the loop if sources are deleted while it runs.
      if (data.saved_objects.length === 0) break;
    } while (found.length < total);
    return found;
  };

  return {
    create: (data) =>
      measurePerformanceAsync(log, 'externalSources.create', async () => {
        const response = await kbnClient.request<ExternalSourceResponse>({
          method: 'POST',
          path: INTERNAL_EXTERNAL_SOURCE_API_PATH,
          headers: COMMON_HEADERS,
          body: data,
        });
        createdConnectorIds.add(response.data.connector_id);
        return response.data;
      }),

    exists: (id) =>
      measurePerformanceAsync(log, 'externalSources.exists', async () => {
        // `ignoreErrors` returns the 404 at once; a plain saved objects `get` retries it.
        const { status } = await kbnClient.request({
          method: 'GET',
          path: `${KBN_CLIENT_SO_PATH}/${EXTERNAL_SOURCE_SAVED_OBJECT_TYPE}/${encodeURIComponent(id)}`,
          ignoreErrors: [404],
        });
        return status === 200;
      }),

    cleanUp: () =>
      measurePerformanceAsync(log, 'externalSources.cleanUp', async () => {
        const savedObjects = await findAllExternalSources();
        const connectorIds = new Set(createdConnectorIds);
        savedObjects.forEach(({ references }) =>
          references.forEach(({ type, id }) => {
            if (type === 'action') {
              connectorIds.add(id);
            }
          })
        );
        for (const connectorId of connectorIds) {
          await kbnClient.request({
            method: 'DELETE',
            path: getConnectorUrl(connectorId),
            headers: COMMON_HEADERS,
            ignoreErrors: [404],
          });
        }
        createdConnectorIds.clear();
        await kbnClient.savedObjects.clean({ types: [EXTERNAL_SOURCE_SAVED_OBJECT_TYPE] });
      }),
  };
};
