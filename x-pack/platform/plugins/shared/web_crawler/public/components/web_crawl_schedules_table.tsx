/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { EuiBadge, EuiInMemoryTable, EuiLink, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { WebCrawlSchedule } from '../../common/types';

const formatScheduleInterval = ({ every, unit }: WebCrawlSchedule): string =>
  unit === 'h'
    ? i18n.translate('xpack.webCrawler.schedules.interval.hoursLabel', {
        defaultMessage: 'Every {every, plural, one {# hour} other {# hours}}',
        values: { every },
      })
    : i18n.translate('xpack.webCrawler.schedules.interval.daysLabel', {
        defaultMessage: 'Every {every, plural, one {# day} other {# days}}',
        values: { every },
      });

export interface WebCrawlSchedulesTableProps {
  schedules: WebCrawlSchedule[];
  isLoading: boolean;
  isActing: boolean;
  canEdit: boolean;
  canRun: boolean;
  canDelete: boolean;
  runningIndexNames: ReadonlySet<string>;
  getIndexUrl: (indexName: string, tab?: string) => string | undefined;
  onEdit: (schedule: WebCrawlSchedule) => void;
  onRun: (schedule: WebCrawlSchedule) => void;
  onToggleEnabled: (schedule: WebCrawlSchedule) => void;
  onDelete: (schedule: WebCrawlSchedule) => void;
}

export const WebCrawlSchedulesTable = ({
  schedules,
  isLoading,
  isActing,
  canEdit,
  canRun,
  canDelete,
  runningIndexNames,
  getIndexUrl,
  onEdit,
  onRun,
  onToggleEnabled,
  onDelete,
}: WebCrawlSchedulesTableProps) => {
  const columns: Array<EuiBasicTableColumn<WebCrawlSchedule>> = [
    {
      field: 'url',
      name: i18n.translate('xpack.webCrawler.schedules.columns.siteLabel', {
        defaultMessage: 'Site',
      }),
      truncateText: true,
      sortable: true,
      render: (url: string, { seedUrls }: WebCrawlSchedule) => (
        <>
          <EuiLink href={url} target="_blank" external>
            {url}
          </EuiLink>
          {seedUrls.length > 0 && (
            <EuiText size="xs" color="subdued" data-test-subj="webCrawlSchedulesMoreStartUrls">
              {i18n.translate('xpack.webCrawler.schedules.moreStartUrlsLabel', {
                defaultMessage:
                  'and {count, plural, one {# more start URL} other {# more start URLs}}',
                values: { count: seedUrls.length },
              })}
            </EuiText>
          )}
        </>
      ),
    },
    {
      field: 'indexName',
      name: i18n.translate('xpack.webCrawler.schedules.columns.indexLabel', {
        defaultMessage: 'Index',
      }),
      truncateText: true,
      sortable: true,
      render: (indexName: string) => {
        const href = getIndexUrl(indexName);
        return href ? <EuiLink href={href}>{indexName}</EuiLink> : indexName;
      },
    },
    {
      name: i18n.translate('xpack.webCrawler.schedules.columns.scheduleLabel', {
        defaultMessage: 'Schedule',
      }),
      width: '150px',
      render: (schedule: WebCrawlSchedule) => formatScheduleInterval(schedule),
    },
    {
      field: 'enabled',
      name: i18n.translate('xpack.webCrawler.schedules.columns.statusLabel', {
        defaultMessage: 'Status',
      }),
      width: '110px',
      sortable: true,
      render: (enabled: boolean) => (
        <EuiBadge color={enabled ? 'success' : 'hollow'}>
          {enabled
            ? i18n.translate('xpack.webCrawler.schedules.status.enabledLabel', {
                defaultMessage: 'Enabled',
              })
            : i18n.translate('xpack.webCrawler.schedules.status.disabledLabel', {
                defaultMessage: 'Disabled',
              })}
        </EuiBadge>
      ),
    },
    {
      name: i18n.translate('xpack.webCrawler.schedules.columns.actionsLabel', {
        defaultMessage: 'Actions',
      }),
      actions: [
        {
          name: i18n.translate('xpack.webCrawler.schedules.actions.editButtonLabel', {
            defaultMessage: 'Edit',
          }),
          description: i18n.translate('xpack.webCrawler.schedules.actions.editTooltip', {
            defaultMessage: 'Edit this schedule',
          }),
          icon: 'pencil',
          type: 'icon',
          isPrimary: true,
          available: () => canEdit,
          enabled: () => !isActing,
          onClick: onEdit,
          'data-test-subj': 'webCrawlSchedulesEdit',
        },
        {
          name: i18n.translate('xpack.webCrawler.schedules.actions.runButtonLabel', {
            defaultMessage: 'Run now',
          }),
          description: ({ indexName }) =>
            runningIndexNames.has(indexName)
              ? i18n.translate('xpack.webCrawler.schedules.actions.runningTooltip', {
                  defaultMessage: 'A crawl into this index is already running',
                })
              : i18n.translate('xpack.webCrawler.schedules.actions.runTooltip', {
                  defaultMessage: 'Run this scheduled crawl now',
                }),
          icon: 'play',
          type: 'icon',
          isPrimary: true,
          available: () => canRun,
          enabled: ({ enabled, indexName }) =>
            enabled && !isActing && !runningIndexNames.has(indexName),
          onClick: onRun,
          'data-test-subj': 'webCrawlSchedulesRun',
        },
        {
          name: ({ enabled }) =>
            enabled
              ? i18n.translate('xpack.webCrawler.schedules.actions.disableButtonLabel', {
                  defaultMessage: 'Disable',
                })
              : i18n.translate('xpack.webCrawler.schedules.actions.enableButtonLabel', {
                  defaultMessage: 'Enable',
                }),
          description: ({ enabled }) =>
            enabled
              ? i18n.translate('xpack.webCrawler.schedules.actions.disableTooltip', {
                  defaultMessage: 'Pause this schedule',
                })
              : i18n.translate('xpack.webCrawler.schedules.actions.enableTooltip', {
                  defaultMessage: 'Resume this schedule',
                }),
          icon: ({ enabled }) => (enabled ? 'pause' : 'check'),
          type: 'icon',
          available: () => canEdit,
          enabled: () => !isActing,
          onClick: onToggleEnabled,
          'data-test-subj': 'webCrawlSchedulesToggle',
        },
        {
          name: i18n.translate('xpack.webCrawler.schedules.actions.deleteButtonLabel', {
            defaultMessage: 'Delete',
          }),
          description: i18n.translate('xpack.webCrawler.schedules.actions.deleteTooltip', {
            defaultMessage: 'Delete this schedule. Does not delete indexed pages or crawl history',
          }),
          icon: 'trash',
          color: 'danger',
          type: 'icon',
          available: () => canDelete,
          enabled: () => !isActing,
          onClick: onDelete,
          'data-test-subj': 'webCrawlSchedulesDelete',
        },
      ],
    },
  ];

  return (
    <EuiInMemoryTable
      items={schedules}
      itemId="id"
      columns={columns}
      loading={isLoading}
      pagination={{ initialPageSize: 10, pageSizeOptions: [10, 20, 50] }}
      tableCaption={i18n.translate('xpack.webCrawler.schedules.tableCaptionLabel', {
        defaultMessage: 'Scheduled recurring web crawls',
      })}
      noItemsMessage={i18n.translate('xpack.webCrawler.schedules.noSchedulesDescription', {
        defaultMessage: 'No recurring crawls.',
      })}
      data-test-subj="webCrawlSchedulesTable"
    />
  );
};
