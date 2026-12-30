/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { EuiBadge, EuiButtonEmpty, EuiDescriptionList, EuiFlexGroup } from '@elastic/eui';
import type { Filter } from '@kbn/es-query';
import { isCombinedFilter, isFilterDisabled } from '@kbn/es-query';
import type { LocatorParams } from '@kbn/reporting-common/types';
import { useKibana } from '@kbn/reporting-public';
import { i18n } from '@kbn/i18n';
import { ResponsiveFormGroup } from './responsive_form_group';

interface SearchParams {
  query?: { query?: unknown; language?: string; esql?: string };
  filters?: Filter[];
  timeRange?: { from?: string; to?: string };
  columns?: string[];
  dataViewId?: string;
  dataViewSpec?: { title?: string; name?: string };
}

interface ListItem {
  title: string;
  description: NonNullable<React.ReactNode>;
}

const stringify = (value: unknown): string =>
  typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value);

const unwrapQuery = (value: unknown): unknown =>
  value && typeof value === 'object' && 'query' in value
    ? (value as { query: unknown }).query
    : value;

const NOT_PREFIX = 'NOT ';

/**
 * A short, human readable label for a saved filter, or `undefined` for filters that should not be
 * shown: disabled filters are ignored by the export, so listing them would be misleading.
 */
export const getFilterLabel = (filter: Filter): string | undefined => {
  if (isFilterDisabled(filter)) return undefined;
  const { meta } = filter;
  const prefix = meta?.negate ? NOT_PREFIX : '';

  if (isCombinedFilter(filter)) {
    const labels = (filter.meta.params ?? [])
      .map(getFilterLabel)
      .filter((label): label is string => Boolean(label));
    if (!labels.length) return undefined;
    const group = labels.length > 1 ? `(${labels.join(` ${filter.meta.relation} `)})` : labels[0];
    return `${prefix}${group}`;
  }

  if (meta?.alias) return `${prefix}${meta.alias}`;
  const key = meta?.key;
  if (!key) return stringify(filter.query) || undefined;
  if (meta?.type === 'exists') return `${prefix}${key}: exists`;
  if (meta?.type === 'range') {
    const { gte, gt, lte, lt } = (meta.params ?? {}) as Record<string, unknown>;
    return `${prefix}${key}: ${stringify(gte ?? gt ?? '…')} – ${stringify(lte ?? lt ?? '…')}`;
  }
  const params = meta?.params;
  const value = Array.isArray(params)
    ? params.map(stringify).join(', ')
    : stringify(unwrapQuery(params)) ||
      stringify(unwrapQuery((filter.query?.match_phrase as Record<string, unknown>)?.[key]));
  return `${prefix}${key}${value ? `: ${value}` : ''}`;
};

const RELATIVE_RANGE = /^now-(\d+)([smhdwMy])$/;

export const getTimeRangeLabel = ({ from, to }: { from?: string; to?: string }): string => {
  const match = from?.match(RELATIVE_RANGE);
  if (match && to === 'now') {
    return i18n.translate('xpack.reporting.scheduledReportQueryDetails.lastRange', {
      defaultMessage:
        'Last {count, number} {unit, select, s {{count, plural, one {second} other {seconds}}} m {{count, plural, one {minute} other {minutes}}} h {{count, plural, one {hour} other {hours}}} d {{count, plural, one {day} other {days}}} w {{count, plural, one {week} other {weeks}}} M {{count, plural, one {month} other {months}}} other {{count, plural, one {year} other {years}}}}',
      values: { count: Number(match[1]), unit: match[2] },
    });
  }
  return `${from} → ${to}`;
};

const useDataViewName = (params?: SearchParams) => {
  const { data } = useKibana().services;
  const specName = params?.dataViewSpec?.name ?? params?.dataViewSpec?.title;
  const [name, setName] = useState<string | undefined>(specName);
  const dataViewId = params?.dataViewId;

  useEffect(() => {
    if (specName || !dataViewId) return;
    let cancelled = false;
    data?.dataViews
      ?.get(dataViewId)
      .then((dataView) => !cancelled && setName(dataView.getName()))
      .catch(() => !cancelled && setName(undefined));
    return () => {
      cancelled = true;
    };
  }, [data, dataViewId, specName]);

  return name ?? (specName ? specName : dataViewId);
};

export interface ScheduledReportQueryDetailsProps {
  locatorParams?: LocatorParams[];
  /** When set, a button is shown that opens the search in the app it came from (Discover). */
  openInApp?: () => void;
}

/**
 * Read-only summary of the search (query, filters, time range, data view, columns) that a
 * scheduled export will run. Rendered from the locator params stored with the schedule, so it is
 * available before the first run. Renders nothing for schedules that have no locator params.
 */
export const ScheduledReportQueryDetails = ({
  locatorParams,
  openInApp,
}: ScheduledReportQueryDetailsProps) => {
  const params = locatorParams?.[0]?.params as SearchParams | undefined;
  const dataView = useDataViewName(params);
  if (!params) {
    return null;
  }

  const { query, filters, timeRange, columns } = params;
  const filterLabels = (filters ?? [])
    .map(getFilterLabel)
    .filter((label): label is string => Boolean(label));
  const queryText = query?.esql ?? stringify(query?.query);
  const queryLanguage =
    query?.esql !== undefined
      ? 'ES|QL'
      : query?.language === 'kuery'
      ? 'KQL'
      : query?.language
      ? query.language.charAt(0).toUpperCase() + query.language.slice(1)
      : undefined;

  const items: Array<ListItem | false | undefined | ''> = [
    queryText && {
      title: queryLanguage ?? i18n.translate('xpack.reporting.scheduledReportQueryDetails.query', {
        defaultMessage: 'Query',
      }),
      description: <code data-test-subj="scheduledReportQuery">{queryText}</code>,
    },
    Boolean(filterLabels.length) && {
      title: i18n.translate('xpack.reporting.scheduledReportQueryDetails.filters', {
        defaultMessage: 'Filters',
      }),
      description: (
        <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
          {filterLabels.map((label, i) => (
            <EuiBadge key={i} color="hollow">
              {label}
            </EuiBadge>
          ))}
        </EuiFlexGroup>
      ),
    },
    timeRange && {
      title: i18n.translate('xpack.reporting.scheduledReportQueryDetails.timeRange', {
        defaultMessage: 'Time range',
      }),
      description: getTimeRangeLabel(timeRange),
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
  const listItems = items.filter((item): item is ListItem => Boolean(item));

  if (!listItems.length) {
    return null;
  }

  return (
    <ResponsiveFormGroup
      title={
        <h3>
          {i18n.translate('xpack.reporting.scheduledReportQueryDetails.title', {
            defaultMessage: 'Search',
          })}
        </h3>
      }
    >
      <EuiDescriptionList
        data-test-subj="scheduledReportQueryDetails"
        type="column"
        compressed
        listItems={listItems}
      />
      {openInApp && (
        <EuiButtonEmpty
          data-test-subj="scheduledReportOpenInDiscover"
          iconType="discoverApp"
          size="xs"
          flush="left"
          onClick={openInApp}
        >
          {i18n.translate('xpack.reporting.scheduledReportQueryDetails.openInDiscover', {
            defaultMessage: 'Open in Discover',
          })}
        </EuiButtonEmpty>
      )}
    </ResponsiveFormGroup>
  );
};
