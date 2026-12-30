/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import type { MouseEvent } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiHealth,
  EuiButtonIcon,
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiText,
  EuiToolTip,
  RIGHT_ALIGNMENT,
} from '@elastic/eui';
import type { CriteriaWithPagination, EuiBasicTableColumn } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  MOBILE_SESSIONS_EBT_ELEMENTS,
} from '../../../../ebt_constants';
import type { ExperienceRating } from '../../../../../common/experience_rating';
import type {
  MobileSessionSortField,
  MobileSessionSummary,
} from '../../../../../common/mobile/sessions';
import { ColumnSelector } from '../../../../components/column_selector';
import { MobileRatingInfo } from '../../../../components/experience_info';
import { TruncatedCode } from '../../../../components/truncated_code';
import type { Formatters } from '../../../../hooks/use_formatters';
import { useVisibleColumns } from '../../../../hooks/use_visible_columns';
import { ANONYMOUS_USER, PLATFORM_LABELS } from '../../../../labels';
import { ratingColumnPreset } from '../../../../utils/column_presets';
import { EXPERIENCE_LABEL, EXPERIENCE_RATING_BADGES } from '../../../../utils/experience_ratings';
import { locationOf, shortBuildId, shortSessionId } from '../../../../utils/describe_session';
import { formatAppStart } from '../../../../utils/format_app_start';
import { formatSessionDuration } from '../../../../utils/format_session_duration';
import { formatStartTime } from '../../../../utils/format_start_time';
import { SESSIONS_PAGE_SIZES } from '../../../../utils/sessions_list_query';
import { shouldSkipRowClick } from '../../../../utils/should_skip_row_click';
import { MAX_LISTED_SESSIONS } from '../../../sessions/components/sessions_table';
import type { MobileSessionsListState } from '../hooks/use_mobile_sessions_query';

// The columns the user hid, as `useVisibleColumns` keeps them, so a column added later shows up.
const HIDDEN_COLUMNS_STORAGE_KEY = 'xpack.digitalExperience.mobileSessions.hiddenColumns';

const SORT_FIELDS = {
  startTime: 'start_time',
  durationMs: 'duration_ms',
  screenViewCount: 'screen_view_count',
  exceptionCount: 'exception_count',
  crashCount: 'crash_count',
  failedRequestCount: 'http_failed_request_count',
} as const satisfies Partial<Record<keyof MobileSessionSummary, MobileSessionSortField>>;

type SortableColumn = keyof typeof SORT_FIELDS;

const columnOfSortField = (field: MobileSessionSortField): SortableColumn =>
  (Object.keys(SORT_FIELDS) as SortableColumn[]).find((column) => SORT_FIELDS[column] === field) ??
  'startTime';

export type MobileSessionsOptionalColumnId =
  | 'issues'
  | 'experience'
  | 'duration'
  | 'screens'
  | 'crashes'
  | 'freezes'
  | 'errors'
  | 'failedRequests'
  | 'requests'
  | 'taps'
  | 'appStart'
  | 'environment'
  | 'release'
  | 'device'
  | 'network'
  | 'location'
  | 'installationId'
  | 'sessionId'
  | 'endTime'
  | 'events';

