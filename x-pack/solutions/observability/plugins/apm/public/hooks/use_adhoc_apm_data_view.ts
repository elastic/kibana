/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataView } from '@kbn/data-views-plugin/common';
import { i18n } from '@kbn/i18n';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { useEffect, useState } from 'react';
import type { APMIndices } from '@kbn/apm-sources-access-plugin/common/config_schema';
import type { ApmPluginStartDeps } from '../plugin';
import { callApmApi } from '../services/rest/create_call_apm_api';
import { FETCH_STATUS } from './use_fetcher';

export async function getApmDataViewIndexPattern() {
  return callApmApi('GET /internal/apm/data_view/index_pattern', {
    signal: null,
  });
}

export function useAdHocApmDataView() {
  const { services } = useKibana<ApmPluginStartDeps>();
  const [state, setState] = useState<{
    dataView: DataView | undefined;
    apmIndices: APMIndices | undefined;
    status: FETCH_STATUS;
  }>({ dataView: undefined, apmIndices: undefined, status: FETCH_STATUS.LOADING });

  useEffect(() => {
    let cancelled = false;

    async function fetchDataView() {
      try {
        const { apmDataViewIndexPattern, apmIndices } = await getApmDataViewIndexPattern();
        if (cancelled) {
          return;
        }

        const displayError = false;
        const dataView = await services.dataViews.create(
          { title: apmDataViewIndexPattern, timeFieldName: '@timestamp' },
          undefined,
          displayError
        );

        if (!cancelled) {
          setState({ dataView, apmIndices, status: FETCH_STATUS.SUCCESS });
        }
      } catch (error) {
        if (cancelled) {
          return;
        }

        setState({ dataView: undefined, apmIndices: undefined, status: FETCH_STATUS.FAILURE });
        const message = error instanceof Error ? error.message : String(error);
        if (!message.includes('No matching indices found')) {
          services.notifications.toasts.addDanger({
            title: i18n.translate('xpack.apm.data_view.creation_failed', {
              defaultMessage: 'An error occurred while creating the data view',
            }),
            text: message,
          });
        }
      }
    }

    void fetchDataView();
    return () => {
      cancelled = true;
    };
  }, [services.notifications.toasts, services.dataViews]);

  return state;
}
