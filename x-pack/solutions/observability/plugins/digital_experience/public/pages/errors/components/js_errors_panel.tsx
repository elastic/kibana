/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiInMemoryTable,
  EuiLink,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import { EBT_CLICK_ACTIONS, getEbtProps } from '@kbn/ebt-click';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { ERROR_GROUPS_ROWS } from '../../../../common/top_rows';
import type { OverviewFilters } from '../../../../common/overview_filters';
import type { ApplicationErrorsResponse, JsErrorGroup } from '../../../../common/types/errors';
import { DataPanel } from '../../../components/data_panel';
import { usePageFilterNote, withNote } from '../../../components/page_filter_support';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, ERRORS_EBT_ELEMENTS } from '../../../ebt_constants';
import { useFormatters } from '../../../hooks/use_formatters';
import type { QueryParamState } from '../../../hooks/use_query_param';
import {
  CREATE_ALERT_LABEL,
  LAST_SEEN_LABEL,
  OCCURRENCES_LABEL,
  SESSIONS_LABEL,
  UNKNOWN_ERROR_TYPE_LABEL,
} from '../../../labels';
import { metricColumnPreset, timeColumnPreset } from '../../../utils/column_presets';
import { useCreateAlert } from '../../alerts/create_alert_context';
import { CreateAlertIconButton } from '../../alerts/create_alert_icon_button';
import { ErrorHistogram } from './error_histogram';
import { ErrorChange } from './error_change';
import { errorLocation } from './error_location';
import { JsErrorFlyout } from './js_error_flyout';
import { JsErrorSummaryPanel } from './js_error_summary';

const TITLE = i18n.translate('xpack.digitalExperience.errors.table.title', {
  defaultMessage: 'Error groups',
});

const TOP_TITLE = i18n.translate('xpack.digitalExperience.errors.table.topTitle', {
  defaultMessage: 'Top JS errors',
});

const SUBTITLE = i18n.translate('xpack.digitalExperience.errors.table.subtitle', {
  defaultMessage:
    'Grouped by type and stack trace, whichever build or browser threw them. Open an error to see its latest stack trace.',
});

const sessionSubtitle = (count: number) =>
  i18n.translate('xpack.digitalExperience.errors.table.sessionSubtitle', {
    defaultMessage:
      '{count, plural, one {# exception} other {# exceptions}} in session summaries, before adjusting for sampling. Groups and stack traces come only from available events.',
    values: { count },
  });

const TRUNCATED_SUBTITLE = i18n.translate(
  'xpack.digitalExperience.errors.table.truncatedSubtitle',
  {
    defaultMessage:
      'The {max} most frequent groups, by type and stack trace, whichever build or browser threw them. Narrow the time range or environment to see the others.',
    values: { max: ERROR_GROUPS_ROWS },
  }
);

const PAGE_SIZE = 10;

const OVER_TIME_LABEL = i18n.translate('xpack.digitalExperience.errors.table.overTime', {
  defaultMessage: 'Over time',
});

const ERROR_LABEL = i18n.translate('xpack.digitalExperience.errors.table.error', {
  defaultMessage: 'Error',
});

const CHANGE_LABEL = i18n.translate('xpack.digitalExperience.errors.table.change', {
  defaultMessage: 'Change',
});

const MESSAGE_ONLY = i18n.translate('xpack.digitalExperience.errors.table.messageOnly', {
  defaultMessage: 'Grouped by message',
});

const COMPARISON = i18n.translate('xpack.digitalExperience.errors.table.comparison', {
  defaultMessage: 'Change in occurrences compared with the previous period',
});

const EMPTY_MESSAGE = i18n.translate('xpack.digitalExperience.errors.table.empty', {
  defaultMessage: 'No JS errors in this time range.',
});

const NO_GROUPS_MESSAGE = i18n.translate('xpack.digitalExperience.errors.table.noGroups', {
  defaultMessage: 'No JS error groups in the available events.',
});

const VIEW_ALL_LABEL = i18n.translate('xpack.digitalExperience.errors.table.viewAll', {
  defaultMessage: 'View all errors',
});

const VIEW_GROUPS_LABEL = i18n.translate('xpack.digitalExperience.errors.table.viewGroups', {
  defaultMessage: 'View error groups',
});

interface JsErrorsPanelProps {
  errors: JsErrorGroup[];
  sessionJsErrors?: number;
  isLoading: boolean;
  /** Only the most frequent groups; all of them when left out. */
  maxRows?: number;
  /** The Errors tab, linked from the panel's header. */
  viewAllHref?: string;
  /** Whether less frequent groups were left out; the full list then says so. */
  hasMoreErrors?: boolean;
  /** The time range the groups' histograms cover; without it the table has no histogram column. */
  histogramRange?: ApplicationErrorsResponse['histogramRange'];
  summary?: ApplicationErrorsResponse['summary'];
  selection?: QueryParamState<string | undefined>;
  serviceName?: string;
  environment?: string;
  filters?: OverviewFilters;
  /** The view's KQL query, which the alert of a group applies. */
  kuery?: string;
}

