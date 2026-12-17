/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext, useMemo } from 'react';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiDataGrid,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiLink,
  EuiProgress,
  EuiToolTip,
} from '@elastic/eui';
import type {
  EuiDataGridCellValueElementProps,
  EuiDataGridColumn,
  EuiDataGridControlColumn,
  EuiDataGridStyle,
} from '@elastic/eui';
import { FormattedDate } from '@kbn/i18n-react';
import { getTrailRunGroupAlertCount } from '@kbn/alertzero-common';
import type { TrailListItem, TrailRunGroup, TrailVerdict } from '@kbn/alertzero-common';
import { useKibanaTimeZone } from '../../hooks/use_kibana_time_zone';
import { useTrailLinks } from './graph/use_trail_links';
import type { TrailLinks } from './graph/use_trail_links';
import {
  EXECUTION_STATUS_COLORS,
  getExecutionStatusLabel,
  getVerdictBadgeColor,
} from './trail_shared';
import { getExecutionStatusKind } from './trail_status';
import {
  getOpenTrailLabel,
  LIST_COLUMN_ALERTS,
  LIST_COLUMN_RULE,
  LIST_COLUMN_RUN,
  LIST_COLUMN_STATUS,
  LIST_COLUMN_VERDICTS,
  LIST_NOT_AVAILABLE,
  RUNS_ACTION_OPEN_RULE,
  RUNS_ACTION_OPEN_RUN,
  RUNS_ACTION_OPEN_TRAIL,
  RUNS_COLUMN_ACTIONS,
  RUNS_GRID_ARIA_LABELS,
  VERDICT_COUNT_LABELS,
} from './translations';

export const PAGE_SIZE_OPTIONS = [10, 20, 50];
export const DEFAULT_PAGE_SIZE = 20;

const VERDICT_ORDER: readonly TrailVerdict[] = [
  'true_positive',
  'false_positive',
  'inconclusive',
  'no_verdict',
];

/** Compact like the entity analytics grid: no border, an underlined header and no stripes. */
const GRID_STYLE: EuiDataGridStyle = {
  border: 'none',
  header: 'underline',
  cellPadding: 'm',
  fontSize: 'm',
  stripes: false,
};

/**
 * Rows have a fixed height on purpose: `rowHeightsOptions={{ defaultHeight: 'auto' }}` inside the
 * accordion makes EUI measure the rows again whenever a scrollbar appears or goes, which changes
 * the width and the heights, in a loop ("Maximum update depth exceeded") that freezes the page.
 */
const COLUMNS: EuiDataGridColumn[] = [
  { id: 'startedAt', displayAsText: LIST_COLUMN_RUN, initialWidth: 215 },
  { id: 'ruleName', displayAsText: LIST_COLUMN_RULE },
  { id: 'alertCount', displayAsText: LIST_COLUMN_ALERTS, initialWidth: 70, schema: 'numeric' },
  { id: 'verdicts', displayAsText: LIST_COLUMN_VERDICTS, initialWidth: 240 },
  { id: 'status', displayAsText: LIST_COLUMN_STATUS, initialWidth: 120 },
].map((column) => ({
  ...column,
  actions: false as const,
  isSortable: false,
  isExpandable: false,
  isResizable: false,
}));

const COLUMN_IDS = COLUMNS.map(({ id }) => id);

