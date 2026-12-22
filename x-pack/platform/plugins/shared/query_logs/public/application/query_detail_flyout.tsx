/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCodeBlock, EuiDescriptionList, EuiEmptyPrompt, EuiSpacer } from '@elastic/eui';
import type { HttpStart } from '@kbn/core/public';
import { FlyoutTemplate } from '@kbn/flyout-template';
import { i18n } from '@kbn/i18n';
import type { QueryLogDetails, QueryLogRow } from '../../common/types';
import {
  CLUSTER_LABEL,
  DURATION_LABEL,
  formatBytes,
  formatDuration,
  formatJson,
  formatNanoseconds,
  formatQueryType,
  formatTimestamp,
  INDICES_LABEL,
  NO_LABEL,
  NOT_AVAILABLE,
  TIME_LABEL,
  USER_LABEL,
  YES_LABEL,
} from './formatters';
import { useQueryLogDetails } from './use_query_log_details';

interface QueryDetailFlyoutProps {
  http: HttpStart;
  row: QueryLogRow;
  timeZone: string;
  onClose: () => void;
}

const languageByQueryType: Record<string, string | undefined> = {
  dsl: 'json',
  esql: 'esql',
  sql: 'sql',
};

const getAttributes = (row: QueryLogRow, details: QueryLogDetails) => {
  const items: Array<{ title: string; description: string }> = [];
  const add = (title: string, description?: string) => {
    if (description) items.push({ title, description });
  };
  const flag = (value?: boolean) =>
    value === undefined ? undefined : value ? YES_LABEL : NO_LABEL;
  add(INDICES_LABEL, row.indices.join(', ') || NOT_AVAILABLE);
  add(CLUSTER_LABEL, row.cluster);
  add(USER_LABEL, row.userOrApiKey);
  add(
    i18n.translate('xpack.queryLogs.details.timedOut', { defaultMessage: 'Timed out' }),
    flag(details.timedOut)
  );
  add(
    i18n.translate('xpack.queryLogs.details.cancelled', { defaultMessage: 'Cancelled' }),
    flag(details.cancelled)
  );
  add(
    i18n.translate('xpack.queryLogs.details.failedShards', { defaultMessage: 'Failed shards' }),
    details.failedShards?.toLocaleString(i18n.getLocale())
  );
  add(
    i18n.translate('xpack.queryLogs.details.remoteClusters', { defaultMessage: 'Remote clusters' }),
    details.remoteClusters?.toLocaleString(i18n.getLocale())
  );
  add(
    i18n.translate('xpack.queryLogs.details.failedClusters', { defaultMessage: 'Failed clusters' }),
    details.failedClusters?.toLocaleString(i18n.getLocale())
  );
  add(
    i18n.translate('xpack.queryLogs.details.partialClusters', {
      defaultMessage: 'Partial clusters',
    }),
    details.partialClusters?.toLocaleString(i18n.getLocale())
  );
  add(
    i18n.translate('xpack.queryLogs.details.cpu', { defaultMessage: 'CPU time' }),
    details.cpuNs === undefined ? undefined : formatNanoseconds(details.cpuNs)
  );
  add(
    i18n.translate('xpack.queryLogs.details.wait', { defaultMessage: 'Wait time' }),
    details.waitNs === undefined ? undefined : formatNanoseconds(details.waitNs)
  );
  add(
    i18n.translate('xpack.queryLogs.details.load', { defaultMessage: 'Load time' }),
    details.loadNs === undefined ? undefined : formatNanoseconds(details.loadNs)
  );
  add(
    i18n.translate('xpack.queryLogs.details.memory', { defaultMessage: 'Peak memory' }),
    details.peakMemoryBytes === undefined ? undefined : formatBytes(details.peakMemoryBytes)
  );
  add(
    i18n.translate('xpack.queryLogs.details.traceId', { defaultMessage: 'Trace ID' }),
    details.traceId
  );
  return items;
};

const LoggedText = ({ value, language }: { value: string; language?: string }) => (
  <EuiCodeBlock isCopyable whiteSpace="pre-wrap" overflowHeight={320} language={language}>
    {value}
  </EuiCodeBlock>
);

