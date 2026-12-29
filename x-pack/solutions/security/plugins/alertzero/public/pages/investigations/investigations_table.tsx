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
  EuiScreenReaderOnly,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import {
  getEmptyValue,
  SEVERITY_COLORS,
  SEVERITY_LABELS,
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
import { RelativeTime } from './relative_time';
import { ScopeCell } from './scope_cell';
import type { InvestigationRow } from './to_investigation_row';
import { BULK, TABLE } from './translations';

/** The sortable columns' row fields, by the API sort field each one sends. */
const SORT_FIELD_BY_COLUMN = {
  severity: 'severity',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
} as const satisfies Partial<Record<keyof InvestigationRow, InvestigationsSortField>>;

type SortableColumn = keyof typeof SORT_FIELD_BY_COLUMN;

/**
 * Column widths in pixels, as the queue is designed (after Nightshift's table). The Investigation
 * column takes the spare width; below the sum of these the table scrolls sideways.
 */
const COLUMN_WIDTHS = {
  selection: 40,
  investigation: 320,
  scope: 200,
  severity: 104,
  pendingProposals: 168,
  created: 132,
  updated: 240,
  assignee: 176,
  actions: 96,
} as const;

const TABLE_MIN_WIDTH = Object.values(COLUMN_WIDTHS).reduce((sum, width) => sum + width, 0);

const px = (pixels: number): string => `${pixels}px`;

const isSortableColumn = (field: string): field is SortableColumn =>
  Object.hasOwn(SORT_FIELD_BY_COLUMN, field);

const toSortColumn = (sortField: InvestigationsSortField): SortableColumn =>
  (Object.keys(SORT_FIELD_BY_COLUMN) as SortableColumn[]).find(
    (column) => SORT_FIELD_BY_COLUMN[column] === sortField
  ) ?? 'updatedAt';

/** Elements inside a row that handle their own clicks, so a click on them does not open the row. */
const INTERACTIVE_SELECTOR =
  'input, button, a, label, [role="option"], [role="listbox"], [role="dialog"], [role="menu"]';

export interface InvestigationsTableProps {
  rows: InvestigationRow[];
  total: number;
  state: Pick<QueueState, 'sortField' | 'sortOrder' | 'page' | 'perPage'>;
  isLoading: boolean;
  errorMessage?: string;
  canManage: boolean;
  /** False without the Agent Builder privilege, which the details flyout and the chat need. */
  canOpenDetails: boolean;
  /** The row whose details flyout is open, which the table highlights. */
  openRowId?: string;
  /** Ids of the rows with a status or severity change in flight. */
  pendingRowIds: ReadonlySet<string>;
  onSortChange: (sort: Pick<QueueState, 'sortField' | 'sortOrder'>) => void;
  onPagingChange: (paging: Pick<QueueState, 'page' | 'perPage'>) => void;
  onOpenDetails: (row: InvestigationRow) => void;
  /** The link that opens the row's details, so the title can be opened in a new tab. */
  getDetailsHref: (row: InvestigationRow) => string;
  /** Closes an open investigation from its row menu. */
  onClose: (row: InvestigationRow) => void;
  onCopyLink: (row: InvestigationRow) => void;
  /** Adds the investigation to a case. Shown for open and closed investigations. */
  onAddToCase: (row: InvestigationRow) => void;
  /** Runs a failed or incomplete investigation again. */
  onRetry: (row: InvestigationRow) => void;
  getChatHref: (row: InvestigationRow) => string | undefined;
  renderAssignees: (row: InvestigationRow) => React.ReactNode;
  /** The severities the queue is filtered to. */
  selectedSeverities: readonly InvestigationSeverityFilterValue[];
  /** Adds a clicked severity to the filter, or removes it when it is already there. */
  onToggleSeverity: (severity: InvestigationSeverity) => void;
  /** The entities the queue is filtered to. */
  selectedEntities: readonly string[];
  /** Adds a clicked entity to the entity filter, or removes it when it is already there. */
  onToggleEntity: (entity: string) => void;
  /** The rows selected for a bulk action. */
  selectedRows: InvestigationRow[];
  onSelectionChange: (rows: InvestigationRow[]) => void;
}

/** A severity pill that filters the queue by itself; a second click removes that filter. */
const SeverityCell: React.FC<{
  row: InvestigationRow;
  isFiltered: boolean;
  onToggle: (severity: InvestigationSeverity) => void;
}> = ({ row, isFiltered, onToggle }) => {
  const { severity } = row;
  if (!severity) {
    return (
      <span data-test-subj={`alertzeroInvestigationSeverity-${row.id}`}>{getEmptyValue()}</span>
    );
  }
  const label = isFiltered
    ? TABLE.removeFilter(SEVERITY_LABELS[severity])
    : TABLE.filterBySeverity(SEVERITY_LABELS[severity]);

  return (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiBadge
        color={SEVERITY_COLORS[severity]}
        onClick={() => onToggle(severity)}
        onClickAriaLabel={label}
        data-test-subj={`alertzeroInvestigationSeverity-${row.id}`}
      >
        {SEVERITY_LABELS[severity]}
      </EuiBadge>
    </EuiToolTip>
  );
};

/** One line per pending category, "Respond: 1", with the count in semibold. */
const PendingProposalsCell: React.FC<{ row: InvestigationRow }> = ({ row }) => {
  const { euiTheme } = useEuiTheme();
  const { pendingProposals, pendingProposalCount } = row;

  if (pendingProposals.length === 0 && !pendingProposalCount) {
    return (
      <span data-test-subj={`alertzeroInvestigationPending-${row.id}`}>
        <span aria-hidden="true">{getEmptyValue()}</span>
        <EuiScreenReaderOnly>
          <span>{TABLE.noPendingProposals}</span>
        </EuiScreenReaderOnly>
      </span>
    );
  }

  // Without a per-category breakdown the total still says a decision is waiting.
  const lines =
    pendingProposals.length > 0
      ? pendingProposals
      : [{ category: 'total', label: TABLE.pendingProposals, count: pendingProposalCount ?? 0 }];

  return (
    <div
      css={css`
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: ${lines.length > 1 ? euiTheme.size.xxs : 0};
        font-size: ${euiTheme.font.scale.xs * euiTheme.base}px;
        white-space: nowrap;
      `}
      data-test-subj={`alertzeroInvestigationPending-${row.id}`}
    >
      {lines.map(({ category, label, count }) => (
        <span key={category} data-test-subj={`alertzeroInvestigationPending-${row.id}-${category}`}>
          {TABLE.pendingProposalLabel(label)}
          <span
            css={css`
              font-weight: ${euiTheme.font.weight.semiBold};
              font-variant-numeric: tabular-nums;
            `}
          >
            {count}
          </span>
        </span>
      ))}
    </div>
  );
};

/** The row menu: Copy link, Add to case, and Close investigation while it is open. */
const RowMenu: React.FC<{
  row: InvestigationRow;
  canManage: boolean;
  onClose: (row: InvestigationRow) => void;
  onCopyLink: (row: InvestigationRow) => void;
  onAddToCase: (row: InvestigationRow) => void;
}> = ({ row, canManage, onClose, onCopyLink, onAddToCase }) => {
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  const run = (action: () => void) => () => {
    close();
    action();
  };

  const items = [
    <EuiContextMenuItem
      key="copy"
      icon="link"
      onClick={run(() => onCopyLink(row))}
      data-test-subj={`alertzeroInvestigationCopyLink-${row.id}`}
    >
      {TABLE.copyLink}
    </EuiContextMenuItem>,
    <EuiContextMenuItem
      key="addToCase"
      icon="briefcase"
      onClick={run(() => onAddToCase(row))}
      data-test-subj={`alertzeroInvestigationAddToCase-${row.id}`}
    >
      {TABLE.addToCase}
    </EuiContextMenuItem>,
    ...(canManage && row.status === 'open'
      ? [
          <EuiContextMenuItem
            key="close"
            icon="cross"
            onClick={run(() => onClose(row))}
            data-test-subj={`alertzeroInvestigationClose-${row.id}`}
          >
            {TABLE.close}
          </EuiContextMenuItem>,
        ]
      : []),
  ];

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={close}
      panelPaddingSize="s"
      anchorPosition="downRight"
      aria-label={TABLE.moreActions(row.title)}
      button={
        <EuiToolTip content={TABLE.moreActionsTooltip} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="ellipsis"
            size="xs"
            color="text"
            aria-label={TABLE.moreActions(row.title)}
            aria-haspopup="menu"
            aria-expanded={isOpen}
            isSelected={isOpen}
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

/** The queue's table: one row per investigation. Clicking a row opens its details. */
export const InvestigationsTable: React.FC<InvestigationsTableProps> = ({
  rows,
  total,
  state,
  isLoading,
  errorMessage,
  canManage,
  canOpenDetails,
  openRowId,
  pendingRowIds,
  onSortChange,
  onPagingChange,
  onOpenDetails,
  getDetailsHref,
  onClose,
  onCopyLink,
  onAddToCase,
  onRetry,
  getChatHref,
  renderAssignees,
  selectedSeverities,
  onToggleSeverity,
  selectedEntities,
  onToggleEntity,
  selectedRows,
  onSelectionChange,
}) => {
  const { euiTheme } = useEuiTheme();

  const columns = useMemo((): Array<EuiBasicTableColumn<InvestigationRow>> => {
    const titleCss = css`
      color: ${euiTheme.colors.text};
      font-weight: ${euiTheme.font.weight.bold};
      text-decoration: underline dotted;
      text-decoration-thickness: ${euiTheme.border.width.thin};
      &:hover {
        color: ${euiTheme.colors.textPrimary};
        text-decoration: underline solid;
      }
    `;
    // One line each. Width 0 keeps a long title from stretching the column.
    const oneLineCss = css`
      width: 0;
      min-width: 100%;
      margin: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    `;

    return [
      {
        field: 'title',
        name: TABLE.investigation,
        render: (title: string, row: InvestigationRow) => (
          // Two lines tall even without a description, so rows keep one height.
          <div
            css={css`
              display: flex;
              flex-direction: column;
              justify-content: center;
              width: 100%;
              min-width: 0;
              box-sizing: content-box;
              padding-block: ${euiTheme.size.xs};
              min-block-size: calc(${euiTheme.size.base} * 2 + ${euiTheme.size.s});
            `}
          >
            <p css={[oneLineCss, css({ lineHeight: euiTheme.size.base })]} title={title}>
              {canOpenDetails ? (
                <EuiLink
                  href={getDetailsHref(row)}
                  css={titleCss}
                  onClick={(event: React.MouseEvent) => {
                    if (isPlainLeftClick(event)) {
                      event.preventDefault();
                      onOpenDetails(row);
                    }
                  }}
                  data-test-subj={`alertzeroInvestigationTitle-${row.id}`}
                >
                  {title}
                </EuiLink>
              ) : (
                <strong data-test-subj={`alertzeroInvestigationTitle-${row.id}`}>{title}</strong>
              )}
            </p>
            {row.description && (
              <p
                css={[
                  oneLineCss,
                  css`
                    margin-block-start: ${euiTheme.size.s};
                    color: ${euiTheme.colors.textSubdued};
                    font-size: ${euiTheme.font.scale.xs * euiTheme.base}px;
                  `,
                ]}
                title={row.description}
                data-test-subj={`alertzeroInvestigationDescription-${row.id}`}
              >
                {row.description}
              </p>
            )}
          </div>
        ),
      },
      {
        field: 'entities',
        name: TABLE.scope,
        width: px(COLUMN_WIDTHS.scope),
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
        field: 'severity',
        name: TABLE.severity,
        sortable: true,
        width: px(COLUMN_WIDTHS.severity),
        render: (_severity: InvestigationRow['severity'], row: InvestigationRow) => (
          <SeverityCell
            row={row}
            isFiltered={row.severity !== undefined && selectedSeverities.includes(row.severity)}
            onToggle={onToggleSeverity}
          />
        ),
      },
      {
        field: 'pendingProposals',
        name: TABLE.pendingProposals,
        width: px(COLUMN_WIDTHS.pendingProposals),
        render: (_pending: InvestigationRow['pendingProposals'], row: InvestigationRow) => (
          <PendingProposalsCell row={row} />
        ),
      },
      {
        field: 'createdAt',
        name: TABLE.created,
        sortable: true,
        width: px(COLUMN_WIDTHS.created),
        render: (createdAt: string, row: InvestigationRow) => (
          <span css={{ color: euiTheme.colors.textSubdued }}>
            <RelativeTime
              value={createdAt}
              data-test-subj={`alertzeroInvestigationCreated-${row.id}`}
            />
          </span>
        ),
      },
      {
        field: 'updatedAt',
        name: TABLE.updated,
        sortable: true,
        width: px(COLUMN_WIDTHS.updated),
        render: (_updatedAt: string, row: InvestigationRow) => <LastUpdatedCell row={row} />,
      },
      {
        field: 'assignees',
        name: TABLE.assignee,
        width: px(COLUMN_WIDTHS.assignee),
        render: (_assignees: string[], row: InvestigationRow) => renderAssignees(row),
      },
      {
        name: TABLE.actions,
        align: 'right',
        width: px(COLUMN_WIDTHS.actions),
        render: (row: InvestigationRow) => {
          const chatHref = canOpenDetails ? getChatHref(row) : undefined;
          const canRetry =
            canManage && (row.runStatus === 'failed' || row.runStatus === 'incomplete');
          return (
            <EuiFlexGroup
              gutterSize="s"
              alignItems="center"
              justifyContent="flexEnd"
              responsive={false}
              wrap={false}
            >
              {chatHref && (
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={TABLE.openInChat} disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType="productAgent"
                      size="xs"
                      color="text"
                      href={chatHref}
                      aria-label={TABLE.openTitleInChat(row.title)}
                      data-test-subj={`alertzeroInvestigationOpenChat-${row.id}`}
                    />
                  </EuiToolTip>
                </EuiFlexItem>
              )}
              {canRetry && (
                <EuiFlexItem grow={false}>
                  <EuiToolTip
                    title={
                      row.runStatus === 'failed'
                        ? TABLE.investigationFailed
                        : TABLE.investigationIncomplete
                    }
                    content={TABLE.retryLabel}
                    disableScreenReaderOutput
                  >
                    <EuiButtonIcon
                      iconType="refresh"
                      size="xs"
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
                  onClose={onClose}
                  onCopyLink={onCopyLink}
                  onAddToCase={onAddToCase}
                />
              </EuiFlexItem>
            </EuiFlexGroup>
          );
        },
      },
    ];
  }, [
    canManage,
    canOpenDetails,
    euiTheme,
    getChatHref,
    getDetailsHref,
    onAddToCase,
    onClose,
    onCopyLink,
    onOpenDetails,
    onRetry,
    onToggleEntity,
    onToggleSeverity,
    pendingRowIds,
    renderAssignees,
    selectedEntities,
    selectedSeverities,
  ]);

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

  const rowProps = useCallback(
    (row: InvestigationRow) => ({
      onClick: (event: React.MouseEvent) => {
        const { target } = event;
        if (
          !canOpenDetails ||
          (target instanceof Element && target.closest(INTERACTIVE_SELECTOR))
        ) {
          return;
        }
        onOpenDetails(row);
      },
      isSelected: row.id === openRowId,
      style: canOpenDetails ? { cursor: 'pointer' } : undefined,
      'data-test-subj': `alertzeroInvestigationRow-${row.id}`,
    }),
    [canOpenDetails, onOpenDetails, openRowId]
  );

  return (
    <div css={{ overflowX: 'auto' }} data-test-subj="alertzeroInvestigationsTableScroll">
      <div css={{ minWidth: TABLE_MIN_WIDTH }}>
        <EuiBasicTable<InvestigationRow>
          tableCaption={TABLE.caption}
          tableLayout="fixed"
          responsiveBreakpoint={false}
          items={rows}
          itemId="id"
          columns={columns}
          rowProps={rowProps}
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
      </div>
    </div>
  );
};