const ellipsisCss = css`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

interface TrailRunsGridContextValue {
  group: TrailRunGroup;
  items: readonly TrailListItem[];
  pageSize: number;
  timeZone: string | undefined;
  links: TrailLinks;
  getTrailHref: (batchExecutionId: string) => string;
  onOpenTrail: (batchExecutionId: string) => void;
}

/**
 * The rows and handlers reach the cells through a context: EUI builds its cell components from the
 * stable render functions below, so a new function per render would remount every cell.
 */
const TrailRunsGridContext = createContext<TrailRunsGridContextValue | null>(null);

const useTrailRunsGridContext = (): TrailRunsGridContextValue => {
  const context = useContext(TrailRunsGridContext);
  if (!context) throw new Error('TrailRunsGridContext is missing');
  return context;
};

/** A plain click opens the trail in the flyout; a modified click is left to the browser's href. */
const getOpenTrailClickHandler =
  (onOpenTrail: (batchExecutionId: string) => void, batchExecutionId: string) =>
  (event: React.MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpenTrail(batchExecutionId);
  };

const VerdictBadges: React.FC<{ id: string; counts?: TrailListItem['verdictCounts'] }> = ({
  id,
  counts,
}) => {
  const defined = VERDICT_ORDER.flatMap((verdict) => {
    const count = counts?.[verdict];
    return count === undefined || count <= 0 ? [] : [{ verdict, count }];
  });

  return (
    <span data-test-subj={`trailRunVerdicts-${id}`}>
      {defined.length === 0 ? (
        LIST_NOT_AVAILABLE
      ) : (
        <EuiFlexGroup gutterSize="xs" responsive={false}>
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

const RenderCellValue = ({ rowIndex, columnId }: EuiDataGridCellValueElementProps) => {
  const { group, items, pageSize, timeZone, getTrailHref, onOpenTrail } = useTrailRunsGridContext();
  // The index is the row's place among all rows or within its page: the modulo serves both.
  const item = items[rowIndex % pageSize];
  if (!item) return null;
  const { batchExecutionId, ruleName, startedAt, status, verdictCounts } = item;

  switch (columnId) {
    case 'startedAt':
      return (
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
              data-test-subj={`trailRunOpen-${batchExecutionId}`}
              href={getTrailHref(batchExecutionId)}
              aria-label={getOpenTrailLabel(String(formattedStartedAt), ruleName)}
              onClick={getOpenTrailClickHandler(onOpenTrail, batchExecutionId)}
            >
              <span data-test-subj={`trailRunTime-${batchExecutionId}`}>{formattedStartedAt}</span>
            </EuiLink>
          )}
        </FormattedDate>
      );
    case 'ruleName':
      return (
        <span
          css={ellipsisCss}
          title={ruleName}
          data-test-subj={`trailRunRule-${batchExecutionId}`}
        >
          {ruleName ?? LIST_NOT_AVAILABLE}
        </span>
      );
    case 'alertCount':
      return (
        <span data-test-subj={`trailRunAlertCount-${batchExecutionId}`}>
          {getTrailRunGroupAlertCount(verdictCounts, group) ?? LIST_NOT_AVAILABLE}
        </span>
      );
    case 'verdicts':
      return <VerdictBadges id={batchExecutionId} counts={verdictCounts} />;
    case 'status':
      return (
        <EuiHealth color={EXECUTION_STATUS_COLORS[getExecutionStatusKind(status)]}>
          {getExecutionStatusLabel(status)}
        </EuiHealth>
      );
    default:
      return null;
  }
};

const ActionsHeader = () => <>{RUNS_COLUMN_ACTIONS}</>;

const ActionsCell = ({ rowIndex }: EuiDataGridCellValueElementProps) => {
  const { items, pageSize, links, onOpenTrail } = useTrailRunsGridContext();
  const item = items[rowIndex % pageSize];
  if (!item) return null;
  const { batchExecutionId, ruleId, workflowId } = item;
  const ruleHref = links.getRuleHref(ruleId);
  const runHref = links.getRunHref(workflowId, batchExecutionId);

  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiToolTip content={RUNS_ACTION_OPEN_TRAIL} disableScreenReaderOutput>
          <EuiButtonIcon
            data-test-subj={`trailRunOpenTrail-${batchExecutionId}`}
            iconType="eye"
            aria-label={RUNS_ACTION_OPEN_TRAIL}
            color="text"
            size="xs"
            onClick={() => onOpenTrail(batchExecutionId)}
          />
        </EuiToolTip>
      </EuiFlexItem>
      {ruleHref ? (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={RUNS_ACTION_OPEN_RULE} disableScreenReaderOutput>
            <EuiButtonIcon
              data-test-subj={`trailRunOpenRule-${batchExecutionId}`}
              iconType="radar"
              aria-label={RUNS_ACTION_OPEN_RULE}
              color="text"
              size="xs"
              href={ruleHref}
              target="_blank"
            />
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
      {runHref ? (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={RUNS_ACTION_OPEN_RUN} disableScreenReaderOutput>
            <EuiButtonIcon
              data-test-subj={`trailRunOpenRun-${batchExecutionId}`}
              iconType="play"
              aria-label={RUNS_ACTION_OPEN_RUN}
              color="text"
              size="xs"
              href={runHref}
              target="_blank"
            />
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};

const LEADING_CONTROL_COLUMNS: EuiDataGridControlColumn[] = [
  { id: 'actions', width: 90, headerCellRender: ActionsHeader, rowCellRender: ActionsCell },
];

interface TrailRunsGridProps {
  group: TrailRunGroup;
  /** The rows of the current page, newest first as the server returns them. */
  items: readonly TrailListItem[];
  /** The runs of the group, over all pages. */
  total: number;
  /** One-based. */
  page: number;
  perPage: number;
  /** The rows of a previous page or range are still on screen while the next ones load. */
  isLoading: boolean;
  /** Where the trail's flyout opens: the link can be copied or opened in a new tab. */
  getTrailHref: (batchExecutionId: string) => string;
  onOpenTrail: (batchExecutionId: string) => void;
  onPageChange: (page: number) => void;
  onPerPageChange: (perPage: number) => void;
}

/** One row per triage run of a group, with the run's links as icons in a leading column. */
export const TrailRunsGrid: React.FC<TrailRunsGridProps> = ({
  group,
  items,
  total,
  page,
  perPage,
  isLoading,
  getTrailHref,
  onOpenTrail,
  onPageChange,
  onPerPageChange,
}) => {
  const timeZone = useKibanaTimeZone();
  const links = useTrailLinks();
  const context = useMemo(
    (): TrailRunsGridContextValue => ({
      group,
      items,
      pageSize: perPage,
      timeZone,
      links,
      getTrailHref,
      onOpenTrail,
    }),
    [group, items, perPage, timeZone, links, getTrailHref, onOpenTrail]
  );
  const columnVisibility = useMemo(
    () => ({ visibleColumns: COLUMN_IDS, setVisibleColumns: () => {} }),
    []
  );
  const pagination = useMemo(
    () => ({
      pageIndex: page - 1,
      pageSize: perPage,
      pageSizeOptions: PAGE_SIZE_OPTIONS,
      onChangePage: (pageIndex: number) => onPageChange(pageIndex + 1),
      onChangeItemsPerPage: onPerPageChange,
    }),
    [page, perPage, onPageChange, onPerPageChange]
  );

  return (
    <div
      css={css`
        position: relative;
      `}
    >
      {isLoading ? (
        <EuiProgress
          size="xs"
          color="accent"
          position="absolute"
          data-test-subj={`trailRunsGridLoading-${group}`}
        />
      ) : null}
      <TrailRunsGridContext.Provider value={context}>
        <EuiDataGrid
          aria-label={RUNS_GRID_ARIA_LABELS[group]}
          data-test-subj={`trailRunsGrid-${group}`}
          columns={COLUMNS}
          columnVisibility={columnVisibility}
          leadingControlColumns={LEADING_CONTROL_COLUMNS}
          rowCount={total}
          renderCellValue={RenderCellValue}
          toolbarVisibility={false}
          gridStyle={GRID_STYLE}
          pagination={pagination}
        />
      </TrailRunsGridContext.Provider>
    </div>
  );
};
