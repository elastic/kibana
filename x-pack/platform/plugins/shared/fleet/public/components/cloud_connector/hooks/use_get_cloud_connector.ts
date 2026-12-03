/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type { HttpStart, IHttpFetchError } from '@kbn/core/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';

import type { CloudConnector } from '../../../types';
import { CLOUD_CONNECTOR_API_ROUTES } from '../../../constants';

export const GET_CLOUD_CONNECTOR_QUERY_KEY = 'get-cloud-connector';

const isNotFound = (error: unknown): boolean => {
  const { response, body } = (error ?? {}) as Partial<IHttpFetchError<{ statusCode?: number }>>;
  return response?.status === 404 || body?.statusCode === 404;
};

/**
 * Reads one identity by id, for a saved identity the paged and filtered list may not include.
 * `data` is the identity, `null` when it no longer exists, and undefined while it loads.
 */
export const useGetCloudConnector = (
  cloudConnectorId: string | undefined,
  { enabled }: { enabled: boolean }
) => {
  const { http } = useKibana<{ http: HttpStart }>().services;
  return useQuery<CloudConnector | null, Error>(
    [GET_CLOUD_CONNECTOR_QUERY_KEY, cloudConnectorId],
    async () => {
      try {
        const { item } = await http.get<{ item: CloudConnector }>(
          CLOUD_CONNECTOR_API_ROUTES.INFO_PATTERN.replace(
            '{cloudConnectorId}',
            cloudConnectorId as string
          )
        );
        return item;
      } catch (error) {
        if (isNotFound(error)) {
          return null;
        }
        throw error;
      }
    },
    { enabled: enabled && Boolean(cloudConnectorId), retry: false, refetchOnWindowFocus: false }
  );
};
