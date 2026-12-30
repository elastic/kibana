/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import type { DataSourceConfig, FindItemsParams } from '@kbn/content-list';
import type {
  FindExternalSourcesRequest,
  FindExternalSourcesResponse,
} from '@kbn/alerting-v2-schemas';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { i18n } from '@kbn/i18n';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH } from '../../constants';
import {
  toExternalSourceContentListItem,
  toExternalSourceListItem,
} from '../../lib/external_sources/external_source_list_item';

/** Maps the Content List search, sort and page onto the list API query. */
export const toFindExternalSourcesQuery = ({
  searchQuery,
  sort,
  page,
}: Pick<FindItemsParams, 'searchQuery' | 'sort' | 'page'>): FindExternalSourcesRequest => {
  const search = searchQuery.trim();
  const sortQuery: Pick<FindExternalSourcesRequest, 'sort_field' | 'sort_order'> =
    sort?.field === 'name' ? { sort_field: 'name', sort_order: sort.direction } : {};
  return {
    page: page.index + 1,
    per_page: page.size,
    ...(search ? { search } : {}),
    ...sortQuery,
  };
};

/** Reads one page of the external sources of the current space from the list API. */
export const useExternalSourcesDataSource = (): DataSourceConfig => {
  const http = useService(CoreStart('http'));
  const { toasts } = useService(CoreStart('notifications'));

  const findItems = useCallback<DataSourceConfig['findItems']>(
    async ({ searchQuery, sort, page, signal }) => {
      try {
        const response = await http.get<FindExternalSourcesResponse>(
          ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH,
          { query: toFindExternalSourcesQuery({ searchQuery, sort, page }), signal }
        );

        return {
          items: response.items.map((source) =>
            toExternalSourceContentListItem(toExternalSourceListItem(source))
          ),
          total: response.total,
        };
      } catch (error) {
        if (!signal?.aborted) {
          toasts.addError(error, {
            title: i18n.translate('xpack.alertingV2.externalSources.list.fetchError', {
              defaultMessage: 'Failed to load external sources',
            }),
          });
        }
        throw error;
      }
    },
    [http, toasts]
  );

  return useMemo(() => ({ findItems }), [findItems]);
};
