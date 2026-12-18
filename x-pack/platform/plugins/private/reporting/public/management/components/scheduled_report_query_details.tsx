/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiDescriptionList, EuiFlexGroup, EuiSpacer, EuiTitle } from '@elastic/eui';
import type { LocatorParams } from '@kbn/reporting-common/types';
import { i18n } from '@kbn/i18n';

interface SearchFilter {
  meta?: { alias?: string | null; key?: string; params?: unknown; negate?: boolean };
  query?: unknown;
}

interface SearchParams {
  query?: { query?: unknown; language?: string; esql?: string };
  filters?: SearchFilter[];
  timeRange?: { from?: string; to?: string };
  columns?: string[];
  dataViewId?: string;
  dataViewSpec?: { title?: string; name?: string };
}

interface ListItem {
  title: string;
  description: NonNullable<React.ReactNode>;
}

const stringify = (value: unknown) =>
  typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value);

const getFilterLabel = (filter: SearchFilter): string => {
  const { meta } = filter;
  if (meta?.alias) return meta.alias;
  if (meta?.key) {
    const params = stringify(
      (meta.params as { query?: unknown } | undefined)?.query ?? meta.params
    );
    return `${meta.negate ? 'NOT ' : ''}${meta.key}${params ? `: ${params}` : ''}`;
  }
  return stringify(filter.query);
};

export interface ScheduledReportQueryDetailsProps {
  locatorParams?: LocatorParams[];
}

/**
 * Read-only summary of the search (query, filters, time range, data view, columns) that a
 * scheduled export will run. Rendered from the locator params stored with the schedule, so it is
 * available before the first run. Renders nothing for schedules that have no locator params.
 */
export const ScheduledReportQueryDetails = ({ locatorParams }: ScheduledReportQueryDetailsProps) => {
  const params = locatorParams?.[0]?.params as SearchParams | undefined;
  if (!params) {
    return null;
  }

  const { query, filters, timeRange, columns, dataViewId, dataViewSpec } = params;
  const queryText = query?.esql ?? stringify(query?.query);
  const queryLanguage = query?.esql !== undefined ? 'ES|QL' : query?.language?.toUpperCase();
  const dataView = dataViewSpec?.name ?? dataViewSpec?.title ?? dataViewId;

  const items: Array<ListItem | false | undefined | ''> = [
    queryText && {
      title: i18n.translate('xpack.reporting.scheduledReportQueryDetails.query', {
        defaultMessage: 'Query',
      }),
      description: (
        <code data-test-subj="scheduledReportQuery">
          {queryLanguage ? `${queryLanguage}: ` : ''}
          {queryText}
        </code>
      ),
    },
    Boolean(filters?.length) && {
      title: i18n.translate('xpack.reporting.scheduledReportQueryDetails.filters', {
        defaultMessage: 'Filters',
      }),
      description: (
        <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
          {(filters ?? []).map((filter, i) => (
            <EuiBadge key={i} color="hollow">
              {getFilterLabel(filter)}
            </EuiBadge>
          ))}
        </EuiFlexGroup>
      ),
    },
    timeRange && {
      title: i18n.translate('xpack.reporting.scheduledReportQueryDetails.timeRange', {
        defaultMessage: 'Time range',
      }),
      description: `${timeRange.from} → ${timeRange.to}`,
    },
    dataView && {
      title: i18n.translate('xpack.reporting.scheduledReportQueryDetails.dataView', {
        defaultMessage: 'Data view',
      }),
      description: dataView,
    },
    Boolean(columns?.length) && {
      title: i18n.translate('xpack.reporting.scheduledReportQueryDetails.columns', {
        defaultMessage: 'Columns',
      }),
      description: (columns ?? []).join(', '),
    },
  ];
  const listItems = items.filter(
    (item): item is ListItem => Boolean(item)
  );

  if (!listItems.length) {
    return null;
  }

  return (
    <div data-test-subj="scheduledReportQueryDetails">
      <EuiTitle size="xs">
        <h3>
          {i18n.translate('xpack.reporting.scheduledReportQueryDetails.title', {
            defaultMessage: 'Search',
          })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiDescriptionList type="column" compressed listItems={listItems} />
      <EuiSpacer size="l" />
    </div>
  );
};
