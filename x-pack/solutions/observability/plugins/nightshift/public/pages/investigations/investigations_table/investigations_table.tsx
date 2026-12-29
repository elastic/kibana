/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useHistory } from 'react-router-dom';
import {
  EuiBasicTable,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  useEuiTheme,
  type CriteriaWithPagination,
} from '@elastic/eui';
import {
  ContentListProvider,
  ContentListToolbar,
  useContentListItems,
  useContentListPagination,
  useContentListSort,
  useFilterToggle,
  type ContentListFeatures,
} from '@kbn/content-list';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { useCanManageInvestigations } from '@kbn/agentic-investigations-plugin/public';
import { NightshiftTimeRangePicker } from '../../../components/ui/time_range_picker';
import { useInvestigationAssignees } from '../../../components/entities/investigation/use_investigation_assignees';
import {
  useInvestigationsTimeRange,
  type InvestigationsTimeRange,
} from '../../../components/entities/investigation/use_investigations_time_range';
import {
  INVESTIGATIONS_TABLE_DEFAULT_SORT,
  SEVERITY_FILTER_ID,
  STATUS_FILTER_ID,
  isInvestigationTableItem,
  useInvestigationsTableDataSource,
  useRefetchOnInvestigationsInvalidate,
  type CreatedWindow,
} from '../../../data/investigations/investigations_table_data_source';
import { BulkActions } from './bulk_actions';
import { SEVERITY_COLUMN_FIELD, getInvestigationsTableColumns } from './columns';
import {
  AssigneeFilter,
  INVESTIGATIONS_TABLE_FIELDS,
  ImpactFilter,
  SeverityFilter,
  StatusFilter,
} from './filters';
import { TABLE_TRANSLATIONS as t } from './translations';

const CONTENT_LIST_ID = 'nightshiftInvestigations';
const PAGE_QUERY_PARAM = 'page';
const MAX_VISIBLE_ASSIGNEES = 1;

const LABELS = {
  entity: t.entity,
  entityPlural: t.entityPlural,
  searchPlaceholder: t.searchPlaceholder,
};

const FEATURES: ContentListFeatures = {
  sorting: {
    initialSort: INVESTIGATIONS_TABLE_DEFAULT_SORT,
    fields: [
      { field: 'title', name: t.columnInvestigation },
      { field: 'severity', name: t.columnSeverity },
      { field: 'created_at', name: t.columnCreated },
      { field: 'updated_at', name: t.columnUpdated },
    ],
  },
  pagination: { initialPageSize: 20, pageSizeOptions: [10, 20, 25, 50] },
  search: { initialSearch: `${STATUS_FILTER_ID}:open` },
  fields: INVESTIGATIONS_TABLE_FIELDS,
  selection: false,
};

const TABLE_SORT_FIELDS: Record<string, keyof InvestigationSummary> = {
  title: 'title',
  severity: SEVERITY_COLUMN_FIELD,
  created_at: 'created_at',
  updated_at: 'updated_at',
};
const toSortField = (field: string) => (field === SEVERITY_COLUMN_FIELD ? 'severity' : field);

const isRowBodyClick = ({ target, currentTarget }: React.MouseEvent<HTMLElement>) =>
  target instanceof Element &&
  currentTarget.contains(target) &&
  !target.closest('a, button, input, label, [role="button"]');

/** Keeps the Content List page index in the `page` URL param, which Content List does not sync. */
const usePageIndexInUrl = (pageIndex: number, setPageIndex: (index: number) => void) => {
  const history = useHistory();
  const isHydrated = useRef(false);

  useEffect(() => {
    const params = new URLSearchParams(history.location.search);
    if (!isHydrated.current) {
      isHydrated.current = true;
      const page = Number(params.get(PAGE_QUERY_PARAM));
      if (Number.isInteger(page) && page > 1) {
        setPageIndex(page - 1);
        return;
      }
    }
    if (pageIndex > 0) {
      params.set(PAGE_QUERY_PARAM, String(pageIndex + 1));
    } else {
      params.delete(PAGE_QUERY_PARAM);
    }
    const search = params.toString();
    if (search !== new URLSearchParams(history.location.search).toString()) {
      history.replace({ search });
    }
  }, [history, pageIndex, setPageIndex]);
};

export interface InvestigationsTableProps {
  onInvestigationClick: (investigation: InvestigationSummary) => void;
  renderRowActions?: (investigation: InvestigationSummary) => React.ReactNode;
}

interface TableBodyProps extends InvestigationsTableProps {
  timeRange: InvestigationsTimeRange;
  setTimeRange: (timeRange: InvestigationsTimeRange) => void;
  refreshWindow: () => boolean;
  createdWindow: CreatedWindow;
}

