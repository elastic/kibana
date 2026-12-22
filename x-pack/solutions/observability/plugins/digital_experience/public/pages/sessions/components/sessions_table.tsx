/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import {
  CENTER_ALIGNMENT,
  EuiBadge,
  EuiBasicTable,
  EuiButtonIcon,
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiIcon,
  EuiLink,
  EuiText,
  EuiTextColor,
  EuiToolTip,
  RIGHT_ALIGNMENT,
  useEuiTheme,
} from '@elastic/eui';
import type {
  CriteriaWithPagination,
  EuiBasicTableColumn,
  EuiTableFieldDataColumnType,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import type { ApdexThreshold } from '../../../../common/apdex';
import type { CoreWebVital } from '../../../../common/core_web_vitals';
import type { ExperienceRating } from '../../../../common/experience_rating';
import { WebRatingInfo } from '../../../components/experience_info';
import { ratingColumnPreset } from '../../../utils/column_presets';
import { EXPERIENCE_LABEL, EXPERIENCE_RATING_BADGES } from '../../../utils/experience_ratings';
import type { SessionSortField, SessionSummary } from '../../../../common/sessions';
import { WebVitalBadge } from '../../../components/web_vital_badges';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import type { Formatters } from '../../../hooks/use_formatters';
import { TruncatedCode } from '../../../components/truncated_code';
import { ANONYMOUS_USER, DEVICE_LABEL } from '../../../labels';
import { ColumnSelector } from '../../../components/column_selector';
import { locationOf, shortSessionId } from '../../../utils/describe_session';
import { formatStartTime } from '../../../utils/format_start_time';
import { formatSessionDuration } from '../../../utils/format_session_duration';
import type { SessionDetailFocus } from '../../../utils/session_detail_focus';
import { ReplayDurationButton } from './replay_duration_button';
import type { SessionsListState } from '../hooks/use_sessions_list_query';
import { SESSIONS_PAGE_SIZES } from '../../../utils/sessions_list_query';
import { VITAL_LABELS } from '../../../utils/web_vitals';
import { JourneyDetails, JourneyTrail, journeyStepsOf } from './journey_trail';
import { SessionClient } from './session_client';

/** Elasticsearch `index.max_result_window` default: the list pages no further. */
export const MAX_LISTED_SESSIONS = 10_000;

/** The list API's sort field of each sortable column. */
const SORT_FIELDS = {
  startTime: 'start_time',
  durationMs: 'duration_ms',
  pageViewCount: 'page_view_count',
  clickCount: 'click_count',
  jsErrorCount: 'js_error_count',
  failedRequestCount: 'http_failed_request_count',
  frustration: 'frustration_count',
} as const satisfies Partial<Record<keyof SessionSummary, SessionSortField>>;

type SortableColumn = keyof typeof SORT_FIELDS;

const columnOfSortField = (field: SessionSortField): SortableColumn =>
  (Object.keys(SORT_FIELDS) as SortableColumn[]).find((column) => SORT_FIELDS[column] === field) ??
  'startTime';

const VITAL_COLUMNS = ['lcp', 'inp', 'cls'] as const satisfies readonly CoreWebVital[];

export type SessionsOptionalColumnId =
  | 'duration'
  | 'experience'
  | 'issues'
  | 'pages'
  | 'clicks'
  | 'jsErrors'
  | 'failedRequests'
  | 'frustration'
  | 'environment'
  | 'release'
  | 'location'
  | 'entryPage'
  | 'exitPage'
  | 'device'
  | 'sessionId'
  | 'endTime'
  | 'events'
  | 'bounced'
  | 'replay'
  | (typeof VITAL_COLUMNS)[number];

const JOURNEY_LABEL = i18n.translate('xpack.digitalExperience.sessions.table.journeyColumn', {
  defaultMessage: 'Journey',
});

const COLUMN_LABELS: Record<SessionsOptionalColumnId, string> = {
  duration: i18n.translate('xpack.digitalExperience.sessions.table.durationColumn', {
    defaultMessage: 'Time',
  }),
  experience: EXPERIENCE_LABEL,
  issues: i18n.translate('xpack.digitalExperience.sessions.table.issuesColumn', {
    defaultMessage: 'Issues',
  }),
  // Page views, not page loads: in-app navigations count too.
  pages: i18n.translate('xpack.digitalExperience.sessions.table.pageViewsColumn', {
    defaultMessage: 'Page views',
  }),
  clicks: i18n.translate('xpack.digitalExperience.sessions.table.clicksColumn', {
    defaultMessage: 'Clicks',
  }),
  jsErrors: i18n.translate('xpack.digitalExperience.sessions.table.jsErrorsColumn', {
    defaultMessage: 'JS errors',
  }),
  failedRequests: i18n.translate('xpack.digitalExperience.sessions.table.failedRequestsColumn', {
    defaultMessage: 'Failed requests',
  }),
  frustration: i18n.translate('xpack.digitalExperience.sessions.table.frustrationColumn', {
    defaultMessage: 'Frustration',
  }),
  environment: i18n.translate('xpack.digitalExperience.sessions.table.environmentColumn', {
    defaultMessage: 'Environment',
  }),
  release: i18n.translate('xpack.digitalExperience.sessions.table.releaseColumn', {
    defaultMessage: 'Release',
  }),
  location: i18n.translate('xpack.digitalExperience.sessions.table.locationColumn', {
    defaultMessage: 'Country',
  }),
  entryPage: i18n.translate('xpack.digitalExperience.sessions.table.entryPageColumn', {
    defaultMessage: 'Entry page',
  }),
  exitPage: i18n.translate('xpack.digitalExperience.sessions.table.exitPageColumn', {
    defaultMessage: 'Exit page',
  }),
  device: DEVICE_LABEL,
  sessionId: i18n.translate('xpack.digitalExperience.sessions.table.sessionIdColumn', {
    defaultMessage: 'Session ID',
  }),
  endTime: i18n.translate('xpack.digitalExperience.sessions.table.endTimeColumn', {
    defaultMessage: 'Last activity',
  }),
  events: i18n.translate('xpack.digitalExperience.sessions.table.eventsColumn', {
    defaultMessage: 'Events',
  }),
  bounced: i18n.translate('xpack.digitalExperience.sessions.table.bouncedColumn', {
    defaultMessage: 'Bounced',
  }),
  replay: i18n.translate('xpack.digitalExperience.sessions.table.replayColumn', {
    defaultMessage: 'Replay',
  }),
  lcp: VITAL_LABELS.lcp,
  inp: VITAL_LABELS.inp,
  cls: VITAL_LABELS.cls,
};

/** The columns that always show: when it started, who it was, and where they went. */
const FIXED_COLUMN_COUNT = 3;

/** The columns the user can show or hide, in display order. */
export const SESSIONS_OPTIONAL_COLUMNS: ReadonlyArray<{
  id: SessionsOptionalColumnId;
  label: string;
}> = (
  [
    'duration',
    'experience',
    'issues',
    'replay',
    'pages',
    'clicks',
    'jsErrors',
    'failedRequests',
    'frustration',
    'environment',
    'release',
    'location',
    'entryPage',
    'exitPage',
    'device',
    'sessionId',
    'endTime',
    'events',
    'bounced',
    ...VITAL_COLUMNS,
  ] as const
).map((id) => ({ id, label: COLUMN_LABELS[id] }));

export const SESSIONS_OPTIONAL_COLUMN_IDS = SESSIONS_OPTIONAL_COLUMNS.map(({ id }) => id);

export const SESSIONS_HIDDEN_BY_DEFAULT: readonly SessionsOptionalColumnId[] = [
  'pages',
  'clicks',
  'jsErrors',
  'failedRequests',
  'frustration',
  'environment',
  'release',
  'location',
  'entryPage',
  'exitPage',
  'device',
  'sessionId',
  'endTime',
  'events',
  'bounced',
  ...VITAL_COLUMNS,
];

const YES = i18n.translate('xpack.digitalExperience.sessions.table.yesValue', {
  defaultMessage: 'Yes',
});
const NO = i18n.translate('xpack.digitalExperience.sessions.table.noValue', {
  defaultMessage: 'No',
});

const renderPage = (page: string | null) =>
  page ? <TruncatedCode value={page} /> : <EmptyCellValue />;

const renderText = (text: string | null) =>
  text ? (
    <span className="eui-textTruncate" title={text}>
      {text}
    </span>
  ) : (
    <EmptyCellValue />
  );

/** Right-aligned like APM's lists, on one line so the table scrolls rather than wraps. */
const numberColumn = (
  width = '6em'
): Pick<
  EuiTableFieldDataColumnType<SessionSummary>,
  'align' | 'width' | 'minWidth' | 'className'
> => ({
  align: RIGHT_ALIGNMENT,
  width,
  minWidth: width,
  className: 'eui-textNoWrap',
});

/** A Core Web Vital of the session, colored by its rating. */
const vitalColumn = (
  vital: (typeof VITAL_COLUMNS)[number]
): EuiTableFieldDataColumnType<SessionSummary> => ({
  field: `webVitals.${vital}`,
  name: COLUMN_LABELS[vital],
  ...numberColumn('7em'),
  render: (value: number | null) =>
    value === null ? (
      <EmptyCellValue />
    ) : (
      <WebVitalBadge vital={vital} value={value} showLabel={false} />
    ),
});

const ICON_SIZE_PX = 14;

/** A count of one kind of issue, on the icon that stands for it. */
function IssueCount({
  icon,
  color,
  count,
  label,
  testSubj,
  formatNumber,
}: {
  icon: string;
  color: 'danger' | 'warning';
  count: number;
  label: string;
  testSubj: string;
  formatNumber: Formatters['formatNumber'];
}) {
  return (
    <EuiToolTip content={label}>
      <span
        tabIndex={0}
        aria-label={`${label}: ${count}`}
        data-test-subj={testSubj}
        css={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}
      >
        <EuiIcon
          type={icon}
          color={color}
          size="s"
          css={{ inlineSize: ICON_SIZE_PX }}
          aria-hidden
        />
        <EuiTextColor color={color}>{formatNumber(count)}</EuiTextColor>
      </span>
    </EuiToolTip>
  );
}

const ISSUE_LABELS = {
  jsErrors: i18n.translate('xpack.digitalExperience.sessions.table.jsErrorsIssueLabel', {
    defaultMessage: 'JS errors',
  }),
  failedRequests: i18n.translate(
    'xpack.digitalExperience.sessions.table.failedRequestsIssueLabel',
    {
      defaultMessage: 'Failed requests',
    }
  ),
  frustration: i18n.translate('xpack.digitalExperience.sessions.table.frustrationIssueLabel', {
    defaultMessage: 'Frustrated clicks',
  }),
};

/** The first characters of the session id, which copies the whole id. */
function SessionIdCopy({ sessionId }: { sessionId: string }) {
  const { euiTheme } = useEuiTheme();
  const copyLabel = i18n.translate('xpack.digitalExperience.sessions.table.copySessionId', {
    defaultMessage: 'Copy session ID {sessionId}',
    values: { sessionId },
  });
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiText
          size="xs"
          color="subdued"
          title={sessionId}
          css={{ fontFamily: euiTheme.font.familyCode }}
        >
          {shortSessionId(sessionId)}
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiCopy textToCopy={sessionId}>
          {(copy) => (
            <EuiButtonIcon
              size="xs"
              color="text"
              iconType="copy"
              aria-label={copyLabel}
              data-test-subj="digitalExperienceSessionCopyId"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.COPY_SESSION_ID,
                element: SESSIONS_EBT_ELEMENTS.COPY_SESSION_ID,
              })}
              onClick={copy}
            />
          )}
        </EuiCopy>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