export function JsErrorsPanel(props: JsErrorsPanelProps) {
  const { errors, summary, histogramRange } = props;
  const [highlighted, setHighlighted] = useState<string>();
  return (
    <>
      {summary && histogramRange && (
        <>
          <JsErrorSummaryPanel
            summary={summary}
            range={histogramRange}
            highlightedError={
              highlighted
                ? errors.find(({ fingerprint }) => fingerprint === highlighted)
                : undefined
            }
          />
          <EuiSpacer size="m" />
        </>
      )}
      <JsErrorsTable {...props} setHighlighted={setHighlighted} />
    </>
  );
}

const JsErrorsTable = React.memo(function JsErrorsTable({
  errors,
  sessionJsErrors,
  isLoading,
  maxRows,
  viewAllHref,
  hasMoreErrors = false,
  histogramRange,
  summary,
  selection,
  serviceName,
  environment,
  filters,
  kuery,
  setHighlighted,
}: JsErrorsPanelProps & { setHighlighted: (fingerprint?: string) => void }) {
  const { formatNumber, formatDate, formatKpiPercent } = useFormatters();
  const { canManageRules } = useCreateAlert();
  const pageFilterNote = usePageFilterNote('topErrors');
  // The fingerprint identifies a group across responses, whose latest stack trace changes.
  const [localFingerprint, setLocalFingerprint] = useState<string>();
  const { value: selectedFingerprint, setValue: setSelectedFingerprint } = selection ?? {
    value: localFingerprint,
    setValue: setLocalFingerprint,
  };
  // Looked up in the current errors, so the flyout never shows a stale group.
  const selected =
    selectedFingerprint === undefined
      ? undefined
      : errors.find(({ fingerprint }) => fingerprint === selectedFingerprint);
  useEffect(() => {
    if (localFingerprint !== undefined && !selected && !isLoading) {
      setLocalFingerprint(undefined);
    }
  }, [localFingerprint, selected, isLoading]);
  const isCompact = maxRows !== undefined;
  const items = isCompact ? errors.slice(0, maxRows) : errors;
  const showSessionTotal = isCompact && sessionJsErrors !== undefined;
  const compactSubtitle = showSessionTotal ? sessionSubtitle(sessionJsErrors) : SUBTITLE;

  const columns: Array<EuiBasicTableColumn<JsErrorGroup>> = [
    {
      field: 'type',
      name: ERROR_LABEL,
      render: (type: string | null, error) => {
        const location = isCompact ? undefined : errorLocation(error.stacktrace);
        const label = type ?? UNKNOWN_ERROR_TYPE_LABEL;
        const title = isCompact ? label : error.message?.trim() || location || label;
        const context = !error.stacktrace ? MESSAGE_ONLY : location;
        return (
          <div className="eui-textTruncate" css={{ inlineSize: '100%' }}>
            <EuiLink
              title={title}
              className="eui-textTruncate"
              onClick={() => {
                return setSelectedFingerprint(error.fingerprint);
              }}
              data-test-subj="digitalExperienceError"
              {...getEbtProps({
                action: EBT_CLICK_ACTIONS.VIEW_ERROR,
                element: ERRORS_EBT_ELEMENTS.ERROR,
              })}
            >
              {title}
            </EuiLink>
            {isCompact && error.message && (
              <EuiText size="xs" color="subdued" className="eui-textTruncate" title={error.message}>
                {error.message}
              </EuiText>
            )}
            {!isCompact && title !== label && (
              <>
                <EuiSpacer size="xs" />
                <EuiFlexGroup alignItems="center" responsive={false} gutterSize="s">
                  <EuiFlexItem grow={false} css={{ maxInlineSize: '100%' }}>
                    <EuiBadge color="hollow">{label}</EuiBadge>
                  </EuiFlexItem>
                  {context && title !== context && (
                    <EuiFlexItem css={{ minInlineSize: 0 }}>
                      <EuiText
                        size="xs"
                        color="subdued"
                        className="eui-textTruncate"
                        title={context}
                      >
                        {context}
                      </EuiText>
                    </EuiFlexItem>
                  )}
                </EuiFlexGroup>
              </>
            )}
          </div>
        );
      },
    },
    ...(!isCompact && histogramRange
      ? [
          {
            name: OVER_TIME_LABEL,
            width: '150px',
            render: (error: JsErrorGroup) => (
              <ErrorHistogram
                histogram={error.histogram}
                range={histogramRange}
                errorType={error.type ?? UNKNOWN_ERROR_TYPE_LABEL}
              />
            ),
          },
        ]
      : []),
    {
      field: 'count',
      name: OCCURRENCES_LABEL,
      sortable: !isCompact,
      ...metricColumnPreset<JsErrorGroup>(),
      ...(!isCompact && { width: '10em' }),
      render: (count: number) => {
        return (
          <div>
            <span>{formatNumber(count)}</span>
            {summary && summary.current.total > 0 && (
              <EuiText color="subdued" size="xs">
                {formatKpiPercent(count / summary.current.total)}
              </EuiText>
            )}
          </div>
        );
      },
    },
    ...(summary
      ? [
          {
            field: 'sessions',
            name: SESSIONS_LABEL,
            sortable: true,
            ...metricColumnPreset<JsErrorGroup>(),
            render: (sessions: number | undefined) =>
              sessions === undefined ? <EmptyCellValue /> : formatNumber(sessions),
          },
          {
            name: CHANGE_LABEL,
            align: 'right' as const,
            width: '7em',
            render: ({ count, previousCount }: JsErrorGroup) =>
              previousCount === undefined ? (
                <EmptyCellValue />
              ) : (
                <ErrorChange current={count} previous={previousCount} />
              ),
          },
        ]
      : []),
    {
      field: 'lastSeen',
      name: LAST_SEEN_LABEL,
      sortable: !isCompact,
      ...timeColumnPreset<JsErrorGroup>(),
      render: (lastSeen: string | null) => {
        return lastSeen === null ? (
          <EmptyCellValue />
        ) : (
          <span title={formatDate(lastSeen)}>
            <FormattedRelative value={new Date(lastSeen)} />
          </span>
        );
      },
    },
    ...(canManageRules && serviceName
      ? [
          {
            name: '',
            width: '40px',
            align: 'right' as const,
            render: (error: JsErrorGroup) => (
              <CreateAlertIconButton
                tooltip={i18n.translate(
                  'xpack.digitalExperience.errors.table.createAlertForError',
                  {
                    defaultMessage: 'Create alert for {errorType}',
                    values: { errorType: error.type ?? UNKNOWN_ERROR_TYPE_LABEL },
                  }
                )}
                ariaLabel={`${CREATE_ALERT_LABEL}: ${error.type ?? UNKNOWN_ERROR_TYPE_LABEL}`}
                data-test-subj="digitalExperienceErrorCreateAlert"
                prefill={{
                  serviceName,
                  environment,
                  filters,
                  kuery,
                  templateId: 'error_group_spike',
                  errorType: error.type ?? '',
                  errorGroupId: error.fingerprint,
                }}
              />
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      {selection?.value && !selected && !isLoading && (
        <>
          <KbnInfoCallout
            size="s"
            title={i18n.translate('xpack.digitalExperience.errors.table.groupNotListed', {
              defaultMessage:
                'The linked error group is not listed for this time range and selection.',
            })}
            actionProps={{
              primary: {
                onClick: () => selection.setValue(undefined),
                'data-test-subj': 'digitalExperienceErrorClearSelection',
                ...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
                  element: ERRORS_EBT_ELEMENTS.CLEAR_SELECTION,
                }),
                children: i18n.translate('xpack.digitalExperience.errors.table.clearSelection', {
                  defaultMessage: 'Clear selection',
                }),
              },
            }}
          />
          <EuiSpacer size="m" />
        </>
      )}
      <DataPanel
        title={isCompact ? TOP_TITLE : TITLE}
        subtitle={withNote(
          isCompact ? compactSubtitle : hasMoreErrors ? TRUNCATED_SUBTITLE : undefined,
          pageFilterNote
        )}
        actions={
          summary ? (
            <EuiText size="xs" color="subdued">
              {COMPARISON}
            </EuiText>
          ) : (
            viewAllHref && (
              <EuiLink
                href={viewAllHref}
                data-test-subj="digitalExperienceErrorsViewAll"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_ALL,
                  element: ERRORS_EBT_ELEMENTS.VIEW_ALL,
                })}
              >
                {showSessionTotal ? VIEW_GROUPS_LABEL : VIEW_ALL_LABEL}
              </EuiLink>
            )
          )
        }
        isLoading={isLoading}
        isEmpty={errors.length === 0}
        emptyMessage={showSessionTotal ? NO_GROUPS_MESSAGE : EMPTY_MESSAGE}
        data-test-subj="digitalExperienceErrorsPanel"
      >
        <EuiInMemoryTable<JsErrorGroup>
          tableCaption={isCompact ? TOP_TITLE : TITLE}
          items={items}
          columns={columns}
          rowProps={
            summary
              ? ({ fingerprint }) => ({
                  onMouseEnter: () => setHighlighted(fingerprint),
                  onMouseLeave: () => setHighlighted(undefined),
                  onFocus: () => setHighlighted(fingerprint),
                  onBlur: () => setHighlighted(undefined),
                })
              : undefined
          }
          sorting={isCompact ? false : { sort: { field: 'count', direction: 'desc' } }}
          pagination={isCompact ? false : { pageSize: PAGE_SIZE, showPerPageOptions: false }}
        />
        {selected && (
          <JsErrorFlyout
            key={selected.fingerprint}
            error={selected}
            serviceName={serviceName}
            range={histogramRange}
            total={summary?.current.total}
            onClose={() => {
              return setSelectedFingerprint(undefined);
            }}
          />
        )}
      </DataPanel>
    </>
  );
});
