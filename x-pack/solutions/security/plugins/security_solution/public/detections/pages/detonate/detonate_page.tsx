/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiAvatar,
  EuiBadge,
  EuiBasicTable,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiConfirmModal,
  EuiCopy,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiLink,
  EuiProgress,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import dateMath from '@kbn/datemath';
import type { AppHeaderProps } from '@kbn/app-header';
import { FormattedDate } from '@kbn/i18n-react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { SecuritySolutionPageWrapper } from '../../../common/components/page_wrapper';
import { SecurityAppHeader } from '../../../common/components/app_header';
import { APP_UI_ID, SecurityPageName } from '../../../../common/constants';
import { useKibana } from '../../../common/lib/kibana';
import { useFlyoutApi } from '../../../flyout_v2/use_flyout_api';
import { DetonateSubmitModal } from '../../../flyout_v2/detonation/submit_modal';
import {
  DETONATION_DURATION_MS,
  isDetonationDone,
  usePendingDetonations,
} from '../../../flyout_v2/detonation/pending_detonations';
import type { DetonationRow, DetonationStatus, DetonationVerdict } from './detonation_rows';
import { CURRENT_USER, DETONATION_ROWS } from './detonation_rows';
import { DetonateWidgets, getFileType } from './detonate_widgets';
import type { DetonateFiltersValue } from './detonate_filters';
import { DetonateFilters } from './detonate_filters';
import type { Density, GroupField, ToolbarSort } from './detonate_table_toolbar';
import { DetonateTableToolbar } from './detonate_table_toolbar';
import * as i18n from './translations';

export const DETONATE_PAGE_TEST_ID = 'detonatePage';

const VERDICT_COLOR: Record<DetonationVerdict, string> = {
  Malicious: 'danger',
  Suspicious: 'warning',
  Benign: 'success',
};

const STATUS_LABEL: Record<DetonationStatus, string> = {
  queued: i18n.STATUS_QUEUED,
  in_progress: i18n.STATUS_IN_PROGRESS,
  complete: i18n.STATUS_COMPLETE,
  error: i18n.STATUS_ERROR,
};

/** Color of the health dot of each status. */
const STATUS_COLOR: Record<DetonationStatus, string> = {
  queued: 'subdued',
  in_progress: 'primary',
  complete: 'success',
  error: 'danger',
};

const isRunning = (row: DetonationRow) => row.status === 'queued' || row.status === 'in_progress';

/** Truncated hash with a copy icon that appears on hover. */
const HashCell = memo(({ hash }: { hash: string }) => (
  <div
    css={{
      display: 'flex',
      alignItems: 'center',
      gap: 4,
      maxWidth: 190,
      '.detonateHashCopy': { opacity: 0 },
      '&:hover .detonateHashCopy, &:focus-within .detonateHashCopy': { opacity: 1 },
    }}
    data-test-subj="detonateHashCell"
  >
    <EuiText
      size="xs"
      title={hash}
      css={{
        flex: 1,
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontFamily: 'monospace',
      }}
    >
      {hash}
    </EuiText>
    <EuiCopy textToCopy={hash}>
      {(copy) => (
        <EuiToolTip content={i18n.COPY_HASH} disableScreenReaderOutput>
          <EuiButtonIcon
            className="detonateHashCopy"
            iconType="copy"
            size="xs"
            color="text"
            aria-label={i18n.COPY_HASH}
            onClick={copy}
            data-test-subj="detonateHashCopy"
          />
        </EuiToolTip>
      )}
    </EuiCopy>
  </div>
));
HashCell.displayName = 'HashCell';

