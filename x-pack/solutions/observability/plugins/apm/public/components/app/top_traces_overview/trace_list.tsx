/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiScreenReaderOnly, EuiToolTip, RIGHT_ALIGNMENT, useEuiFontSize } from '@elastic/eui';
import { usePerformanceContext } from '@kbn/ebt-tools/react';
import type { TypeOf } from '@kbn/typed-react-router-config';
import { i18n } from '@kbn/i18n';
import React, { useCallback, useEffect, useMemo } from 'react';
import styled from '@emotion/styled';
import type { APIReturnType } from '@kbn/apm-api-shared';
import type { LatencyMapSelection } from '@kbn/trace-latency-map';
import { truncate } from '@kbn/apm-common';
import { useApmRouter } from '../../../hooks/use_apm_router';
import type { ApmRoutes } from '../../routing/apm_route_config';
import {
  asMillisecondDuration,
  asTransactionRate,
  asTransactionValue,
} from '../../../../common/utils/formatters';
import { useApmParams } from '../../../hooks/use_apm_params';
import type { FetcherResult } from '../../../hooks/use_fetcher';
import { FETCH_STATUS } from '../../../hooks/use_fetcher';
import { EmptyMessage } from '../../shared/empty_message';
import { ImpactBar } from '../../shared/impact_bar';
import { TransactionDetailLink } from '../../shared/links/apm/transaction_detail_link';
import type { ITableColumn } from '../../shared/managed_table';
import { ManagedTable } from '../../shared/managed_table';
import { ServiceLink } from '../../shared/links/apm/service_link';
import { NOT_AVAILABLE_LABEL } from '../../../../common/i18n';
import { useApmIndexSettingsContext } from '../../../context/apm_index_settings/use_apm_index_settings_context';
import { useTraceActions } from './use_trace_actions';
import {
  getDrilldownKuery,
  getSelectionDrilldown,
  omitLatencyMapQuery,
} from './latency_map/latency_map_query';

const StyledTransactionLink = styled(TransactionDetailLink)`
  font-size: ${() => useEuiFontSize('s').fontSize};
  ${truncate('100%')};
`;

interface Props {
  response: FetcherResult<APIReturnType<'GET /internal/apm/traces'>>;
  /** The region of the latency map the trace groups are narrowed to, which their links keep. */
  selection?: LatencyMapSelection;
  /** The trace groups are narrowed to the failed traces, which their links keep. */
  failedOnly?: boolean;
}

type TraceGroup = Required<Props['response']>['data']['items'][number];

const estimatedLatencyDescription = i18n.translate(
  'xpack.apm.tracesTable.estimatedLatencyColumnDescription',
  {
    defaultMessage:
      'Estimated for the traces in the selection, from the latency distribution of each trace group.',
  }
);

const impactDescription = i18n.translate('xpack.apm.tracesTable.impactColumnDescription', {
  defaultMessage:
    'The most used and slowest endpoints in your service. Calculated by multiplying latency by throughput.',
});

const estimatedImpactDescription = i18n.translate(
  'xpack.apm.tracesTable.estimatedImpactColumnDescription',
  {
    defaultMessage:
      'The most used and slowest endpoints in your service. Calculated by multiplying latency by throughput. Estimated for the traces in the selection, as the latency is.',
  }
);

