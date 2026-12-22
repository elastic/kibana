/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiBasicTable, type EuiBasicTableColumn, EuiText, EuiSpacer } from '@elastic/eui';
import type { HttpStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { SOURCE_LIMIT } from '../../common/constants';
import type { QueryLogSource, SummaryRequest } from '../../common/types';
import { formatDuration, NOT_AVAILABLE } from './formatters';
import { useQueryLogsTable } from './use_query_logs_table';

export const sourcesTitle = i18n.translate('xpack.queryLogs.sources.title', {
  defaultMessage: 'Sources',
});

const columns: Array<EuiBasicTableColumn<QueryLogSource>> = [
  {
    name: i18n.translate('xpack.queryLogs.sources.source', { defaultMessage: 'Source' }),
    render: ({ apiKey, user }: QueryLogSource) =>
      apiKey ? (
        <div>
          {apiKey}
          {user && (
            <EuiText size="xs" color="subdued">
              <FormattedMessage
                id="xpack.queryLogs.sources.owner"
                defaultMessage="Owner: {user}"
                values={{ user }}
              />
            </EuiText>
          )}
        </div>
      ) : (
        user || NOT_AVAILABLE
      ),
  },
  {
    field: 'count',
    name: i18n.translate('xpack.queryLogs.sources.count', { defaultMessage: 'Queries' }),
    dataType: 'number',
    render: (value: number) => value.toLocaleString(i18n.getLocale()),
  },
  {
    field: 'p95',
    name: i18n.translate('xpack.queryLogs.sources.p95', { defaultMessage: 'p95 latency' }),
    dataType: 'number',
    render: formatDuration,
  },
  {
    field: 'problems',
    name: i18n.translate('xpack.queryLogs.sources.problems', { defaultMessage: 'Problems' }),
    dataType: 'number',
    render: (value: number) => value.toLocaleString(i18n.getLocale()),
  },
];

interface SourcesProps {
  http: HttpStart;
  scope: SummaryRequest;
}

export const Sources = ({
  http,
  scope: { range, to, clusterUuid, includeBackground },
}: SourcesProps) => {
  const query = useMemo(
    () => ({ range, to, clusterUuid, includeBackground }),
    [range, to, clusterUuid, includeBackground]
  );
  const { rows, isLoading, hasError } = useQueryLogsTable(http, 'sources', query);
  return (
    <>
      <EuiText size="s" color="subdued">
        <FormattedMessage
          id="xpack.queryLogs.sources.description"
          defaultMessage="Top {limit, number} sources by query count"
          values={{ limit: SOURCE_LIMIT }}
        />
      </EuiText>
      <EuiSpacer size="s" />
      <EuiBasicTable<QueryLogSource>
        tableCaption={sourcesTitle}
        items={rows}
        columns={columns}
        loading={isLoading}
        error={
          hasError
            ? i18n.translate('xpack.queryLogs.sources.error', {
                defaultMessage: 'Unable to load sources. Select Refresh to try again.',
              })
            : undefined
        }
        noItemsMessage={
          isLoading
            ? i18n.translate('xpack.queryLogs.sources.loading', {
                defaultMessage: 'Loading sources',
              })
            : i18n.translate('xpack.queryLogs.sources.empty', {
                defaultMessage: 'No sources found.',
              })
        }
      />
    </>
  );
};