const COLUMN_LABELS: Record<MobileSessionsOptionalColumnId, string> = {
  issues: i18n.translate('xpack.digitalExperience.mobileSessions.table.issuesColumn', {
    defaultMessage: 'Issues',
  }),
  experience: EXPERIENCE_LABEL,
  duration: i18n.translate('xpack.digitalExperience.mobileSessions.table.durationColumn', {
    defaultMessage: 'Duration',
  }),
  screens: i18n.translate('xpack.digitalExperience.mobileSessions.table.screensColumn', {
    defaultMessage: 'Screens',
  }),
  crashes: i18n.translate('xpack.digitalExperience.mobileSessions.table.crashesColumn', {
    defaultMessage: 'Crashes',
  }),
  freezes: i18n.translate('xpack.digitalExperience.mobileSessions.table.freezesColumn', {
    defaultMessage: 'ANR / Hangs',
  }),
  errors: i18n.translate('xpack.digitalExperience.mobileSessions.table.errorsColumn', {
    defaultMessage: 'Exceptions',
  }),
  failedRequests: i18n.translate(
    'xpack.digitalExperience.mobileSessions.table.failedRequestsColumn',
    {
      defaultMessage: 'Failed requests',
    }
  ),
  requests: i18n.translate('xpack.digitalExperience.mobileSessions.table.requestsColumn', {
    defaultMessage: 'HTTP requests',
  }),
  taps: i18n.translate('xpack.digitalExperience.mobileSessions.table.tapsColumn', {
    defaultMessage: 'Taps',
  }),
  appStart: i18n.translate('xpack.digitalExperience.mobileSessions.table.appStartColumn', {
    defaultMessage: 'App start',
  }),
  environment: i18n.translate('xpack.digitalExperience.mobileSessions.table.environmentColumn', {
    defaultMessage: 'Environment',
  }),
  release: i18n.translate('xpack.digitalExperience.mobileSessions.table.releaseColumn', {
    defaultMessage: 'Release',
  }),
  device: i18n.translate('xpack.digitalExperience.mobileSessions.table.deviceColumn', {
    defaultMessage: 'Device',
  }),
  network: i18n.translate('xpack.digitalExperience.mobileSessions.table.networkColumn', {
    defaultMessage: 'Network',
  }),
  location: i18n.translate('xpack.digitalExperience.mobileSessions.table.locationColumn', {
    defaultMessage: 'Location',
  }),
  installationId: i18n.translate('xpack.digitalExperience.mobileSessions.table.installIdColumn', {
    defaultMessage: 'Install ID',
  }),
  sessionId: i18n.translate('xpack.digitalExperience.mobileSessions.table.sessionIdColumn', {
    defaultMessage: 'Session ID',
  }),
  endTime: i18n.translate('xpack.digitalExperience.mobileSessions.table.endTimeColumn', {
    defaultMessage: 'Ended',
  }),
  events: i18n.translate('xpack.digitalExperience.mobileSessions.table.eventsColumn', {
    defaultMessage: 'Events',
  }),
};

export const MOBILE_SESSIONS_OPTIONAL_COLUMNS: ReadonlyArray<{
  id: MobileSessionsOptionalColumnId;
  label: string;
}> = (Object.keys(COLUMN_LABELS) as MobileSessionsOptionalColumnId[]).map((id) => ({
  id,
  label: COLUMN_LABELS[id],
}));

const MOBILE_SESSIONS_OPTIONAL_COLUMN_IDS = MOBILE_SESSIONS_OPTIONAL_COLUMNS.map(({ id }) => id);

const DEFAULT_VISIBLE_COLUMNS: readonly MobileSessionsOptionalColumnId[] = [
  'issues',
  'experience',
  'duration',
  'screens',
];

const MOBILE_SESSIONS_HIDDEN_BY_DEFAULT = MOBILE_SESSIONS_OPTIONAL_COLUMN_IDS.filter(
  (id) => !DEFAULT_VISIBLE_COLUMNS.includes(id)
);

function SessionIdCopy({ sessionId }: { sessionId: string }) {
  return (
    <EuiCopy textToCopy={sessionId}>
      {(copy) => (
        <EuiToolTip
          content={i18n.translate('xpack.digitalExperience.mobileSessions.table.copySessionId', {
            defaultMessage: 'Copy session ID ({sessionId})',
            values: { sessionId },
          })}
        >
          <EuiButtonIcon
            data-test-subj="digitalExperienceSessionIdCopyButton"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.COPY_SESSION_ID,
              element: MOBILE_SESSIONS_EBT_ELEMENTS.COPY_SESSION_ID,
            })}
            iconType="copy"
            size="xs"
            color="text"
            aria-label={i18n.translate(
              'xpack.digitalExperience.mobileSessions.table.copySessionIdAria',
              { defaultMessage: 'Copy session ID' }
            )}
            onClick={(event: MouseEvent) => {
              event.stopPropagation();
              copy();
            }}
          />
        </EuiToolTip>
      )}
    </EuiCopy>
  );
}