const TableBody = ({
  onInvestigationClick,
  renderRowActions,
  timeRange,
  setTimeRange,
  refreshWindow,
  createdWindow,
}: TableBodyProps) => {
  const { euiTheme } = useEuiTheme();
  const { items, totalItems, isFetching, error, refetch } = useContentListItems();
  const { pageIndex, pageSize, pageSizeOptions, setPageIndex, setPageSize } =
    useContentListPagination();
  const { field: sortField, direction: sortDirection, setSort } = useContentListSort();

  useRefetchOnInvestigationsInvalidate(refetch);
  usePageIndexInUrl(pageIndex, setPageIndex);

  const previousWindow = useRef(createdWindow);
  useEffect(() => {
    if (previousWindow.current === createdWindow) {
      return;
    }
    previousWindow.current = createdWindow;
    if (pageIndex === 0) {
      refetch();
    } else {
      setPageIndex(0);
    }
  }, [createdWindow, pageIndex, refetch, setPageIndex]);

  const investigations = useMemo(
    () => items.filter(isInvestigationTableItem).map(({ investigation }) => investigation),
    [items]
  );
  const canManage = useCanManageInvestigations();
  const [selected, setSelected] = useState<InvestigationSummary[]>([]);
  useEffect(() => {
    setSelected((prev) => investigations.filter(({ id }) => prev.some((item) => item.id === id)));
  }, [investigations]);
  const renderAssignees = useInvestigationAssignees(investigations, {
    buttonIconSize: 'xs',
    maxVisibleAvatars: MAX_VISIBLE_ASSIGNEES,
  });
  const toggleSeverity = useFilterToggle(SEVERITY_FILTER_ID);
  const columns = getInvestigationsTableColumns({
    onInvestigationClick,
    onSeverityClick: toggleSeverity,
    renderAssignees,
    renderRowActions,
  });

  const onTableChange = ({ page, sort }: CriteriaWithPagination<InvestigationSummary>) => {
    const nextSortField = sort ? toSortField(String(sort.field)) : sortField;
    if (sort && (nextSortField !== sortField || sort.direction !== sortDirection)) {
      setSort(nextSortField, sort.direction);
      return;
    }
    if (page.size !== pageSize) {
      setPageSize(page.size);
    } else if (page.index !== pageIndex) {
      setPageIndex(page.index);
    }
  };

  const first = pageIndex * pageSize + 1;
  const last = Math.min(totalItems, (pageIndex + 1) * pageSize);

  return (
    <>
      <div
        css={{
          position: 'sticky',
          top: 0,
          zIndex: euiTheme.levels.header,
          background: euiTheme.colors.backgroundBasePlain,
          paddingBlockEnd: euiTheme.size.s,
        }}
      >
        <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
          <EuiFlexItem css={{ minWidth: 240 }}>
            <ContentListToolbar>
              <ContentListToolbar.Filters>
                <StatusFilter />
                <ImpactFilter />
                <SeverityFilter />
                <AssigneeFilter />
              </ContentListToolbar.Filters>
            </ContentListToolbar>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <NightshiftTimeRangePicker
              start={timeRange.from}
              end={timeRange.to}
              onChange={({ start, end }) => setTimeRange({ from: start, to: end })}
              showRefreshButton
              onRefresh={() => {
                if (!refreshWindow()) {
                  refetch();
                }
                return true;
              }}
              data-test-subj="nightshiftInvestigationsTableTimeRange"
            />
          </EuiFlexItem>
        </EuiFlexGroup>
        <div css={{ marginBlockStart: euiTheme.size.m, minHeight: euiTheme.size.l }}>
          {selected.length > 0 ? (
            <BulkActions
              selected={selected}
              onDone={(clearSelection) => {
                if (clearSelection) {
                  setSelected([]);
                }
                refetch();
              }}
            />
          ) : (
            <EuiText size="xs" color="subdued" data-test-subj="nightshiftInvestigationsTableCount">
              {totalItems > last - first + 1
                ? t.showing(first, last, totalItems)
                : t.showingAll(totalItems)}
            </EuiText>
          )}
        </div>
      </div>
      <EuiBasicTable
        tableCaption={t.caption}
        items={investigations}
        itemId="id"
        columns={columns}
        selection={
          canManage
            ? {
                selected,
                onSelectionChange: setSelected,
                selectableMessage: (_selectable, { title }) => t.selectRow(title || t.untitled),
              }
            : undefined
        }
        loading={isFetching}
        pagination={{ pageIndex, pageSize, totalItemCount: totalItems, pageSizeOptions }}
        sorting={{
          sort: { field: TABLE_SORT_FIELDS[sortField] ?? 'updated_at', direction: sortDirection },
        }}
        onChange={onTableChange}
        rowProps={(investigation) => ({
          style: { cursor: 'pointer' },
          onClick: (event: React.MouseEvent<HTMLElement>) => {
            if (isRowBodyClick(event)) {
              onInvestigationClick(investigation);
            }
          },
        })}
        noItemsMessage={
          <EuiEmptyPrompt
            titleSize="xs"
            title={<h3>{t.noMatchesTitle}</h3>}
            body={<p>{t.noMatchesBody}</p>}
          />
        }
        error={error ? t.loadError : undefined}
      />
    </>
  );
};

export const InvestigationsTable = (props: InvestigationsTableProps) => {
  const { timeRange, updatedWindow, setTimeRange, refreshWindow } = useInvestigationsTimeRange();
  const createdWindow = useMemo(
    () => ({
      createdAfter: updatedWindow.updatedAfter,
      createdBefore: updatedWindow.updatedBefore,
    }),
    [updatedWindow]
  );
  const dataSource = useInvestigationsTableDataSource(createdWindow);

  return (
    <div data-test-subj="nightshiftInvestigationsTable">
      <ContentListProvider
        id={CONTENT_LIST_ID}
        queryKeyScope={CONTENT_LIST_ID}
        labels={LABELS}
        dataSource={dataSource}
        features={FEATURES}
      >
        <TableBody
          {...props}
          timeRange={timeRange}
          setTimeRange={setTimeRange}
          refreshWindow={refreshWindow}
          createdWindow={createdWindow}
        />
      </ContentListProvider>
    </div>
  );
};