export function getTraceListColumns({
  query: pageQuery,
  link,
  selection,
  failedOnly = false,
  isLatencyEstimated = false,
}: {
  query: TypeOf<ApmRoutes, '/traces'>['query'];
  selection?: LatencyMapSelection;
  failedOnly?: boolean;
  /** The latency and the impact are estimates: both columns say so. */
  isLatencyEstimated?: boolean;
  link: (
    path: '/services/{serviceName}/transactions/view',
    params: {
      path: { serviceName: string };
      query: TypeOf<ApmRoutes, '/services/{serviceName}/transactions/view'>['query'];
    }
  ) => string;
}): Array<ITableColumn<TraceGroup>> {
  // The map's selection is the Traces page's: a link carries what the page it opens reads.
  const query = omitLatencyMapQuery(pageQuery);
  const drilldown = selection ? getSelectionDrilldown(selection) : undefined;
  const kuery = getDrilldownKuery(query.kuery, failedOnly);

  return [
    {
      field: 'transactionName',
      name: i18n.translate('xpack.apm.tracesTable.nameColumnLabel', {
        defaultMessage: 'Name',
      }),
      maxWidth: '40%',
      sortable: true,
      render: (_: string, { serviceName, transactionName, transactionType }: TraceGroup) => (
        <EuiToolTip content={transactionName} anchorClassName="eui-textTruncate">
          <StyledTransactionLink
            transactionName={transactionName}
            href={link('/services/{serviceName}/transactions/view', {
              path: { serviceName },
              query: {
                ...query,
                ...drilldown,
                kuery,
                transactionName,
                transactionType,
                serviceGroup: '',
                showCriticalPath: false,
              },
            })}
          >
            {transactionName}
          </StyledTransactionLink>
        </EuiToolTip>
      ),
    },
    {
      field: 'serviceName',
      name: i18n.translate('xpack.apm.tracesTable.originatingServiceColumnLabel', {
        defaultMessage: 'Originating service',
      }),
      minWidth: '14em',
      maxWidth: '25em',
      sortable: true,
      render: (_: string, { serviceName, agentName, transactionType }) => (
        <ServiceLink
          agentName={agentName}
          query={{ ...query, transactionType, serviceGroup: '' }}
          serviceName={serviceName || NOT_AVAILABLE_LABEL}
        />
      ),
    },
    {
      field: 'averageResponseTime',
      name: i18n.translate('xpack.apm.tracesTable.avgResponseTimeColumnLabel', {
        defaultMessage: 'Latency (avg.)',
      }),
      ...(isLatencyEstimated
        ? {
            nameTooltip: {
              content: estimatedLatencyDescription,
              icon: 'question',
              iconProps: { color: 'subdued' },
            },
          }
        : {}),
      sortable: true,
      dataType: 'number',
      render: (_, { averageResponseTime }) => asMillisecondDuration(averageResponseTime),
    },
    {
      field: 'transactionsPerMinute',
      name: i18n.translate('xpack.apm.tracesTable.tracesPerMinuteColumnLabel', {
        defaultMessage: 'Traces per minute',
      }),
      sortable: true,
      dataType: 'number',
      render: (_, { transactionsPerMinute }) => (
        <>
          <span aria-hidden="true">{asTransactionRate(transactionsPerMinute)}</span>
          <EuiScreenReaderOnly>
            <span>
              {asTransactionValue(transactionsPerMinute)}{' '}
              {i18n.translate(
                'xpack.apm.tracesTable.tracesPerMinuteColumn.screenReaderAbbreviation',
                {
                  defaultMessage: 'traces per minute',
                }
              )}
            </span>
          </EuiScreenReaderOnly>
        </>
      ),
    },
    {
      field: 'impact',
      name: i18n.translate('xpack.apm.tracesTable.impactColumnLabel', {
        defaultMessage: 'Impact',
      }),
      nameTooltip: {
        content: isLatencyEstimated ? estimatedImpactDescription : impactDescription,
        icon: 'question',
        iconProps: {
          color: 'subdued',
        },
      },
      align: RIGHT_ALIGNMENT,
      sortable: true,
      render: (_, { impact }) => <ImpactBar value={impact} />,
    },
  ];
}

/** What the table says when it has no rows: that the selection was read in part, or that nothing matched. */
export const getNoItemsMessage = (isTruncated: boolean) =>
  isTruncated ? (
    <EmptyMessage
      heading={i18n.translate('xpack.apm.tracesTable.incompleteLabel', {
        defaultMessage: 'The results are incomplete',
      })}
      subheading={i18n.translate('xpack.apm.tracesTable.incompleteDescription', {
        defaultMessage:
          'Too many trace groups to read for this selection. Narrow the selection or the time range.',
      })}
    />
  ) : (
    <EmptyMessage
      heading={i18n.translate('xpack.apm.tracesTable.notFoundLabel', {
        defaultMessage: 'No traces found for this query',
      })}
    />
  );

export function TraceList({ response, selection, failedOnly }: Props) {
  const { data: { items, isLatencyEstimated, isTruncated = false } = { items: [] }, status } =
    response;
  const { onPageReady } = usePerformanceContext();

  const { query } = useApmParams('/traces');
  const { environment, kuery, rangeFrom, rangeTo } = query;
  const { link } = useApmRouter();
  const { indexSettings = [], indexSettingsStatus } = useApmIndexSettingsContext();

  const traceListColumns = useMemo(
    () => getTraceListColumns({ query, link, selection, failedOnly, isLatencyEstimated }),
    [query, link, selection, failedOnly, isLatencyEstimated]
  );

  const traceRowActions = useTraceActions({
    kuery,
    environment,
    rangeFrom,
    rangeTo,
    indexSettings,
    selection,
    failedOnly,
  });

  // Prevent an empty row action menu while index settings load or when a row is
  // missing one of the disambiguating fields (`serviceName` / `transactionName`
  // / `transactionType`) that scope the Discover link.
  const isActionsDisabled = useCallback(
    (item: TraceGroup) =>
      indexSettingsStatus !== FETCH_STATUS.SUCCESS ||
      !item.serviceName ||
      !item.transactionName ||
      !item.transactionType,
    [indexSettingsStatus]
  );

  useEffect(() => {
    if (status === FETCH_STATUS.SUCCESS) {
      onPageReady({
        meta: { rangeFrom, rangeTo },
      });
    }
  }, [status, onPageReady, rangeFrom, rangeTo]);

  return (
    <ManagedTable
      isLoading={status === FETCH_STATUS.LOADING}
      error={status === FETCH_STATUS.FAILURE}
      columns={traceListColumns}
      items={items}
      initialSortField="impact"
      initialSortDirection="desc"
      noItemsMessage={getNoItemsMessage(isTruncated)}
      initialPageSize={25}
      actions={traceRowActions}
      isActionsDisabled={isActionsDisabled}
      tableLayout="auto"
    />
  );
}
