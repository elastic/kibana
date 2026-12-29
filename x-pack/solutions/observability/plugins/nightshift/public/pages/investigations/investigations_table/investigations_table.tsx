/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiBasicTable,
  EuiEmptyPrompt,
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
  type ContentListFeatures,
} from '@kbn/content-list';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import {
  INVESTIGATIONS_TABLE_DEFAULT_SORT,
  isInvestigationTableItem,
  useInvestigationsTableDataSource,
  useRefetchOnInvestigationsInvalidate,
} from '../../../data/investigations/investigations_table_data_source';
import { getInvestigationsTableColumns } from './columns';
import { TABLE_TRANSLATIONS as t } from './translations';

const CONTENT_LIST_ID = 'nightshiftInvestigations';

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
      { field: 'created_at', name: t.columnCreated },
      { field: 'updated_at', name: t.columnUpdated },
    ],
  },
  pagination: { initialPageSize: 20, pageSizeOptions: [10, 20, 25, 50] },
  search: true,
  selection: false,
};

const TABLE_SORT_FIELDS: Record<string, keyof InvestigationSummary> = {
  title: 'title',
  created_at: 'created_at',
  updated_at: 'updated_at',
};

const isRowBodyClick = ({ target, currentTarget }: React.MouseEvent<HTMLElement>) =>
  target instanceof Element &&
  currentTarget.contains(target) &&
  !target.closest('a, button, input, label, [role="button"]');

export interface InvestigationsTableProps {
  onInvestigationClick: (investigation: InvestigationSummary) => void;
  renderRowActions?: (investigation: InvestigationSummary) => React.ReactNode;
}

const TableBody = ({ onInvestigationClick, renderRowActions }: InvestigationsTableProps) => {
  const { euiTheme } = useEuiTheme();
  const { items, totalItems, isFetching, error, refetch } = useContentListItems();
  const { pageIndex, pageSize, pageSizeOptions, setPageIndex, setPageSize } =
    useContentListPagination();
  const { field: sortField, direction: sortDirection, setSort } = useContentListSort();

  useRefetchOnInvestigationsInvalidate(refetch);

  const investigations = useMemo(
    () => items.filter(isInvestigationTableItem).map(({ investigation }) => investigation),
    [items]
  );
  const columns = getInvestigationsTableColumns({ onInvestigationClick, renderRowActions });

  const onTableChange = ({ page, sort }: CriteriaWithPagination<InvestigationSummary>) => {
    const nextSortField = sort ? String(sort.field) : sortField;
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
        <ContentListToolbar />
        <EuiText
          size="xs"
          color="subdued"
          css={{ marginBlockStart: euiTheme.size.m, minHeight: euiTheme.size.l }}
          data-test-subj="nightshiftInvestigationsTableCount"
        >
          {totalItems > last - first + 1
            ? t.showing(first, last, totalItems)
            : t.showingAll(totalItems)}
        </EuiText>
      </div>
      <EuiBasicTable
        tableCaption={t.caption}
        items={investigations}
        itemId="id"
        columns={columns}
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
  const dataSource = useInvestigationsTableDataSource();

  return (
    <div data-test-subj="nightshiftInvestigationsTable">
      <ContentListProvider
        id={CONTENT_LIST_ID}
        queryKeyScope={CONTENT_LIST_ID}
        labels={LABELS}
        dataSource={dataSource}
        features={FEATURES}
      >
        <TableBody {...props} />
      </ContentListProvider>
    </div>
  );
};
