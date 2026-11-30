/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import type { CriteriaWithPagination, EuiBasicTableColumn } from '@elastic/eui';
import { FormattedDate } from '@kbn/i18n-react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { TrailListItem, TrailListResponse, TrailVerdict } from '@kbn/alertzero-common';
import { useKibanaTimeZone } from '../../hooks/use_kibana_time_zone';
import {
  EXECUTION_STATUS_COLORS,
  getExecutionStatusLabel,
  getVerdictBadgeColor,
} from './trail_shared';
import { getExecutionStatusKind } from './trail_status';
import {
  getOpenTrailLabel,
  LIST_CAPTION,
  LIST_COLUMN_ALERTS,
  LIST_COLUMN_RUN,
  LIST_COLUMN_STATUS,
  LIST_COLUMN_VERDICTS,
  LIST_EMPTY_BODY,
  LIST_EMPTY_TITLE,
  LIST_ERROR_BODY,
  LIST_ERROR_TITLE,
  LIST_LOADING,
  LIST_NOT_AVAILABLE,
  LIST_TABLE_CAPTION,
  VERDICT_COUNT_LABELS,
} from './translations';

interface TrailListProps {
  data?: TrailListResponse;
  isLoading: boolean;
  error?: unknown;
  onPageChange: (page: number) => void;
  /** Where the trail's flyout opens: the link on the start time can be copied or opened in a new tab. */
  getTrailHref: (batchExecutionId: string) => string;
  /** Called with the batch execution id of the activated row. */
  onSelect: (batchExecutionId: string) => void;
}

/** How many leading characters of the batch execution id identify a run at a glance. */
const SHORT_RUN_ID_LENGTH = 8;

const VERDICT_ORDER: readonly TrailVerdict[] = [
  'true_positive',
  'false_positive',
  'inconclusive',
  'no_verdict',
];

const StatusCell: React.FC<{ status: string }> = ({ status }) => (
  <EuiHealth color={EXECUTION_STATUS_COLORS[getExecutionStatusKind(status)]}>
    {getExecutionStatusLabel(status)}
  </EuiHealth>
);