export const QueryDetailFlyout = ({ http, row, timeZone, onClose }: QueryDetailFlyoutProps) => {
  const result = useQueryLogDetails(http, row.id);
  const details = typeof result === 'object' ? result : undefined;
  const query = details?.query || NOT_AVAILABLE;
  const loggedError = details
    ? [details.errorType, details.errorMessage].filter(Boolean).join(': ')
    : '';

  return (
    <FlyoutTemplate onClose={onClose} size="m" maxWidth={691}>
      <FlyoutTemplate.Header
        title={i18n.translate('xpack.queryLogs.details.title', { defaultMessage: 'Query details' })}
        isLoading={result === undefined}
      >
        <FlyoutTemplate.Header.Badge color="hollow">
          {formatQueryType(row.queryType)}
        </FlyoutTemplate.Header.Badge>
        <FlyoutTemplate.Header.InfoBlock title={TIME_LABEL}>
          {formatTimestamp(row.timestamp, timeZone)}
        </FlyoutTemplate.Header.InfoBlock>
        <FlyoutTemplate.Header.InfoBlock title={DURATION_LABEL}>
          {formatDuration(row.duration)}
        </FlyoutTemplate.Header.InfoBlock>
      </FlyoutTemplate.Header>
      <FlyoutTemplate.Body>
        {result === 'notFound' && (
          <EuiEmptyPrompt
            iconType="clock"
            title={
              <h2>
                {i18n.translate('xpack.queryLogs.details.notFound', {
                  defaultMessage: 'This query log is no longer available',
                })}
              </h2>
            }
            body={i18n.translate('xpack.queryLogs.details.refresh', {
              defaultMessage: 'Refresh the list to see the latest query logs.',
            })}
          />
        )}
        {result === 'error' && (
          <FlyoutTemplate.Body.Callout
            level="danger"
            announceOnMount
            title={i18n.translate('xpack.queryLogs.details.error', {
              defaultMessage: 'Unable to load query details',
            })}
            text={i18n.translate('xpack.queryLogs.details.retry', {
              defaultMessage: 'Close the flyout and try again.',
            })}
          />
        )}
        {details && <EuiDescriptionList type="column" listItems={getAttributes(row, details)} />}
        {details && <EuiSpacer size="l" />}
        {loggedError && (
          <FlyoutTemplate.Body.Section
            title={i18n.translate('xpack.queryLogs.details.loggedError', {
              defaultMessage: 'Error',
            })}
          >
            <LoggedText value={loggedError} />
          </FlyoutTemplate.Body.Section>
        )}
        {details && (
          <FlyoutTemplate.Body.Section
            title={i18n.translate('xpack.queryLogs.details.query', { defaultMessage: 'Query' })}
          >
            <LoggedText
              value={row.queryType === 'dsl' ? formatJson(query) : query}
              language={languageByQueryType[row.queryType ?? '']}
            />
          </FlyoutTemplate.Body.Section>
        )}
        {details?.filter && (
          <FlyoutTemplate.Body.Section
            title={i18n.translate('xpack.queryLogs.details.filter', { defaultMessage: 'Filter' })}
          >
            <LoggedText value={formatJson(details.filter)} language="json" />
          </FlyoutTemplate.Body.Section>
        )}
        {details?.params && (
          <FlyoutTemplate.Body.Section
            title={i18n.translate('xpack.queryLogs.details.params', {
              defaultMessage: 'Parameters',
            })}
          >
            <LoggedText value={details.params} language="json" />
          </FlyoutTemplate.Body.Section>
        )}
        {details?.opaqueId && (
          <FlyoutTemplate.Body.Section
            title={i18n.translate('xpack.queryLogs.details.opaqueId', {
              defaultMessage: 'X-Opaque-Id',
            })}
          >
            <LoggedText value={details.opaqueId} />
          </FlyoutTemplate.Body.Section>
        )}
      </FlyoutTemplate.Body>
      <FlyoutTemplate.Footer>
        <FlyoutTemplate.Footer.SecondaryAction
          label={i18n.translate('xpack.queryLogs.details.close', { defaultMessage: 'Close' })}
          onClick={onClose}
        />
      </FlyoutTemplate.Footer>
    </FlyoutTemplate>
  );
};
