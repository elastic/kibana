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
import type { ListExternalSourceTypesResponse } from '@kbn/alerting-v2-schemas';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_TYPES_API_PATH } from '@kbn/alerting-v2-constants';
import { externalSourceKeys } from './query_key_factory';

const EXTERNAL_SOURCE_TYPES_STALE_TIME = 5 * 60 * 1000;

/** Requests every external source type and whether it can be created on this cluster. */
export const fetchExternalSourceTypes = (
  http: HttpStart
): Promise<ListExternalSourceTypesResponse> =>
  http.get<ListExternalSourceTypesResponse>(ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_TYPES_API_PATH);

/** Loads the external source types and their availability on this cluster. */
export const useFetchExternalSourceTypes = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const http = useService(CoreStart('http'));
  const { toasts } = useService(CoreStart('notifications'));

  return useQuery<ListExternalSourceTypesResponse, Error>({
    queryKey: externalSourceKeys.types(),
    queryFn: () => fetchExternalSourceTypes(http),
    enabled,
    staleTime: EXTERNAL_SOURCE_TYPES_STALE_TIME,
    refetchOnWindowFocus: false,
    onError: (error: Error) => {
      toasts.addError(error, {
        title: i18n.translate('xpack.alertingV2.externalSources.types.fetchErrorMessage', {
          defaultMessage: 'Failed to load external source types',
        }),
      });
    },
  });
};
