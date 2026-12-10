/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { DISCOVER_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import { useMemo } from 'react';
import type { ApmIndexSettingsResponse } from '@kbn/apm-sources-access-plugin/server/routes/settings';
import type { LatencyMapSelection } from '@kbn/trace-latency-map';
import { getESQLQuery } from '../../shared/links/discover_links/get_esql_query';
import { useApmPluginContext } from '../../../context/apm_plugin/use_apm_plugin_context';
import type { TableActions } from '../../shared/managed_table';
import type { APIReturnType } from '../../../services/rest/create_call_apm_api';
import { APM_EBT_ACTIONS } from '../ebt_constants';
import { TOP_TRACES_TABLE_EBT_ELEMENTS } from './ebt_constants';
import { getDrilldownKuery, getSelectionDrilldown } from './latency_map/latency_map_query';

export type TraceGroup = APIReturnType<'GET /internal/apm/traces'>['items'][number];

interface UseTraceActionsParams {
  kuery: string;
  environment: string;
  rangeFrom: string;
  rangeTo: string;
  indexSettings: ApmIndexSettingsResponse['apmIndexSettings'];
  /** The region of the latency map the trace groups are narrowed to: Discover opens on it. */
  selection?: LatencyMapSelection;
  /** The trace groups are narrowed to the failed traces: Discover opens on them. */
  failedOnly?: boolean;
}

export function useTraceActions({
  kuery,
  environment,
  rangeFrom,
  rangeTo,
  indexSettings,
  selection,
  failedOnly = false,
}: UseTraceActionsParams): TableActions<TraceGroup> {
  const { share } = useApmPluginContext();

  return useMemo(() => {
    const discoverLocator = share?.url?.locators?.get(DISCOVER_APP_LOCATOR);
    const drilldown = selection ? getSelectionDrilldown(selection) : undefined;

    return [
      {
        id: 'discover',
        actions: [
          {
            id: 'traceList-openInDiscover',
            name: i18n.translate('xpack.apm.tracesTable.exploreTracesInDiscover', {
              defaultMessage: 'Explore traces',
            }),
            icon: 'discoverApp',
            ebt: {
              action: APM_EBT_ACTIONS.EXPLORE_TRACES,
              element: TOP_TRACES_TABLE_EBT_ELEMENTS.ROW_ACTIONS,
            },
            href: (item) => {
              if (!discoverLocator) return undefined;

              const { serviceName, transactionName, transactionType } = item;
              if (!serviceName || !transactionName || !transactionType) return undefined;

              const esqlQuery = getESQLQuery({
                indexType: 'traces',
                params: {
                  kuery: getDrilldownKuery(kuery, failedOnly),
                  environment,
                  serviceName,
                  transactionName,
                  transactionType,
                  sampleRangeFrom: drilldown?.sampleRangeFrom,
                  sampleRangeTo: drilldown?.sampleRangeTo,
                  sortDirection: 'DESC',
                },
                indexSettings,
              });

              if (!esqlQuery) return undefined;

              return discoverLocator.getRedirectUrl({
                timeRange: {
                  from: drilldown?.rangeFrom ?? rangeFrom,
                  to: drilldown?.rangeTo ?? rangeTo,
                },
                query: { esql: esqlQuery },
              });
            },
          },
        ],
      },
    ];
  }, [share, indexSettings, kuery, environment, rangeFrom, rangeTo, selection, failedOnly]);
}