function MobileAppDeviceCell({ session }: { session: MobileSessionSummary }) {
  const osLabel = session.osName
    ? [session.osName, session.osVersion].filter(Boolean).join(' ')
    : session.platform
      ? PLATFORM_LABELS[session.platform]
      : null;
  const primaryParts = [session.deviceModel, osLabel].filter(Boolean);
  const releaseLabelOf = (buildId: string | null) =>
    session.release ? (buildId ? `v${session.release} (${buildId})` : `v${session.release}`) : null;
  const location = locationOf(session);
  // The line shows a long build ID short, and its tooltip has the whole of it.
  const secondaryParts = [
    releaseLabelOf(session.buildId && shortBuildId(session.buildId)),
    session.connectionType,
    location,
  ].filter(Boolean);
  const secondaryTitle = [releaseLabelOf(session.buildId), session.connectionType, location]
    .filter(Boolean)
    .join(' · ');

  if (primaryParts.length === 0 && secondaryParts.length === 0) {
    return <EmptyCellValue />;
  }

  return (
    <div css={{ minInlineSize: 0 }}>
      <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
        {session.platform && (
          <EuiFlexItem grow={false}>
            <EuiBadge color="hollow">{PLATFORM_LABELS[session.platform]}</EuiBadge>
          </EuiFlexItem>
        )}
        <EuiFlexItem css={{ minInlineSize: 0 }}>
          <span className="eui-textTruncate" title={primaryParts.join(' · ')}>
            {primaryParts.join(' · ') || '—'}
          </span>
        </EuiFlexItem>
      </EuiFlexGroup>
      {secondaryParts.length > 0 && (
        <EuiText size="xs" color="subdued" css={{ marginBlockStart: 2 }}>
          <span className="eui-textTruncate" title={secondaryTitle}>
            {secondaryParts.join(' · ')}
          </span>
        </EuiText>
      )}
    </div>
  );
}

