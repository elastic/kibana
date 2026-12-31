/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  type EuiBasicTableColumn,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiText,
} from '@elastic/eui';
import type { HttpStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { QueryLogsDiscoverLocator } from './discover';
import { QUERY_TYPES, RECENT_QUERIES_LIMIT } from '../../common/constants';
import type { QueryListOptions, QueryLogRow, SummaryRequest } from '../../common/types';
import {
  CLUSTER_LABEL,
  DURATION_LABEL,
  formatDuration,
  formatQueryType,
  formatTimestamp,
  INDICES_LABEL,
  NO_LABEL,
  NOT_AVAILABLE,
  TIME_LABEL,
  USER_LABEL,
  YES_LABEL,
} from './formatters';
import { QueryDetailFlyout } from './query_detail_flyout';
import { getDiscoverParams } from './discover';
import { useQueryLogsTable } from './use_query_logs_table';

export const recentQueriesTitle = i18n.translate('xpack.queryLogs.recent.title', {
  defaultMessage: 'Recent queries',
});
export const problemCategories = [
  {
    value: 'failed',
    text: i18n.translate('xpack.queryLogs.recent.failedLabel', { defaultMessage: 'Failed' }),
  },
  {
    value: 'timedOut',
    text: i18n.translate('xpack.queryLogs.recent.timedOutLabel', { defaultMessage: 'Timed out' }),
  },
  {
    value: 'partial',
    text: i18n.translate('xpack.queryLogs.recent.partialLabel', {
      defaultMessage: 'Partial results',
    }),
  },
] as const;
const problemOptions = [
  {
    value: 'any',
    text: i18n.translate('xpack.queryLogs.recent.anyProblemLabel', {
      defaultMessage: 'Any problem',
    }),
  },
  ...problemCategories,
] as const;
const queryTypeLabel = i18n.translate('xpack.queryLogs.recent.type', {
  defaultMessage: 'Query type',
});
const getColumns = (
  timeZone: string,
  onOpen: (row: QueryLogRow) => void
): Array<EuiBasicTableColumn<QueryLogRow>> => [
  {
    field: 'timestamp',
    name: TIME_LABEL,
    width: '190px',
    sortable: true,
    render: (value: number | undefined, row: QueryLogRow) => {
      const time = formatTimestamp(value, timeZone);
      return (
        <EuiButtonEmpty
          size="xs"
          flush="both"
          onClick={() => onOpen(row)}
          aria-label={i18n.translate('xpack.queryLogs.recent.openDetails', {
            defaultMessage: 'View query details for {time}',
            values: { time },
          })}
        >
          {time}
        </EuiButtonEmpty>
      );
    },
  },
  {
    field: 'duration',
    name: DURATION_LABEL,
    width: '110px',
    sortable: true,
    render: (value?: number) => formatDuration(value),
  },
  { field: 'queryType', name: queryTypeLabel, width: '110px', render: formatQueryType },
  {
    field: 'indices',
    name: INDICES_LABEL,
    truncateText: true,
    render: (indices: string[]) => indices.join(', ') || NOT_AVAILABLE,
  },
  {
    field: 'cluster',
    name: CLUSTER_LABEL,
    truncateText: true,
    render: (value?: string) => value || NOT_AVAILABLE,
  },
  {
    field: 'userOrApiKey',
    name: USER_LABEL,
    truncateText: true,
    render: (value?: string) => value || NOT_AVAILABLE,
  },
  {
    field: 'problem',
    name: i18n.translate('xpack.queryLogs.recent.problem', { defaultMessage: 'Problem' }),
    width: '90px',
    render: (problem: boolean) =>
      problem ? <EuiBadge color="warning">{YES_LABEL}</EuiBadge> : NO_LABEL,
  },
];

interface RecentQueriesProps {
  http: HttpStart;
  discoverLocator?: QueryLogsDiscoverLocator;
  scope: SummaryRequest;
  timeZone: string;
  options: QueryListOptions;
  onOptionsChange: (options: QueryListOptions) => void;
}

export const RecentQueries = ({
  http,
  discoverLocator,
  scope: { range, to, clusterUuid, includeBackground },
  timeZone,
  options,
  onOptionsChange,
}: RecentQueriesProps) => {
  const [selected, setSelected] = useState<QueryLogRow>();
  const columns = useMemo(() => getColumns(timeZone, setSelected), [timeZone]);
  const query = useMemo(
    () => ({ range, to, clusterUuid, includeBackground, ...options }),
    [range, to, clusterUuid, includeBackground, options]
  );
  const { rows, isLoading, hasError } = useQueryLogsTable(http, 'queries', query);
  const {
    problem,
    slowOnly,
    queryType,
    source,
    sourceKind,
    sourceOwner,
    sortField,
    sortDirection,
  } = options;
  const isFiltered = Boolean(problem || slowOnly || queryType || source);

  return (
    <>
      <EuiFlexGroup alignItems="center" wrap gutterSize="m">
        <EuiFlexItem grow={false}>
          <EuiSelect
            compressed
            aria-label={i18n.translate('xpack.queryLogs.recent.problemFilterAriaLabel', {
              defaultMessage: 'Problem type',
            })}
            value={problem ?? ''}
            options={[
              {
                value: '',
                text: i18n.translate('xpack.queryLogs.recent.allResultsLabel', {
                  defaultMessage: 'All results',
                }),
              },
              ...problemOptions,
            ]}
            onChange={({ target }) =>
              onOptionsChange({
                ...options,
                problem: problemOptions.find(({ value }) => value === target.value)?.value,
              })
            }
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSwitch
            compressed
            label={i18n.translate('xpack.queryLogs.recent.slowOnly', {
              defaultMessage: 'Slow only',
            })}
            labelProps={{ id: 'queryLogsSlowOnlyLabel' }}
            checked={Boolean(slowOnly)}
            onChange={({ target }) => onOptionsChange({ ...options, slowOnly: target.checked })}
          />
        </EuiFlexItem>
        {source && (
          <EuiFlexItem grow={false}>
            <EuiText size="s">
              {sourceKind === 'apiKey' && sourceOwner ? (
                <FormattedMessage
                  id="xpack.queryLogs.recent.selectedSourceWithOwner"
                  defaultMessage="Source: {source}, owner {owner}"
                  values={{ source, owner: sourceOwner }}
                />
              ) : (
                <FormattedMessage
                  id="xpack.queryLogs.recent.selectedSource"
                  defaultMessage="Source: {source}"
                  values={{ source }}
                />
              )}
            </EuiText>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiSelect
            compressed
            aria-label={queryTypeLabel}
            value={queryType ?? ''}
            options={[
              {
                value: '',
                text: i18n.translate('xpack.queryLogs.recent.allTypes', {
                  defaultMessage: 'All query types',
                }),
              },
              ...QUERY_TYPES.map((value) => ({ value, text: formatQueryType(value) })),
            ]}
            onChange={({ target }) =>
              onOptionsChange({
                ...options,
                queryType: QUERY_TYPES.find((type) => type === target.value),
              })
            }
          />
        </EuiFlexItem>
        {isFiltered && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="s" onClick={() => onOptionsChange({ sortField, sortDirection })}>
              <FormattedMessage id="xpack.queryLogs.recent.clear" defaultMessage="Clear filters" />
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
        <EuiFlexItem>
          <EuiText textAlign="right" size="xs" color="subdued">
            <FormattedMessage
              id="xpack.queryLogs.recent.limit"
              defaultMessage="Showing up to {limit, number} queries"
              values={{ limit: RECENT_QUERIES_LIMIT }}
            />
          </EuiText>
        </EuiFlexItem>
        {discoverLocator && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              iconType="external"
              target="_blank"
              href={discoverLocator.getRedirectUrl(getDiscoverParams(query))}
            >
              <FormattedMessage
                id="xpack.queryLogs.recent.discover"
                defaultMessage="Open in Discover"
              />
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiBasicTable<QueryLogRow>
        tableCaption={recentQueriesTitle}
        itemId="id"
        items={rows}
        columns={columns}
        loading={isLoading}
        error={
          hasError
            ? i18n.translate('xpack.queryLogs.recent.error', {
                defaultMessage: 'Unable to load recent queries. Select Refresh to try again.',
              })
            : undefined
        }
        noItemsMessage={
          isLoading
            ? i18n.translate('xpack.queryLogs.recent.loading', {
                defaultMessage: 'Loading recent queries',
              })
            : i18n.translate('xpack.queryLogs.recent.empty', {
                defaultMessage: 'No queries match this selection.',
              })
        }
        sorting={{ sort: { field: sortField, direction: sortDirection } }}
        onChange={({ sort: next }) => {
          if (next && (next.field === 'timestamp' || next.field === 'duration')) {
            onOptionsChange({
              ...options,
              sortField: next.field,
              sortDirection: next.direction,
            });
          }
        }}
      />
      {selected && (
        <QueryDetailFlyout
          key={selected.id}
          http={http}
          row={selected}
          timeZone={timeZone}
          onClose={() => setSelected(undefined)}
        />
      )}
    </>
  );
};
