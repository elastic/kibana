/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { CoreStart, useService } from '@kbn/core-di-browser';
import type { HttpStart } from '@kbn/core-http-browser';
import { i18n } from '@kbn/i18n';
import type { ExternalSourceResponse, FindExternalSourcesResponse } from '@kbn/alerting-v2-schemas';
import { MAX_PER_PAGE } from '@kbn/alerting-v2-schemas';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH } from '../constants';
import { externalSourceKeys } from './query_key_factory';

export interface ExternalSourceListItem {
  id: string;
  name: string;
  type: ExternalSourceResponse['type'];
  kind: ExternalSourceResponse['kind'];
  description?: string;
  tags: string[];
  routingTags: string[];
  connectorId: string;
}

const fetchExternalSourcesPage = (
  http: HttpStart,
  page: number
): Promise<FindExternalSourcesResponse> =>
  http.get<FindExternalSourcesResponse>(ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH, {
    query: { page, per_page: MAX_PER_PAGE, sort_field: 'name', sort_order: 'asc' },
  });

/** Returns every external source of the current space, reading the list API page by page. */
export const fetchExternalSources = async (http: HttpStart): Promise<ExternalSourceListItem[]> => {
  let page = 1;
  let response = await fetchExternalSourcesPage(http, page);
  const sources: ExternalSourceResponse[] = [...response.items];

  while (response.items.length > 0 && sources.length < response.total) {
    page += 1;
    response = await fetchExternalSourcesPage(http, page);
    sources.push(...response.items);
  }

  return sources.map(({ id, type, kind, connector_id: connectorId, metadata }) => ({
    id,
    name: metadata.name,
    type,
    kind,
    description: metadata.description,
    tags: metadata.tags ?? [],
    routingTags: metadata.routing_tags ?? [],
    connectorId,
  }));
};

/** Loads the external sources of the current space. */
export const useFetchExternalSources = () => {
  const http = useService(CoreStart('http'));
  const { toasts } = useService(CoreStart('notifications'));

  return useQuery<ExternalSourceListItem[], Error>({
    queryKey: externalSourceKeys.list(),
    queryFn: () => fetchExternalSources(http),
    refetchOnWindowFocus: false,
    onError: (error: Error) => {
      toasts.addError(error, {
        title: i18n.translate('xpack.alertingV2.externalSources.list.fetchError', {
          defaultMessage: 'Failed to load external sources',
        }),
      });
    },
  });
};