function MobileIssuesCell({
  session,
  formatters,
}: {
  session: MobileSessionSummary;
  formatters: Formatters;
}) {
  const freezes = session.anrCount + session.hangCount;
  const badges: React.ReactNode[] = [];

  if (session.crashCount > 0) {
    badges.push(
      <EuiBadge key="crashes" color="danger">
        {i18n.translate('xpack.digitalExperience.mobileSessions.table.crashesBadge', {
          defaultMessage: '{count, plural, one {# crash} other {# crashes}}',
          values: { count: session.crashCount },
        })}
      </EuiBadge>
    );
  }
  if (freezes > 0) {
    const label =
      session.anrCount > 0 && session.hangCount === 0
        ? i18n.translate('xpack.digitalExperience.mobileSessions.table.anrBadge', {
            defaultMessage: '{count} ANR',
            values: { count: formatters.formatNumber(session.anrCount) },
          })
        : session.hangCount > 0 && session.anrCount === 0
          ? i18n.translate('xpack.digitalExperience.mobileSessions.table.hangBadge', {
              defaultMessage: '{count, plural, one {# hang} other {# hangs}}',
              values: { count: session.hangCount },
            })
          : i18n.translate('xpack.digitalExperience.mobileSessions.table.freezesBadge', {
              defaultMessage: '{count} ANR/hang',
              values: { count: formatters.formatNumber(freezes) },
            });
    badges.push(
      <EuiBadge key="freezes" color="warning">
        {label}
      </EuiBadge>
    );
  }
  if (session.exceptionCount > session.crashCount) {
    const handled = session.exceptionCount - session.crashCount;
    badges.push(
      <EuiBadge key="errors" color="hollow">
        {i18n.translate('xpack.digitalExperience.mobileSessions.table.errorsBadge', {
          defaultMessage: '{count, plural, one {# error} other {# errors}}',
          values: { count: handled },
        })}
      </EuiBadge>
    );
  }
  if (session.failedRequestCount > 0) {
    badges.push(
      <EuiBadge key="failedRequests" color="hollow">
        {i18n.translate('xpack.digitalExperience.mobileSessions.table.failedReqBadge', {
          defaultMessage: '{count} failed req',
          values: { count: formatters.formatNumber(session.failedRequestCount) },
        })}
      </EuiBadge>
    );
  }
  if (session.backgroundOnly) {
    badges.push(
      <EuiBadge key="backgroundOnly" color="hollow">
        {i18n.translate('xpack.digitalExperience.mobileSessions.table.backgroundBadge', {
          defaultMessage: 'Background',
        })}
      </EuiBadge>
    );
  }

  if (badges.length === 0) {
    return <EmptyCellValue />;
  }

  return (
    <EuiFlexGroup gutterSize="xs" responsive={false} wrap>
      {badges.map((badge, idx) => (
        <EuiFlexItem key={idx} grow={false}>
          {badge}
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
}

export function MobileSessionsTable({
  sessions,
  total,
  state,
  isLoading,
  formatters,
  sessionHref,
  onNavigate,
  onSortChange,
  onPageChange,
  onPerPageChange,
}: {
  sessions: MobileSessionSummary[];
  total: number;
  state: MobileSessionsListState;
  isLoading: boolean;
  formatters: Formatters;
  sessionHref: (session: MobileSessionSummary) => string;
  onNavigate: (session: MobileSessionSummary) => void;
  onSortChange: (field: MobileSessionSortField, direction: 'asc' | 'desc') => void;
  onPageChange: (page: number) => void;
  onPerPageChange: (perPage: number) => void;
}) {
  const { visibleColumns, setVisibleColumns } = useVisibleColumns({
    storageKey: HIDDEN_COLUMNS_STORAGE_KEY,
    columnIds: MOBILE_SESSIONS_OPTIONAL_COLUMN_IDS,
    hiddenByDefault: MOBILE_SESSIONS_HIDDEN_BY_DEFAULT,
  });

  const columns = useMemo<Array<EuiBasicTableColumn<MobileSessionSummary>>>(() => {
    const isVisible = (id: MobileSessionsOptionalColumnId) => visibleColumns.has(id);

    const optionalMap: Record<
      MobileSessionsOptionalColumnId,
      EuiBasicTableColumn<MobileSessionSummary>
    > = {
      issues: {
        name: COLUMN_LABELS.issues,
        width: '220px',
        render: (session: MobileSessionSummary) => (
          <MobileIssuesCell session={session} formatters={formatters} />
        ),
      },
      experience: {
        field: 'experience',
        name: (
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
            <EuiFlexItem grow={false}>{COLUMN_LABELS.experience}</EuiFlexItem>
            <EuiFlexItem grow={false}>
              <MobileRatingInfo />
            </EuiFlexItem>
          </EuiFlexGroup>
        ),
        ...ratingColumnPreset<MobileSessionSummary>(),
        render: (experience: ExperienceRating) => {
          const { color, label } = EXPERIENCE_RATING_BADGES[experience];
          return (
            <EuiHealth
              color={color}
              data-test-subj={`digitalExperienceMobileSessionExperience-${experience}`}
            >
              {label}
            </EuiHealth>
          );
        },
      },
      duration: {
        field: 'durationMs',
        name: COLUMN_LABELS.duration,
        sortable: true,
        align: RIGHT_ALIGNMENT,
        width: '96px',
        render: (durationMs: number) => formatSessionDuration(durationMs),
      },
      screens: {
        field: 'screenViewCount',
        name: COLUMN_LABELS.screens,
        sortable: true,
        align: RIGHT_ALIGNMENT,
        width: '90px',
        render: (count: number, session: MobileSessionSummary) => {
          if (count === 0 && session.screenNames.length === 0) {
            return session.platform === 'android' ? (
              <EuiToolTip
                content={i18n.translate(
                  'xpack.digitalExperience.mobileSessions.table.androidNoScreensHint',
                  {
                    defaultMessage:
                      'EDOT Android does not record screen view spans automatically unless instrumented.',
                  }
                )}
              >
                <span tabIndex={0}>
                  <EmptyCellValue />
                </span>
              </EuiToolTip>
            ) : (
              <EmptyCellValue />
            );
          }
          const display = formatters.formatNumber(count || session.screenNames.length);
          return session.screenNames.length > 0 ? (
            <EuiToolTip content={session.screenNames.slice(0, 8).join(', ')}>
              <span tabIndex={0}>{display}</span>
            </EuiToolTip>
          ) : (
            display
          );
        },
      },
      crashes: {
        field: 'crashCount',
        name: COLUMN_LABELS.crashes,
        sortable: true,
        align: RIGHT_ALIGNMENT,
        width: '88px',
        render: (count: number) =>
          count > 0 ? formatters.formatNumber(count) : <EmptyCellValue />,
      },
      freezes: {
        name: COLUMN_LABELS.freezes,
        align: RIGHT_ALIGNMENT,
        width: '104px',
        render: (session: MobileSessionSummary) => {
          const totalFreezes = session.anrCount + session.hangCount;
          return totalFreezes > 0 ? formatters.formatNumber(totalFreezes) : <EmptyCellValue />;
        },
      },
      errors: {
        field: 'exceptionCount',
        name: COLUMN_LABELS.errors,
        description: i18n.translate(
          'xpack.digitalExperience.mobileSessions.table.errorsColumnDescription',
          { defaultMessage: 'Exceptions the session reported, crashes included' }
        ),
        sortable: true,
        align: RIGHT_ALIGNMENT,
        width: '84px',
        render: (count: number) =>
          count > 0 ? formatters.formatNumber(count) : <EmptyCellValue />,
      },
      failedRequests: {
        field: 'failedRequestCount',
        name: COLUMN_LABELS.failedRequests,
        sortable: true,
        align: RIGHT_ALIGNMENT,
        width: '124px',
        render: (count: number) =>
          count > 0 ? formatters.formatNumber(count) : <EmptyCellValue />,
      },
      requests: {
        field: 'httpRequestCount',
        name: COLUMN_LABELS.requests,
        align: RIGHT_ALIGNMENT,
        width: '112px',
        render: (count: number) =>
          count > 0 ? formatters.formatNumber(count) : <EmptyCellValue />,
      },
      taps: {
        field: 'tapCount',
        name: COLUMN_LABELS.taps,
        align: RIGHT_ALIGNMENT,
        width: '72px',
        render: (count: number) =>
          count > 0 ? formatters.formatNumber(count) : <EmptyCellValue />,
      },
      appStart: {
        name: COLUMN_LABELS.appStart,
        align: RIGHT_ALIGNMENT,
        width: '112px',
        render: (session: MobileSessionSummary) => formatAppStart(session) ?? <EmptyCellValue />,
      },
      environment: {
        field: 'environment',
        name: COLUMN_LABELS.environment,
        width: '120px',
        render: (value: string | null) => value ?? <EmptyCellValue />,
      },
      release: {
        field: 'release',
        name: COLUMN_LABELS.release,
        width: '110px',
        render: (value: string | null) => value ?? <EmptyCellValue />,
      },
      device: {
        field: 'deviceModel',
        name: COLUMN_LABELS.device,
        width: '130px',
        render: (value: string | null) => value ?? <EmptyCellValue />,
      },
      network: {
        field: 'connectionType',
        name: COLUMN_LABELS.network,
        width: '100px',
        render: (value: string | null) => value ?? <EmptyCellValue />,
      },
      location: {
        name: COLUMN_LABELS.location,
        width: '140px',
        render: (session: MobileSessionSummary) => locationOf(session) ?? <EmptyCellValue />,
      },
      installationId: {
        field: 'installationId',
        name: COLUMN_LABELS.installationId,
        width: '140px',
        render: (value: string | null) =>
          value ? <TruncatedCode value={value} /> : <EmptyCellValue />,
      },
      sessionId: {
        field: 'sessionId',
        name: COLUMN_LABELS.sessionId,
        width: '160px',
        render: (value: string) => <TruncatedCode value={value} />,
      },
      endTime: {
        field: 'endTime',
        name: COLUMN_LABELS.endTime,
        width: '150px',
        render: (value: string) => formatStartTime(Date.parse(value), formatters.timeZone),
      },
      events: {
        field: 'eventCount',
        name: COLUMN_LABELS.events,
        align: RIGHT_ALIGNMENT,
        width: '80px',
        render: (count: number) => formatters.formatNumber(count),
      },
    };

    const fixedColumns: Array<EuiBasicTableColumn<MobileSessionSummary>> = [
      {
        field: 'startTime',
        name: i18n.translate('xpack.digitalExperience.mobileSessions.table.startedColumn', {
          defaultMessage: 'Started',
        }),
        sortable: true,
        width: '190px',
        render: (startTime: string, session: MobileSessionSummary) => (
          <div>
            <EuiLink
              href={sessionHref(session)}
              onClick={(event: MouseEvent) => {
                if (!event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) {
                  event.preventDefault();
                  onNavigate(session);
                }
              }}
              data-test-subj={`digitalExperienceMobileSessionLink-${session.sessionId}`}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSION,
                element: MOBILE_SESSIONS_EBT_ELEMENTS.SESSION_LINK,
              })}
            >
              {formatStartTime(Date.parse(startTime), formatters.timeZone)}
            </EuiLink>
            <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  <code>{shortSessionId(session.sessionId)}</code>
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <SessionIdCopy sessionId={session.sessionId} />
              </EuiFlexItem>
              {session.cluster && (
                <EuiFlexItem grow={false}>
                  <EuiBadge color="hollow">{session.cluster}</EuiBadge>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          </div>
        ),
      },
      {
        name: i18n.translate('xpack.digitalExperience.mobileSessions.table.userColumn', {
          defaultMessage: 'User / Install',
        }),
        width: '160px',
        render: (session: MobileSessionSummary) => {
          if (session.user) {
            return (
              <span className="eui-textTruncate" title={session.user}>
                {session.user}
              </span>
            );
          }
          if (session.installationId) {
            return (
              <EuiToolTip
                content={i18n.translate(
                  'xpack.digitalExperience.mobileSessions.table.installIdTooltip',
                  {
                    defaultMessage: 'Installation ID: {id}',
                    values: { id: session.installationId },
                  }
                )}
              >
                <EuiText size="xs" color="subdued" tabIndex={0}>
                  <code>{shortSessionId(session.installationId)}</code>
                </EuiText>
              </EuiToolTip>
            );
          }
          return (
            <EuiText size="xs" color="subdued">
              {ANONYMOUS_USER}
            </EuiText>
          );
        },
      },
      {
        name: i18n.translate('xpack.digitalExperience.mobileSessions.table.appDeviceColumn', {
          defaultMessage: 'App & device',
        }),
        width: '240px',
        render: (session: MobileSessionSummary) => <MobileAppDeviceCell session={session} />,
      },
    ];

    return [
      ...fixedColumns,
      ...MOBILE_SESSIONS_OPTIONAL_COLUMNS.filter(({ id }) => isVisible(id)).map(
        ({ id }) => optionalMap[id]
      ),
    ];
  }, [visibleColumns, formatters, sessionHref, onNavigate]);

  const handleTableChange = ({ page, sort }: CriteriaWithPagination<MobileSessionSummary>) => {
    if (sort) {
      const nextSortField = SORT_FIELDS[sort.field as SortableColumn];
      if (
        nextSortField &&
        (nextSortField !== state.sortField || sort.direction !== state.sortDirection)
      ) {
        onSortChange(nextSortField, sort.direction);
        return;
      }
    }
    if (page) {
      if (page.size !== state.perPage) {
        onPerPageChange(page.size);
      } else if (page.index !== state.page) {
        onPageChange(page.index);
      }
    }
  };

  return (
    <div data-test-subj="digitalExperienceMobileSessionsTable">
      <EuiFlexGroup
        alignItems="center"
        justifyContent="spaceBetween"
        gutterSize="s"
        responsive={false}
      >
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {total > MAX_LISTED_SESSIONS
              ? i18n.translate('xpack.digitalExperience.mobileSessions.table.cappedCount', {
                  defaultMessage: 'Showing first {max} of {total} matching sessions',
                  values: {
                    max: formatters.formatNumber(MAX_LISTED_SESSIONS),
                    total: formatters.formatNumber(total),
                  },
                })
              : i18n.translate('xpack.digitalExperience.mobileSessions.table.totalCount', {
                  defaultMessage: '{total, plural, one {# session} other {# sessions}}',
                  values: { total },
                })}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <ColumnSelector
            columns={MOBILE_SESSIONS_OPTIONAL_COLUMNS}
            visibleColumns={visibleColumns}
            onChange={setVisibleColumns}
          />
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiBasicTable
        tableCaption={i18n.translate('xpack.digitalExperience.mobileSessions.table.caption', {
          defaultMessage: 'Mobile sessions',
        })}
        tableLayout="auto"
        items={sessions}
        columns={columns}
        loading={isLoading}
        rowProps={(session) => ({
          css: { cursor: 'pointer' },
          onClick: (event: MouseEvent) => {
            if (shouldSkipRowClick(event)) return;
            if (event.metaKey || event.ctrlKey || event.shiftKey) {
              window.open(sessionHref(session), '_blank', 'noopener,noreferrer');
              return;
            }
            onNavigate(session);
          },
          'data-test-subj': `digitalExperienceMobileSessionRow-${session.sessionId}`,
        })}
        sorting={{
          sort: {
            field: columnOfSortField(state.sortField),
            direction: state.sortDirection,
          },
        }}
        pagination={{
          pageIndex: state.page,
          pageSize: state.perPage,
          totalItemCount: Math.min(total, MAX_LISTED_SESSIONS),
          pageSizeOptions: SESSIONS_PAGE_SIZES,
        }}
        onChange={handleTableChange}
      />
    </div>
  );
}