const StatusCell = memo(({ row }: { row: DetonationRow }) => {
  if (row.status === 'in_progress') {
    const progress = row.progress ?? 0;
    return (
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        data-test-subj="detonateStatusProgress"
      >
        <EuiFlexItem grow={false} css={{ width: 110 }}>
          <EuiToolTip content={i18n.STARTING_VM} display="block">
            <EuiProgress
              size="s"
              color="primary"
              value={progress}
              max={100}
              aria-label={i18n.STATUS_IN_PROGRESS}
            />
          </EuiToolTip>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">{`${Math.round(progress)}%`}</EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }
  const color =
    row.status === 'complete' ? 'success' : row.status === 'error' ? 'danger' : 'subdued';
  return (
    <EuiHealth color={color} data-test-subj={`detonateStatus-${row.status}`}>
      {STATUS_LABEL[row.status]}
    </EuiHealth>
  );
});
StatusCell.displayName = 'StatusCell';

const TOGGLEABLE_FIELDS = [
  { id: 'fileName', label: i18n.COLUMN_FILE },
  { id: 'sha256', label: i18n.COLUMN_HASH },
  { id: 'verdict', label: i18n.COLUMN_VERDICT },
  { id: 'status', label: i18n.COLUMN_STATUS },
  { id: 'submittedBy', label: i18n.COLUMN_DETONATION },
  { id: 'environment', label: i18n.COLUMN_ENVIRONMENT },
  { id: 'submitted', label: i18n.COLUMN_SUBMITTED },
];
const SORT_FIELDS = TOGGLEABLE_FIELDS;

const VERDICT_RANK: Record<string, number> = { Malicious: 0, Suspicious: 1, Benign: 2 };

const sortValue = (row: DetonationRow, field: string): string | number => {
  switch (field) {
    case 'verdict':
      return row.verdict ? VERDICT_RANK[row.verdict] : 3;
    case 'status':
      return STATUS_LABEL[row.status];
    case 'submitted':
      return new Date(row.submitted).getTime();
    default:
      return String((row as unknown as Record<string, unknown>)[field] ?? '').toLowerCase();
  }
};

const groupValue = (row: DetonationRow, field: GroupField): string => {
  switch (field) {
    case 'verdict':
      return row.verdict ?? i18n.GROUP_NO_VERDICT;
    case 'status':
      return STATUS_LABEL[row.status];
    case 'submittedBy':
      return row.submittedBy;
    case 'environment':
      return row.environment;
    case 'fileType':
      return getFileType(row.fileName);
    case 'fileName':
      return row.fileName;
    case 'sha256':
      return row.sha256;
    case 'submitted':
      return new Date(row.submitted).toISOString().slice(0, 10);
    default:
      return '';
  }
};

const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;

export const DetonatePage = memo(() => {
  const { openDetonationFlyout } = useFlyoutApi();
  const { application } = useKibana().services;
  const [isSubmitModalOpen, setIsSubmitModalOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filters, setFilters] = useState<DetonateFiltersValue>({
    verdicts: [],
    submitters: [],
    statuses: [],
  });
  // Time filter on the submission date. Wide by default so the demo data is visible.
  const [timeRange, setTimeRange] = useState({ start: 'now-90d', end: 'now' });
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [rowsToDelete, setRowsToDelete] = useState<DetonationRow[]>([]);
  const [selectedRows, setSelectedRows] = useState<DetonationRow[]>([]);
  const { euiTheme } = useEuiTheme();
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [visibleIds, setVisibleIds] = useState<string[]>(TOGGLEABLE_FIELDS.map((f) => f.id));
  const [sort, setSort] = useState<ToolbarSort | null>({ field: 'submitted', direction: 'desc' });
  const [groupBy, setGroupBy] = useState<GroupField[]>([]);
  const [density, setDensity] = useState<Density>('normal');
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [lastUpdated] = useState(() => Date.now());
  const [updatedTick, setUpdatedTick] = useState(() => Date.now());
  const pendingDetonations = usePendingDetonations();
  const [now, setNow] = useState(() => Date.now());

  // Keep the "Updated ... ago" text of the toolbar moving.
  useEffect(() => {
    const interval = setInterval(() => setUpdatedTick(Date.now()), 10000);
    return () => clearInterval(interval);
  }, []);

  // Keyboard shortcuts: "/" focuses the search, Esc leaves full screen.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping =
        !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (event.key === '/' && !isTyping) {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.key === 'Escape') {
        setIsFullScreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Keep the progress bars of running detonations moving.
  const hasRunning = pendingDetonations.some((d) => !isDetonationDone(d, now));
  useEffect(() => {
    if (!hasRunning) {
      return undefined;
    }
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [hasRunning]);

  // Detonations submitted from alerts come first. They show a progress bar until their (fake)
  // verdict is ready.
  const rows = useMemo<DetonationRow[]>(
    () => [
      ...pendingDetonations.map<DetonationRow>((detonation) => {
        const isDone = isDetonationDone(detonation, now);
        const elapsed = now - new Date(detonation.submittedAt).getTime();
        return {
          id: detonation.id,
          fileName: detonation.fileName,
          sha256: detonation.sha256,
          environment: 'Windows 11 x64',
          submitted: detonation.submittedAt,
          origin: 'manual',
          submittedBy: CURRENT_USER,
          status: isDone ? 'complete' : 'in_progress',
          progress: Math.min(99, (elapsed / DETONATION_DURATION_MS) * 100),
          ...(isDone ? { verdict: 'Malicious', score: 92 } : {}),
        };
      }),
      ...DETONATION_ROWS,
    ],
    [pendingDetonations, now]
  );

  const verdictOptions = useMemo(
    () => (['Malicious', 'Suspicious', 'Benign'] as const).map((v) => ({ value: v, label: v })),
    []
  );
  const statusOptions = useMemo(
    () =>
      (Object.keys(STATUS_LABEL) as DetonationStatus[]).map((v) => ({
        value: v,
        label: STATUS_LABEL[v],
        color: STATUS_COLOR[v],
      })),
    []
  );
  const submitterOptions = useMemo(
    () =>
      [...new Set(rows.map((row) => row.submittedBy))].sort().map((v) => ({ value: v, label: v })),
    [rows]
  );

  const filteredRows = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const from = dateMath.parse(timeRange.start)?.valueOf();
    const to = dateMath.parse(timeRange.end, { roundUp: true })?.valueOf();
    return rows.filter((row) => {
      if (deletedIds.includes(row.id)) {
        return false;
      }
      if (from !== undefined && to !== undefined) {
        const submitted = new Date(row.submitted).getTime();
        if (submitted < from || submitted > to) {
          return false;
        }
      }
      if (filters.verdicts.length > 0 && !filters.verdicts.includes(row.verdict ?? '')) {
        return false;
      }
      if (filters.submitters.length > 0 && !filters.submitters.includes(row.submittedBy)) {
        return false;
      }
      if (filters.statuses.length > 0 && !filters.statuses.includes(row.status)) {
        return false;
      }
      if (!term) {
        return true;
      }
      return [
        row.fileName,
        row.sha256,
        row.environment,
        row.verdict ?? '',
        STATUS_LABEL[row.status],
        row.submittedBy,
      ].some((value) => value.toLowerCase().includes(term));
    });
  }, [rows, searchTerm, filters, timeRange, deletedIds]);

  const sortedRows = useMemo(() => {
    if (!sort) {
      return filteredRows;
    }
    const direction = sort.direction === 'asc' ? 1 : -1;
    return [...filteredRows].sort((a, b) => {
      const left = sortValue(a, sort.field);
      const right = sortValue(b, sort.field);
      return (left < right ? -1 : left > right ? 1 : 0) * direction;
    });
  }, [filteredRows, sort]);

  // With several groupings, every combination of values is a group, titled "A › B › C".
  const groups = useMemo(() => {
    if (groupBy.length === 0) {
      return [{ key: 'all', title: '', rows: sortedRows }];
    }
    const byKey = new Map<string, DetonationRow[]>();
    sortedRows.forEach((row) => {
      const key = groupBy.map((field) => groupValue(row, field)).join(' › ');
      byKey.set(key, [...(byKey.get(key) ?? []), row]);
    });
    return [...byKey.entries()].map(([title, groupRows]) => ({ key: title, title, rows: groupRows }));
  }, [sortedRows, groupBy]);

  const exportRows = useCallback(() => {
    const header = ['File', 'SHA-256', 'Environment', 'Verdict', 'Score', 'Status', 'Submitted by', 'Submitted'];
    const lines = sortedRows.map((row) =>
      [
        row.fileName,
        row.sha256,
        row.environment,
        row.verdict ?? '',
        row.score ?? '',
        STATUS_LABEL[row.status],
        row.submittedBy,
        row.submitted,
      ]
        .map(csvCell)
        .join(',')
    );
    const blob = new Blob([[header.map(csvCell).join(','), ...lines].join('\n')], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'detonations.csv';
    link.click();
    URL.revokeObjectURL(url);
  }, [sortedRows]);

  const deleteRows = useCallback((toDelete: DetonationRow[]) => {
    const ids = toDelete.map((row) => row.id);
    setDeletedIds((current) => [...current, ...ids]);
    setSelectedRows((current) => current.filter((row) => !ids.includes(row.id)));
  }, []);

  const handleSubmit = useCallback(() => {
    setIsSubmitModalOpen(false);
    openDetonationFlyout();
  }, [openDetonationFlyout]);

  const appMenu = useMemo<AppHeaderProps['menu']>(
    () => ({
      primaryActionItem: {
        id: 'detonateSubmitFileUrl',
        label: i18n.SUBMIT_FILE_URL,
        iconType: 'plus',
        run: () => setIsSubmitModalOpen(true),
        testId: 'detonateSubmitFileUrl',
      },
      items: [],
    }),
    []
  );

  const columns = useMemo<Array<EuiBasicTableColumn<DetonationRow>>>(
    () => [
      {
        field: 'fileName',
        name: i18n.COLUMN_FILE,
        render: (fileName: string, row: DetonationRow) => (
          <EuiLink
            onClick={() =>
              openDetonationFlyout({
                skipDetonation: true,
                noAiSummary: row.noAiSummary,
                status: row.status,
                fileName: row.fileName,
              })
            }
            data-test-subj="detonateRowLink"
          >
            {fileName}
          </EuiLink>
        ),
      },
      {
        field: 'sha256',
        name: i18n.COLUMN_HASH,
        width: '210px',
        render: (sha256: string) => <HashCell hash={sha256} />,
      },
      {
        field: 'verdict',
        name: i18n.COLUMN_VERDICT,
        render: (verdict: DetonationVerdict | undefined, row: DetonationRow) =>
          verdict ? (
            <EuiBadge color={VERDICT_COLOR[verdict]} data-test-subj="detonateVerdict">
              {`${verdict} · ${row.score ?? ''}`}
            </EuiBadge>
          ) : (
            '—'
          ),
      },
      {
        field: 'status',
        name: i18n.COLUMN_STATUS,
        render: (_status: DetonationStatus, row: DetonationRow) => <StatusCell row={row} />,
      },
      {
        field: 'submittedBy',
        name: i18n.COLUMN_DETONATION,
        render: (submittedBy: string, row: DetonationRow) => (
          <EuiFlexGroup
            gutterSize="s"
            alignItems="center"
            responsive={false}
            data-test-subj={`detonateOrigin-${row.origin}`}
          >
            <EuiFlexItem grow={false}>
              {row.origin === 'auto' ? (
                <EuiAvatar name={submittedBy} iconType="bolt" color="subdued" size="s" />
              ) : (
                <EuiAvatar name={submittedBy} initials={submittedBy.charAt(0)} size="s" />
              )}
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="s">{submittedBy}</EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        ),
      },
      { field: 'environment', name: i18n.COLUMN_ENVIRONMENT },
      {
        field: 'submitted',
        name: i18n.COLUMN_SUBMITTED,
        render: (submitted: string) => (
          <FormattedDate value={submitted} year="numeric" month="short" day="numeric" />
        ),
      },
      {
        name: i18n.COLUMN_ACTIONS,
        width: '130px',
        actions: [
          {
            name: i18n.ACTION_VIEW_REPORT,
            description: i18n.ACTION_VIEW_REPORT_DESCRIPTION,
            icon: 'eye',
            type: 'icon',
            onClick: (row: DetonationRow) =>
              openDetonationFlyout({
                skipDetonation: true,
                noAiSummary: row.noAiSummary,
                status: row.status,
                fileName: row.fileName,
              }),
            'data-test-subj': 'detonateActionViewReport',
          },
          {
            name: i18n.ACTION_VIEW_CASE,
            description: i18n.ACTION_VIEW_CASE_DESCRIPTION,
            icon: 'briefcase',
            type: 'icon',
            enabled: (row: DetonationRow) => Boolean(row.caseName),
            onClick: () =>
              application.navigateToApp(APP_UI_ID, { deepLinkId: SecurityPageName.case }),
            'data-test-subj': 'detonateActionViewCase',
          },
          {
            name: i18n.ACTION_REDETONATE,
            description: i18n.ACTION_REDETONATE_DESCRIPTION,
            icon: 'refresh',
            type: 'icon',
            enabled: (row: DetonationRow) => !isRunning(row),
            onClick: () => openDetonationFlyout(),
            'data-test-subj': 'detonateActionRedetonate',
          },
          {
            name: i18n.ACTION_DELETE,
            description: i18n.ACTION_DELETE_DESCRIPTION,
            icon: 'trash',
            color: 'danger',
            type: 'icon',
            onClick: (row: DetonationRow) => setRowsToDelete([row]),
            'data-test-subj': 'detonateActionDelete',
          },
        ],
      },
    ],
    [openDetonationFlyout, application]
  );

  // Columns picked in the toolbar. The actions column is always shown. The data columns that can
  // be sorted get sortable headers.
  const visibleColumns = useMemo(
    () =>
      columns
        .filter((column) => !('field' in column) || visibleIds.includes(String(column.field)))
        .map((column) =>
          'field' in column && SORT_FIELDS.some((f) => f.id === String(column.field))
            ? { ...column, sortable: true }
            : column
        ),
    [columns, visibleIds]
  );

  return (
    <SecuritySolutionPageWrapper
      data-test-subj={DETONATE_PAGE_TEST_ID}
      css={{ '[data-test-subj="appHeader"]': { borderBottom: 'none' } }}
    >
      <SecurityAppHeader title={i18n.PAGE_TITLE} menu={appMenu} spacing="compact" />
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
        <EuiFlexItem>
          <EuiFieldSearch
            fullWidth
            isClearable
            placeholder={i18n.SEARCH_PLACEHOLDER}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            inputRef={(node) => {
              searchRef.current = node;
            }}
            aria-label={i18n.SEARCH_PLACEHOLDER}
            data-test-subj="detonateSearch"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <DetonateFilters
            value={filters}
            onChange={setFilters}
            timeRange={timeRange}
            onTimeRangeChange={setTimeRange}
            verdictOptions={verdictOptions}
            submitterOptions={submitterOptions}
            statusOptions={statusOptions}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      <DetonateWidgets rows={rows} />
      <EuiSpacer size="m" />
      {selectedRows.length > 0 && (
        <>
          <EuiFlexGroup
            gutterSize="s"
            alignItems="center"
            responsive={false}
            data-test-subj="detonateBulkActions"
          >
            <EuiFlexItem grow={false}>
              <EuiText size="s">{i18n.SELECTED_COUNT(selectedRows.length)}</EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                iconType="refresh"
                isDisabled={selectedRows.some(isRunning)}
                onClick={() => {
                  openDetonationFlyout();
                  setSelectedRows([]);
                }}
                data-test-subj="detonateBulkRedetonate"
              >
                {i18n.ACTION_REDETONATE}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                color="danger"
                iconType="trash"
                onClick={() => setRowsToDelete(selectedRows)}
                data-test-subj="detonateBulkDelete"
              >
                {i18n.ACTION_DELETE}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="s" />
        </>
      )}
      <div
        css={
          isFullScreen
            ? {
                position: 'fixed',
                inset: 0,
                zIndex: 6000,
                overflow: 'auto',
                padding: euiTheme.size.l,
                background: euiTheme.colors.emptyShade,
              }
            : undefined
        }
        data-test-subj="detonateTableSection"
      >
        <DetonateTableToolbar
          fields={TOGGLEABLE_FIELDS}
          visibleIds={visibleIds}
          onVisibleIdsChange={setVisibleIds}
          sortFields={SORT_FIELDS}
          sort={sort}
          onSortChange={setSort}
          count={filteredRows.length}
          lastUpdated={lastUpdated}
          now={updatedTick}
          groupBy={groupBy}
          onGroupByChange={setGroupBy}
          density={density}
          onDensityChange={setDensity}
          isFullScreen={isFullScreen}
          onToggleFullScreen={() => setIsFullScreen((current) => !current)}
          onExport={exportRows}
          inspectContent={{
            search: searchTerm,
            timeRange,
            filters,
            sort,
            groupBy,
            columns: visibleIds,
            total: filteredRows.length,
          }}
        />
        {groups.map((group) => {
          const groupIds = new Set(group.rows.map((row) => row.id));
          return (
            <React.Fragment key={group.key}>
              {groupBy.length > 0 && (
                <>
                  <EuiSpacer size="m" />
                  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <EuiText size="s">
                        <strong>{group.title}</strong>
                      </EuiText>
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiBadge color="hollow">{group.rows.length}</EuiBadge>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                  <EuiSpacer size="xs" />
                </>
              )}
              <EuiBasicTable
                tableCaption={i18n.TABLE_CAPTION}
                items={group.rows}
                columns={visibleColumns}
                itemId="id"
                tableLayout="auto"
                compressed={density === 'compact'}
                sorting={{
                  sort: sort
                    ? { field: sort.field as keyof DetonationRow, direction: sort.direction }
                    : undefined,
                }}
                onChange={({ sort: nextSort }) =>
                  setSort(nextSort ? { field: String(nextSort.field), direction: nextSort.direction } : null)
                }
                selection={{
                  selected: selectedRows.filter((row) => groupIds.has(row.id)),
                  onSelectionChange: (selection) =>
                    setSelectedRows((current) => [
                      ...current.filter((row) => !groupIds.has(row.id)),
                      ...selection,
                    ]),
                  selectable: () => true,
                  selectableMessage: () => '',
                }}
              />
            </React.Fragment>
          );
        })}
      </div>
      {rowsToDelete.length > 0 && (
        <EuiConfirmModal
          title={i18n.DELETE_CONFIRM_TITLE(rowsToDelete.length)}
          onCancel={() => setRowsToDelete([])}
          onConfirm={() => {
            deleteRows(rowsToDelete);
            setRowsToDelete([]);
          }}
          cancelButtonText={i18n.DELETE_CONFIRM_CANCEL}
          confirmButtonText={i18n.ACTION_DELETE}
          buttonColor="danger"
          defaultFocusedButton="cancel"
          data-test-subj="detonateDeleteConfirmModal"
        >
          <p>
            {rowsToDelete.length === 1
              ? i18n.DELETE_CONFIRM_BODY_ONE(rowsToDelete[0].fileName)
              : i18n.DELETE_CONFIRM_BODY_MANY(rowsToDelete.length)}
          </p>
        </EuiConfirmModal>
      )}
      {isSubmitModalOpen && (
        <DetonateSubmitModal onClose={() => setIsSubmitModalOpen(false)} onSubmit={handleSubmit} />
      )}
    </SecuritySolutionPageWrapper>
  );
});

DetonatePage.displayName = 'DetonatePage';
