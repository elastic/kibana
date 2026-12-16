/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import type { CriteriaWithPagination, EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiPopover,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { FormattedRelative } from '@kbn/i18n-react';
import {
  getEmptyValue,
  SEVERITY_COLORS,
  SEVERITY_LABELS,
  SeverityPicker,
} from '@kbn/agentic-investigations-common';
import type {
  InvestigationSeverity,
  InvestigationSeverityFilterValue,
  InvestigationsSortField,
} from '@kbn/agentic-investigations-plugin/common';
import { capSelection, MAX_BULK_SELECTION } from './bulk_actions';
import { isPlainLeftClick } from './is_plain_left_click';
import { LastUpdatedCell } from './last_updated_cell';
import { PAGE_SIZE_OPTIONS, type QueueState } from './queue_state';
import { QueueStatusControl } from './queue_status_control';
import { ScopeCell } from './scope_cell';
import type { InvestigationRow } from './to_investigation_row';
import { BULK, TABLE } from './translations';

/** The sortable columns' row fields, by the API sort field each one sends. */
const SORT_FIELD_BY_COLUMN = {
  status: 'status',
  severity: 'severity',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
} as const satisfies Partial<Record<keyof InvestigationRow, InvestigationsSortField>>;

type SortableColumn = keyof typeof SORT_FIELD_BY_COLUMN;

/** Column widths in pixels: the layout the queue is designed to, not spacing a token stands for. */
/** Keeps the title column readable when the other columns crowd it. */
const INVESTIGATION_COLUMN_MIN_WIDTH = 320;
/** Bounds the title column, which the one-line description would otherwise stretch. */
const INVESTIGATION_COLUMN_MAX_WIDTH = 440;
const SCOPE_COLUMN_WIDTH = 200;
const CREATED_COLUMN_WIDTH = 132;
const LAST_UPDATED_COLUMN_WIDTH = 240;
const ASSIGNEE_COLUMN_WIDTH = 176;
const ACTIONS_COLUMN_WIDTH = 88;

const toColumnWidth = (pixels: number): string => `${pixels}px`;

const isSortableColumn = (field: string): field is SortableColumn =>
  Object.hasOwn(SORT_FIELD_BY_COLUMN, field);

const toSortColumn = (sortField: InvestigationsSortField): SortableColumn =>
  (Object.keys(SORT_FIELD_BY_COLUMN) as SortableColumn[]).find(
    (column) => SORT_FIELD_BY_COLUMN[column] === sortField
  ) ?? 'updatedAt';

export interface InvestigationsTableProps {
  rows: InvestigationRow[];
  total: number;
  state: Pick<QueueState, 'sortField' | 'sortOrder' | 'page' | 'perPage'>;
  isLoading: boolean;
  errorMessage?: string;
  canManage: boolean;
  /** False without the Agent Builder privilege, which the details flyout and the chat need. */
  canOpenDetails: boolean;
  /** Ids of the rows with a status or severity change in flight. */
  pendingRowIds: ReadonlySet<string>;
  onSortChange: (sort: Pick<QueueState, 'sortField' | 'sortOrder'>) => void;
  onPagingChange: (paging: Pick<QueueState, 'page' | 'perPage'>) => void;
  onOpenDetails: (row: InvestigationRow) => void;
  /** The link that opens the row's details, so the title can be opened in a new tab. */
  getDetailsHref: (row: InvestigationRow) => string;
  onStatusChange: (row: InvestigationRow, status: 'open' | 'closed') => void;
  onSeverityChange: (row: InvestigationRow, severity: InvestigationSeverity) => void;
  onCopyLink: (row: InvestigationRow) => void;
  /** Runs a failed or incomplete investigation again. */
  onRetry: (row: InvestigationRow) => void;
  getChatHref: (row: InvestigationRow) => string | undefined;
  renderAssignees: (row: InvestigationRow) => React.ReactNode;
  /** The severities the queue is filtered to. */
  selectedSeverities: readonly InvestigationSeverityFilterValue[];
  /** Narrows the queue to the severity of a clicked row, or stops filtering by it. */
  onFilterBySeverity: (severity: InvestigationSeverity) => void;
  /** The entities the queue is filtered to. */
  selectedEntities: readonly string[];
  /** Adds a clicked entity to the entity filter, or removes it when it is already there. */
  onToggleEntity: (entity: string) => void;
  /** Narrows the queue to the pending-proposal category of a clicked badge. */
  onFilterByCategory: (category: string) => void;
  /** The rows selected for a bulk action. */
  selectedRows: InvestigationRow[];
  onSelectionChange: (rows: InvestigationRow[]) => void;
}

/**
 * A row's severity. Managers get the picker, with a button beside it to filter by the severity;
 * for everyone else the badge itself is that button. A running investigation that has not set a
 * severity yet reads "Pending" rather than offering one to set.
 */
const SeverityCell: React.FC<{
  row: InvestigationRow;
  canManage: boolean;
  isLoading: boolean;
  /** The queue is filtered to this row's severity, so the filter button removes that filter. */
  isFiltered: boolean;
  onChange: (severity: InvestigationSeverity) => void;
  onFilter: (severity: InvestigationSeverity) => void;
}> = ({ row, canManage, isLoading, isFiltered, onChange, onFilter }) => {
  const { severity } = row;
  const dataTestSubj = `alertzeroInvestigationSeverity-${row.id}`;

  if (!severity && row.runStatus === 'investigating') {
    return (
      <EuiToolTip content={TABLE.severityPendingTooltip}>
        <EuiBadge color="hollow" tabIndex={0} data-test-subj={`${dataTestSubj}-pending`}>
          {TABLE.severityPending}
        </EuiBadge>
      </EuiToolTip>
    );
  }

  const filterLabel = !severity
    ? ''
    : isFiltered
      ? TABLE.removeFilter(SEVERITY_LABELS[severity])
      : TABLE.filterBySeverity(SEVERITY_LABELS[severity]);

  if (!canManage) {
    return severity ? (
      <EuiToolTip content={filterLabel} disableScreenReaderOutput>
        <EuiBadge
          color={SEVERITY_COLORS[severity]}
          onClick={() => onFilter(severity)}
          onClickAriaLabel={filterLabel}
          data-test-subj={`alertzeroInvestigationSeverityFilter-${row.id}`}
        >
          {SEVERITY_LABELS[severity]}
        </EuiBadge>
      </EuiToolTip>
    ) : (
      <span data-test-subj={dataTestSubj}>{getEmptyValue()}</span>
    );
  }

  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <SeverityPicker
          severity={severity}
          onChange={onChange}
          isLoading={isLoading}
          data-test-subj={dataTestSubj}
        />
      </EuiFlexItem>
      {severity && (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={filterLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="filter"
              size="xs"
              color="text"
              aria-label={filterLabel}
              onClick={() => onFilter(severity)}
              data-test-subj={`alertzeroInvestigationSeverityFilter-${row.id}`}
            />
          </EuiToolTip>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};

const RowMenu: React.FC<{
  row: InvestigationRow;
  canManage: boolean;
  canOpenDetails: boolean;
  onOpenDetails: (row: InvestigationRow) => void;
  onStatusChange: (row: InvestigationRow, status: 'open' | 'closed') => void;
  onCopyLink: (row: InvestigationRow) => void;
}> = ({ row, canManage, canOpenDetails, onOpenDetails, onStatusChange, onCopyLink }) => {
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  const run = (action: () => void) => () => {
    close();
    action();
  };
  const isClosed = row.metadataStatus === 'closed';

  const items = [
    ...(canOpenDetails
      ? [
          <EuiContextMenuItem
            key="details"
            icon="eye"
            onClick={run(() => onOpenDetails(row))}
            data-test-subj={`alertzeroInvestigationOpenDetails-${row.id}`}
          >
            {TABLE.openDetails}
          </EuiContextMenuItem>,
        ]
      : []),
    <EuiContextMenuItem
      key="copy"
      icon="link"
      onClick={run(() => onCopyLink(row))}
      data-test-subj={`alertzeroInvestigationCopyLink-${row.id}`}
    >
      {TABLE.copyLink}
    </EuiContextMenuItem>,
    ...(canManage
      ? [
          <EuiContextMenuItem
            key="status"
            icon={isClosed ? 'refresh' : 'check'}
            onClick={run(() => onStatusChange(row, isClosed ? 'open' : 'closed'))}
            data-test-subj={`alertzeroInvestigationToggleStatus-${row.id}`}
          >
            {isClosed ? TABLE.reopen : TABLE.close}
          </EuiContextMenuItem>,
        ]
      : []),
  ];

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={close}
      panelPaddingSize="none"
      anchorPosition="downRight"
      aria-label={TABLE.moreActions(row.title)}
      button={
        <EuiToolTip content={TABLE.moreActions(row.title)} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="ellipsis"
            color="text"
            aria-label={TABLE.moreActions(row.title)}
            onClick={() => setIsOpen((open) => !open)}
            data-test-subj={`alertzeroInvestigationMenu-${row.id}`}
          />
        </EuiToolTip>
      }
    >
      <EuiContextMenuPanel items={items} />
    </EuiPopover>
  );
};

/** The queue's table: one row per investigation, with inline status, severity and assignees. */
export const InvestigationsTable: React.FC<InvestigationsTableProps> = ({
  rows,
  total,
  state,
  isLoading,
  errorMessage,
  canManage,
  canOpenDetails,
  pendingRowIds,
  onSortChange,
  onPagingChange,
  onOpenDetails,
  getDetailsHref,
  onStatusChange,
  onSeverityChange,
  onCopyLink,
  onRetry,
  getChatHref,
  renderAssignees,
  selectedSeverities,
  onFilterBySeverity,
  selectedEntities,
  onToggleEntity,
  onFilterByCategory,
  selectedRows,
  onSelectionChange,
}) => {
  const { euiTheme } = useEuiTheme();
  const columns = useMemo(
    (): Array<EuiBasicTableColumn<InvestigationRow>> => [
      {
        field: 'title',
        name: TABLE.investigation,
        render: (title: string, row: InvestigationRow) => (
          // A row without a description is as tall as one with it, its title centered.
          <div
            css={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'flex-start',
              minWidth: INVESTIGATION_COLUMN_MIN_WIDTH,
              maxWidth: INVESTIGATION_COLUMN_MAX_WIDTH,
              minHeight: euiTheme.size.xxl,
            }}
          >
            {canOpenDetails ? (
              <EuiLink
                href={getDetailsHref(row)}
                onClick={(event: React.MouseEvent) => {
                  if (isPlainLeftClick(event)) {
                    event.preventDefault();
                    onOpenDetails(row);
                  }
                }}
                data-test-subj={`alertzeroInvestigationTitle-${row.id}`}
              >
                <strong>{title}</strong>
              </EuiLink>
            ) : (
              <strong data-test-subj={`alertzeroInvestigationTitle-${row.id}`}>{title}</strong>
            )}
            {row.description && (
              <EuiText
                size="xs"
                color="subdued"
                className="eui-textTruncate"
                css={{ maxWidth: '100%' }}
                title={row.description}
                data-test-subj={`alertzeroInvestigationDescription-${row.id}`}
              >
                {row.description}
              </EuiText>
            )}
          </div>
        ),
      },
      {
        field: 'entities',
        name: TABLE.scope,
        width: toColumnWidth(SCOPE_COLUMN_WIDTH),
        render: (entities: InvestigationRow['entities'], row: InvestigationRow) => (
          <ScopeCell
            investigationId={row.id}
            entities={entities}
            selectedEntities={selectedEntities}
            onToggleEntity={onToggleEntity}
          />
        ),
      },
      {
        field: 'status',
        name: TABLE.status,
        sortable: true,
        render: (_status: InvestigationRow['status'], row: InvestigationRow) => (
          <QueueStatusControl
            investigationId={row.id}
            status={row.status}
            onChange={(next) => onStatusChange(row, next)}
            isLoading={pendingRowIds.has(row.id)}
            isDisabled={!canManage}
          />
        ),
      },
      {
        field: 'severity',
        name: TABLE.severity,
        sortable: true,
        render: (_severity: InvestigationRow['severity'], row: InvestigationRow) => (
          <SeverityCell
            row={row}
            canManage={canManage}
            isLoading={pendingRowIds.has(row.id)}
            isFiltered={row.severity !== undefined && selectedSeverities.includes(row.severity)}
            onChange={(next) => onSeverityChange(row, next)}
            onFilter={onFilterBySeverity}
          />
        ),
      },
      {
        field: 'pendingProposals',
        name: TABLE.pendingProposals,
        render: (pendingProposals: InvestigationRow['pendingProposals'], row: InvestigationRow) => {
          if (pendingProposals.length === 0) {
            // Without a per-category breakdown the total still says a decision is waiting.
            return row.pendingProposalCount ? (
              <EuiBadge color="hollow">{row.pendingProposalCount}</EuiBadge>
            ) : (
              getEmptyValue()
            );
          }
          return (
            <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
              {pendingProposals.map(({ category, label, count }) => (
                <EuiFlexItem key={category} grow={false}>
                  <EuiToolTip content={TABLE.filterByCategory(label)} disableScreenReaderOutput>
                    <EuiBadge
                      color="hollow"
                      onClick={() => onFilterByCategory(category)}
                      onClickAriaLabel={TABLE.filterByCategory(label)}
                      data-test-subj={`alertzeroInvestigationPending-${row.id}-${category}`}
                    >
                      {TABLE.pendingProposal(label, count)}
                    </EuiBadge>
                  </EuiToolTip>
                </EuiFlexItem>
              ))}
            </EuiFlexGroup>
          );
        },
      },
      {
        field: 'createdAt',
        name: TABLE.created,
        sortable: true,
        width: toColumnWidth(CREATED_COLUMN_WIDTH),
        render: (createdAt: string) => (
          <EuiToolTip content={new Date(createdAt).toLocaleString()}>
            <span tabIndex={0}>
              <FormattedRelative value={new Date(createdAt)} />
            </span>
          </EuiToolTip>
        ),
      },
      {
        field: 'updatedAt',
        name: TABLE.updated,
        sortable: true,
        width: toColumnWidth(LAST_UPDATED_COLUMN_WIDTH),
        render: (_updatedAt: string, row: InvestigationRow) => <LastUpdatedCell row={row} />,
      },
      {
        field: 'assignees',
        name: TABLE.assignee,
        width: toColumnWidth(ASSIGNEE_COLUMN_WIDTH),
        render: (_assignees: string[], row: InvestigationRow) => renderAssignees(row),
      },
      {
        name: TABLE.actions,
        align: 'right',
        width: toColumnWidth(ACTIONS_COLUMN_WIDTH),
        render: (row: InvestigationRow) => {
          const chatHref = canOpenDetails ? getChatHref(row) : undefined;
          return (
            <EuiFlexGroup gutterSize="xs" justifyContent="flexEnd" responsive={false}>
              {chatHref && (
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={TABLE.openInChat} disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType="productAgent"
                      color="text"
                      href={chatHref}
                      aria-label={TABLE.openInChat}
                      data-test-subj={`alertzeroInvestigationOpenChat-${row.id}`}
                    />
                  </EuiToolTip>
                </EuiFlexItem>
              )}
              {canManage && (row.runStatus === 'failed' || row.runStatus === 'incomplete') && (
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={TABLE.retry(row.title)} disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType="refresh"
                      color="text"
                      onClick={() => onRetry(row)}
                      isDisabled={pendingRowIds.has(row.id)}
                      aria-label={TABLE.retry(row.title)}
                      data-test-subj={`alertzeroInvestigationRetry-${row.id}`}
                    />
                  </EuiToolTip>
                </EuiFlexItem>
              )}
              <EuiFlexItem grow={false}>
                <RowMenu
                  row={row}
                  canManage={canManage}
                  canOpenDetails={canOpenDetails}
                  onOpenDetails={onOpenDetails}
                  onStatusChange={onStatusChange}
                  onCopyLink={onCopyLink}
                />
              </EuiFlexItem>
            </EuiFlexGroup>
          );
        },
      },
    ],
    [
      canManage,
      canOpenDetails,
      euiTheme.size.xxl,
      getChatHref,
      getDetailsHref,
      onCopyLink,
      onFilterByCategory,
      onFilterBySeverity,
      onOpenDetails,
      onRetry,
      onSeverityChange,
      onStatusChange,
      onToggleEntity,
      pendingRowIds,
      renderAssignees,
      selectedEntities,
      selectedSeverities,
    ]
  );

  const onTableChange = useCallback(
    ({ page, sort }: CriteriaWithPagination<InvestigationRow>) => {
      if (sort && isSortableColumn(sort.field)) {
        const sortField = SORT_FIELD_BY_COLUMN[sort.field];
        if (sortField !== state.sortField || sort.direction !== state.sortOrder) {
          onSortChange({ sortField, sortOrder: sort.direction });
          return;
        }
      }
      const nextPage = page.index + 1;
      if (page.size !== state.perPage) {
        onPagingChange({ page: 1, perPage: page.size });
      } else if (nextPage !== state.page) {
        onPagingChange({ page: nextPage, perPage: page.size });
      }
    },
    [onPagingChange, onSortChange, state.page, state.perPage, state.sortField, state.sortOrder]
  );

  const selection = useMemo(() => {
    const selectedIds = new Set(selectedRows.map(({ id }) => id));
    const isSelectable = ({ id }: InvestigationRow) =>
      selectedIds.size < MAX_BULK_SELECTION || selectedIds.has(id);
    return {
      selected: selectedRows,
      onSelectionChange: (next: InvestigationRow[]) => onSelectionChange(capSelection(next)),
      selectable: isSelectable,
      selectableMessage: (selectable: boolean) =>
        selectable ? BULK.selectRow : BULK.limitTooltip(MAX_BULK_SELECTION),
    };
  }, [onSelectionChange, selectedRows]);

  return (
    <EuiBasicTable<InvestigationRow>
      tableCaption={TABLE.caption}
      tableLayout="auto"
      items={rows}
      itemId="id"
      columns={columns}
      loading={isLoading}
      error={errorMessage}
      noItemsMessage={TABLE.noItems}
      sorting={{ sort: { field: toSortColumn(state.sortField), direction: state.sortOrder } }}
      pagination={{
        pageIndex: state.page - 1,
        pageSize: state.perPage,
        totalItemCount: total,
        pageSizeOptions: [...PAGE_SIZE_OPTIONS],
      }}
      onChange={onTableChange}
      // Bulk actions are writes, so only a user who can manage investigations selects rows.
      selection={canManage ? selection : undefined}
      data-test-subj="alertzeroInvestigationsTable"
    />
  );
};