const VerdictBadges: React.FC<{
  id: string;
  counts?: TrailListItem['verdictCounts'];
}> = ({ id, counts }) => {
  const defined = VERDICT_ORDER.flatMap((verdict) => {
    const count = counts?.[verdict];
    return count === undefined || count <= 0 ? [] : [{ verdict, count }];
  });

  return (
    <span data-test-subj={`trailListVerdicts-${id}`}>
      {defined.length === 0 ? (
        LIST_NOT_AVAILABLE
      ) : (
        <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
          {defined.map(({ verdict, count }) => (
            <EuiFlexItem grow={false} key={verdict}>
              <EuiBadge color={getVerdictBadgeColor(verdict)}>
                {VERDICT_COUNT_LABELS[verdict](count)}
              </EuiBadge>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      )}
    </span>
  );
};

const PAGE_SIZE_OPTIONS: number[] = [];

/** One row per triage run, newest first as the server returns them. */
export const TrailList: React.FC<TrailListProps> = ({
  data,
  isLoading,
  error,
  onPageChange,
  getTrailHref,
  onSelect,
}) => {
  const timeZone = useKibanaTimeZone();

  const columns: Array<EuiBasicTableColumn<TrailListItem>> = [
    {
      field: 'startedAt',
      name: LIST_COLUMN_RUN,
      render: (startedAt: string, { batchExecutionId, ruleName }) => (
        <>
          <FormattedDate
            value={startedAt}
            year="numeric"
            month="short"
            day="2-digit"
            hour="2-digit"
            minute="2-digit"
            second="2-digit"
            timeZone={timeZone}
          >
            {(formattedStartedAt) => (
              <EuiLink
                data-test-subj={`trailListOpen-${batchExecutionId}`}
                href={getTrailHref(batchExecutionId)}
                aria-label={getOpenTrailLabel(String(formattedStartedAt), ruleName)}
                onClick={(event: React.MouseEvent) => {
                  // The row activates too; stop here so one click selects once.
                  event.stopPropagation();
                  // Leave modified clicks to the browser: they open the href in a new tab or window.
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  onSelect(batchExecutionId);
                }}
              >
                <span data-test-subj={`trailRunTime-${batchExecutionId}`}>
                  {formattedStartedAt}
                </span>
              </EuiLink>
            )}
          </FormattedDate>
          <EuiText size="xs" color="subdued">
            <EuiFlexGroup gutterSize="s" responsive={false} wrap>
              <EuiFlexItem grow={false}>
                <span data-test-subj={`trailRunRule-${batchExecutionId}`}>
                  {ruleName ?? LIST_NOT_AVAILABLE}
                </span>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiToolTip content={batchExecutionId}>
                  <span tabIndex={0} data-test-subj={`trailRunId-${batchExecutionId}`}>
                    {batchExecutionId.slice(0, SHORT_RUN_ID_LENGTH)}
                  </span>
                </EuiToolTip>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiText>
        </>
      ),
    },
    {
      field: 'alertCount',
      name: LIST_COLUMN_ALERTS,
      align: 'right',
      render: (alertCount: number | undefined, { batchExecutionId }) => (
        <span data-test-subj={`trailListAlertCount-${batchExecutionId}`}>
          {alertCount ?? LIST_NOT_AVAILABLE}
        </span>
      ),
    },
    {
      field: 'verdictCounts',
      name: LIST_COLUMN_VERDICTS,
      render: (counts: TrailListItem['verdictCounts'], { batchExecutionId }) => (
        <VerdictBadges id={batchExecutionId} counts={counts} />
      ),
    },
    {
      field: 'status',
      name: LIST_COLUMN_STATUS,
      render: (status: string) => <StatusCell status={status} />,
    },
  ];

  if (error) {
    return (
      <KbnDangerCallout announceOnMount title={LIST_ERROR_TITLE} data-test-subj="trailListError">
        {LIST_ERROR_BODY}
      </KbnDangerCallout>
    );
  }

  if (data && data.total === 0) {
    return (
      <EuiPanel hasBorder data-test-subj="trailListEmpty">
        <EuiEmptyPrompt
          iconType="timeline"
          title={<h2>{LIST_EMPTY_TITLE}</h2>}
          body={<p>{LIST_EMPTY_BODY}</p>}
        />
      </EuiPanel>
    );
  }

  return (
    <>
      {(data?.items.length ?? 0) > 0 && (
        <>
          <EuiText size="s" color="subdued" data-test-subj="trailsListCaption">
            <p>{LIST_CAPTION}</p>
          </EuiText>
          <EuiSpacer size="m" />
        </>
      )}
      <EuiBasicTable<TrailListItem>
        tableCaption={LIST_TABLE_CAPTION}
        data-test-subj="trailList"
        items={data?.items ?? []}
        columns={columns}
        loading={isLoading}
        noItemsMessage={isLoading ? LIST_LOADING : LIST_EMPTY_TITLE}
        itemId="batchExecutionId"
        rowProps={({ batchExecutionId }) => ({
          'data-test-subj': `trailListRow-${batchExecutionId}`,
          onClick: () => onSelect(batchExecutionId),
          css: css`
            cursor: pointer;
          `,
        })}
        pagination={{
          pageIndex: (data?.page ?? 1) - 1,
          pageSize: data?.perPage ?? 20,
          totalItemCount: data?.total ?? 0,
          pageSizeOptions: PAGE_SIZE_OPTIONS,
          showPerPageOptions: false,
        }}
        onChange={({ page }: CriteriaWithPagination<TrailListItem>) => {
          onPageChange(page.index + 1);
        }}
      />
    </>
  );
};