/** Whether a click on a row went to a link, button or field in it, which keeps the row shut. */
export const shouldSkipRowClick = (event: MouseEvent<Element>): boolean =>
  event.target instanceof Element &&
  event.target.closest('a, button, input, [role="button"]') !== null;

const sessionRowId = ({ sessionId }: SessionSummary) => `session-${sessionId}`;

export function SessionsTable({
  sessions,
  total,
  state,
  isLoading,
  noItemsMessage,
  formatters: { formatDate, formatNumber, timeZone },
  apdexThreshold,
  sessionHref,
  onOpenSession,
  visibleColumns,
  onVisibleColumnsChange,
  onChange,
}: {
  sessions: SessionSummary[];
  total: number;
  state: SessionsListState;
  isLoading: boolean;
  noItemsMessage: ReactNode;
  formatters: Formatters;
  /** The application's T, which the web rating rule shown in the Experience header uses. */
  apdexThreshold?: ApdexThreshold;
  sessionHref: (sessionId: string, focus?: SessionDetailFocus) => string;
  /** Opens a session's page, as a click on its row does. */
  onOpenSession: (href: string) => void;
  visibleColumns: ReadonlySet<SessionsOptionalColumnId>;
  onVisibleColumnsChange: (columns: SessionsOptionalColumnId[]) => void;
  onChange: (patch: {
    sortField?: string;
    sortDirection?: string;
    page?: string;
    perPage?: string;
  }) => void;
}) {
  const { euiTheme } = useEuiTheme();
  // Held here: the header cell of the selector remounts as columns come and go.
  const [isSelectorOpen, setIsSelectorOpen] = useState(false);
  const [expandedJourney, setExpandedJourney] = useState<string>();
  const expandedSession = sessions.find(({ sessionId }) => sessionId === expandedJourney);

  const apdexThresholdMs = apdexThreshold?.thresholdMs;
  const columns = useMemo<Array<EuiBasicTableColumn<SessionSummary>>>(() => {
    const fixedColumns: Array<EuiBasicTableColumn<SessionSummary>> = [
      {
        field: 'startTime',
        name: i18n.translate('xpack.digitalExperience.sessions.table.startTimeColumn', {
          defaultMessage: 'Started',
        }),
        sortable: true,
        width: '12em',
        className: 'eui-textNoWrap',
        render: (startTime: string, { sessionId }: SessionSummary) => (
          <div>
            <EuiToolTip content={formatDate(startTime)} position="top">
              <EuiLink
                color="text"
                data-test-subj="digitalExperienceSessionLink"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSION,
                  element: SESSIONS_EBT_ELEMENTS.SESSION_LINK,
                })}
                href={sessionHref(sessionId)}
              >
                {formatStartTime(startTime, timeZone)}
              </EuiLink>
            </EuiToolTip>
            {!visibleColumns.has('sessionId') && <SessionIdCopy sessionId={sessionId} />}
          </div>
        ),
      },
      {
        field: 'user',
        name: i18n.translate('xpack.digitalExperience.sessions.table.whoColumn', {
          defaultMessage: 'Who',
        }),
        width: '16.5em',
        minWidth: '14em',
        render: (user: string | null, session: SessionSummary) => (
          <div css={{ width: '100%', contain: 'inline-size' }}>
            <EuiText
              size="s"
              className="eui-textTruncate"
              title={user ?? undefined}
              css={user ? { fontWeight: euiTheme.font.weight.semiBold } : undefined}
            >
              {user ?? <EuiTextColor color="subdued">{ANONYMOUS_USER}</EuiTextColor>}
            </EuiText>
            <SessionClient session={session} />
          </div>
        ),
      },
      {
        field: 'journey',
        name: JOURNEY_LABEL,
        isExpander: true,
        width: '28.5em',
        minWidth: '14em',
        render: (_journey: string[], session: SessionSummary) => (
          // Long paths must not change the column's intrinsic width.
          <div css={{ width: '100%', contain: 'inline-size' }}>
            <JourneyTrail
              steps={journeyStepsOf(session)}
              expanded={expandedJourney === session.sessionId}
              onToggle={() =>
                setExpandedJourney(
                  expandedJourney === session.sessionId ? undefined : session.sessionId
                )
              }
            />
          </div>
        ),
      },
    ];

    const renderCount = (count: number) => formatNumber(count);
    const renderProblemCount = (testSubj: string) => (count: number) =>
      count > 0 ? (
        <EuiBadge color="danger" data-test-subj={testSubj}>
          {formatNumber(count)}
        </EuiBadge>
      ) : (
        formatNumber(count)
      );
    const renderFrustrationCount = renderProblemCount('digitalExperienceSessionFrustration');
    const hasOwnColumn = {
      jsErrors: visibleColumns.has('jsErrors'),
      failedRequests: visibleColumns.has('failedRequests'),
      frustration: visibleColumns.has('frustration'),
    };
    const optionalColumns: Record<SessionsOptionalColumnId, EuiBasicTableColumn<SessionSummary>> = {
      duration: {
        field: 'durationMs',
        name: COLUMN_LABELS.duration,
        sortable: true,
        ...numberColumn('7em'),
        render: (durationMs: number) => formatSessionDuration(durationMs),
      },
      experience: {
        field: 'experience',
        name: (
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
            <EuiFlexItem grow={false}>{COLUMN_LABELS.experience}</EuiFlexItem>
            {apdexThresholdMs !== undefined && (
              <EuiFlexItem grow={false}>
                <WebRatingInfo thresholdMs={apdexThresholdMs} />
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        ),
        ...ratingColumnPreset<SessionSummary>(),
        render: (experience: ExperienceRating) => {
          const { color, label } = EXPERIENCE_RATING_BADGES[experience];
          return (
            <EuiHealth
              color={color}
              data-test-subj={`digitalExperienceSessionExperience-${experience}`}
            >
              {label}
            </EuiHealth>
          );
        },
      },
      issues: {
        name: <span css={{ paddingInlineStart: euiTheme.size.s }}>{COLUMN_LABELS.issues}</span>,
        width: '10em',
        className: 'eui-textNoWrap',
        render: (session: SessionSummary) => {
          const { jsErrorCount, failedRequestCount, frustration } = session;
          if (
            (!jsErrorCount || hasOwnColumn.jsErrors) &&
            (!failedRequestCount || hasOwnColumn.failedRequests) &&
            (!frustration.total || hasOwnColumn.frustration)
          ) {
            return (
              <span css={{ paddingInlineStart: euiTheme.size.s }}>
                <EmptyCellValue />
              </span>
            );
          }
          return (
            <EuiFlexGroup
              css={{ paddingInlineStart: euiTheme.size.s }}
              gutterSize="s"
              alignItems="center"
              responsive={false}
              wrap={false}
            >
              {jsErrorCount > 0 && !hasOwnColumn.jsErrors && (
                <EuiFlexItem grow={false}>
                  <IssueCount
                    icon="bug"
                    color="danger"
                    count={jsErrorCount}
                    label={ISSUE_LABELS.jsErrors}
                    testSubj="digitalExperienceSessionJsErrors"
                    formatNumber={formatNumber}
                  />
                </EuiFlexItem>
              )}
              {failedRequestCount > 0 && !hasOwnColumn.failedRequests && (
                <EuiFlexItem grow={false}>
                  <IssueCount
                    icon="warning"
                    color="warning"
                    count={failedRequestCount}
                    label={ISSUE_LABELS.failedRequests}
                    testSubj="digitalExperienceSessionFailedRequests"
                    formatNumber={formatNumber}
                  />
                </EuiFlexItem>
              )}
              {frustration.total > 0 && !hasOwnColumn.frustration && (
                <EuiFlexItem grow={false}>
                  <IssueCount
                    icon="faceSad"
                    color="danger"
                    count={frustration.total}
                    label={i18n.translate(
                      'xpack.digitalExperience.sessions.table.frustrationBreakdown',
                      {
                        defaultMessage: '{rage} rage, {dead} dead, {error} error clicks',
                        values: {
                          rage: formatNumber(frustration.rageClicks),
                          dead: formatNumber(frustration.deadClicks),
                          error: formatNumber(frustration.errorClicks),
                        },
                      }
                    )}
                    testSubj="digitalExperienceSessionFrustration"
                    formatNumber={formatNumber}
                  />
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          );
        },
      },
      pages: {
        field: 'pageViewCount',
        name: COLUMN_LABELS.pages,
        nameTooltip: {
          content: i18n.translate('xpack.digitalExperience.sessions.table.pageViewsTooltip', {
            defaultMessage:
              'Page loads and in-app navigations. The applications list counts page loads only.',
          }),
        },
        sortable: true,
        ...numberColumn(),
        render: renderCount,
      },
      clicks: {
        field: 'clickCount',
        name: COLUMN_LABELS.clicks,
        sortable: true,
        ...numberColumn(),
        render: renderCount,
      },
      jsErrors: {
        field: 'jsErrorCount',
        name: COLUMN_LABELS.jsErrors,
        sortable: true,
        ...numberColumn(),
        render: renderProblemCount('digitalExperienceSessionJsErrors'),
      },
      failedRequests: {
        field: 'failedRequestCount',
        name: COLUMN_LABELS.failedRequests,
        sortable: true,
        ...numberColumn(),
        render: renderProblemCount('digitalExperienceSessionFailedRequests'),
      },
      frustration: {
        field: 'frustration',
        name: COLUMN_LABELS.frustration,
        sortable: true,
        ...numberColumn(),
        render: ({ total: frustratedClicks }: SessionSummary['frustration']) =>
          renderFrustrationCount(frustratedClicks),
      },
      environment: {
        field: 'environment',
        name: COLUMN_LABELS.environment,
        width: '9em',
        render: renderText,
      },
      release: {
        field: 'release',
        name: COLUMN_LABELS.release,
        width: '8em',
        render: renderText,
      },
      location: {
        field: 'geo',
        name: COLUMN_LABELS.location,
        width: '10em',
        render: (_geo: SessionSummary['geo'], session: SessionSummary) =>
          renderText(locationOf(session)),
      },
      entryPage: {
        field: 'entryPage',
        name: COLUMN_LABELS.entryPage,
        width: '12em',
        render: renderPage,
      },
      exitPage: {
        field: 'exitPage',
        name: COLUMN_LABELS.exitPage,
        width: '12em',
        render: renderPage,
      },
      device: {
        field: 'userAgent',
        name: COLUMN_LABELS.device,
        width: '8em',
        render: ({ device }: SessionSummary['userAgent']) => renderText(device),
      },
      sessionId: {
        field: 'sessionId',
        name: COLUMN_LABELS.sessionId,
        width: '12em',
        render: (sessionId: string) => <SessionIdCopy sessionId={sessionId} />,
      },
      endTime: {
        field: 'endTime',
        name: COLUMN_LABELS.endTime,
        width: '10em',
        className: 'eui-textNoWrap',
        render: (endTime: string) => formatStartTime(endTime, timeZone),
      },
      events: {
        field: 'eventCount',
        name: COLUMN_LABELS.events,
        ...numberColumn(),
        render: renderCount,
      },
      bounced: {
        field: 'bounced',
        name: COLUMN_LABELS.bounced,
        width: '6em',
        render: (bounced: boolean) => (bounced ? YES : NO),
      },
      replay: {
        field: 'hasReplay',
        name: COLUMN_LABELS.replay,
        width: '5em',
        align: CENTER_ALIGNMENT,
        render: (hasReplay: boolean | null, session: SessionSummary) => {
          if (!hasReplay) {
            return hasReplay === null ? (
              <EmptyCellValue />
            ) : (
              <EuiTextColor color="subdued">{NO}</EuiTextColor>
            );
          }
          return (
            <ReplayDurationButton
              serviceName={session.serviceName}
              sessionId={session.sessionId}
              cluster={session.cluster}
              duration={formatSessionDuration(session.durationMs)}
              href={sessionHref(session.sessionId, 'replay')}
              iconOnly
            />
          );
        },
      },
      lcp: vitalColumn('lcp'),
      inp: vitalColumn('inp'),
      cls: vitalColumn('cls'),
    };

    return [
      ...fixedColumns,
      ...SESSIONS_OPTIONAL_COLUMN_IDS.filter((id) => visibleColumns.has(id)).map(
        (id) => optionalColumns[id]
      ),
      {
        // The selector sits in the last header cell, out of the filter bar.
        name: (
          <ColumnSelector
            variant="icon"
            columns={SESSIONS_OPTIONAL_COLUMNS}
            totalColumns={FIXED_COLUMN_COUNT + SESSIONS_OPTIONAL_COLUMNS.length}
            visibleColumns={visibleColumns}
            onChange={onVisibleColumnsChange}
            isOpen={isSelectorOpen}
            onOpenChange={setIsSelectorOpen}
            ebtElement={SESSIONS_EBT_ELEMENTS.COLUMN_SELECTOR}
          />
        ),
        width: '3em',
        align: RIGHT_ALIGNMENT,
        render: () => null,
      },
    ];
  }, [
    formatDate,
    formatNumber,
    timeZone,
    sessionHref,
    apdexThresholdMs,
    visibleColumns,
    onVisibleColumnsChange,
    isSelectorOpen,
    expandedJourney,
    euiTheme.font.weight.semiBold,
    euiTheme.size.s,
  ]);

  const onTableChange = ({ page, sort }: CriteriaWithPagination<SessionSummary>) => {
    const sortField = sort ? SORT_FIELDS[sort.field as SortableColumn] : undefined;
    if (sortField && (sortField !== state.sortField || sort?.direction !== state.sortDirection)) {
      onChange({ sortField, sortDirection: sort?.direction });
      return;
    }
    if (page.size !== state.perPage) {
      onChange({ perPage: String(page.size) });
      return;
    }
    if (page.index !== state.page) {
      // The first page is the default, so it leaves the URL.
      onChange({ page: page.index > 0 ? String(page.index) : undefined });
    }
  };

  const openSession = (event: MouseEvent<HTMLElement>, sessionId: string) => {
    if (shouldSkipRowClick(event)) {
      return;
    }
    const href = sessionHref(sessionId);
    if (event.metaKey || event.ctrlKey || event.shiftKey) {
      window.open(href, '_blank', 'noopener');
      return;
    }
    onOpenSession(href);
  };

  return (
    <EuiBasicTable<SessionSummary>
      data-test-subj="digitalExperienceSessionsTable"
      tableCaption={i18n.translate('xpack.digitalExperience.sessions.table.caption', {
        defaultMessage: 'Sessions',
      })}
      items={sessions}
      itemId={sessionRowId}
      itemIdToExpandedRowMap={
        expandedSession
          ? {
              [sessionRowId(expandedSession)]: (
                <JourneyDetails steps={journeyStepsOf(expandedSession)} />
              ),
            }
          : undefined
      }
      columns={columns}
      compressed
      tableLayout="auto"
      scrollableInline
      stickyScrollbar
      loading={isLoading}
      noItemsMessage={noItemsMessage}
      sorting={{
        sort: { field: columnOfSortField(state.sortField), direction: state.sortDirection },
      }}
      pagination={{
        pageIndex: state.page,
        pageSize: state.perPage,
        pageSizeOptions: [...SESSIONS_PAGE_SIZES],
        totalItemCount: Math.min(total, MAX_LISTED_SESSIONS),
      }}
      onChange={onTableChange}
      rowProps={({ sessionId }) => ({
        'data-test-subj': `digitalExperienceSessionRow-${sessionId}`,
        onClick: (event: MouseEvent<HTMLElement>) => openSession(event, sessionId),
        css: { cursor: 'pointer' },
      })}
    />
  );
}
