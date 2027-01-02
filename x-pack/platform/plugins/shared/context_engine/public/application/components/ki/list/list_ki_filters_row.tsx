/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import React, { useMemo } from 'react';
import type { KiListSort } from '../../../../../common/ki_list_sort';
import type { ListKiStatusFilterValue } from './list_ki_helpers';
import { ListKiSearchBox } from './list_ki_search_box';
import { ListKiSortSelect } from './list_ki_sort_select';
import {
  KNOWLEDGE_DOCUMENTS_LIST_COLUMN,
  KNOWLEDGE_DOCUMENTS_NARROW_MEDIA,
} from './list_ki_panel_styles';
import { ListKiStatusFilter } from './list_ki_status_filter';

interface ListKiFiltersRowProps {
  searchText: string;
  isSearchLoading?: boolean;
  onSearchTextChange: (value: string) => void;
  onSearchSubmit: (value: string) => void;
  statusFilter: ListKiStatusFilterValue;
  onStatusFilterChange: (status: ListKiStatusFilterValue) => void;
  sort: KiListSort;
  onSortChange: (sort: KiListSort) => void;
}

export const ListKiFiltersRow = ({
  searchText,
  isSearchLoading = false,
  onSearchTextChange,
  onSearchSubmit,
  statusFilter,
  onStatusFilterChange,
  sort,
  onSortChange,
}: ListKiFiltersRowProps) => {
  const { euiTheme } = useEuiTheme();
  const styles = useMemo(
    () => ({
      // The search box is as wide as the tree below it (same column and gap). The status and
      // sort selects keep their own width and sit at the right end of the row.
      row: css({
        display: 'grid',
        gridTemplateColumns: `${KNOWLEDGE_DOCUMENTS_LIST_COLUMN} minmax(0, 1fr)`,
        alignItems: 'center',
        gap: euiTheme.size.base,
        [KNOWLEDGE_DOCUMENTS_NARROW_MEDIA]: {
          gridTemplateColumns: 'minmax(0, 1fr)',
        },
      }),
      search: css({
        minWidth: 0,
      }),
      filters: css({
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
        gap: `${euiTheme.size.s} ${euiTheme.size.m}`,
      }),
    }),
    [euiTheme]
  );

  return (
    <div css={styles.row} data-test-subj="contextListKiFilters">
      <div css={styles.search}>
        <ListKiSearchBox
          value={searchText}
          isLoading={isSearchLoading}
          onChange={onSearchTextChange}
          onCommit={onSearchSubmit}
        />
      </div>
      <div css={styles.filters}>
        <div>
          <ListKiStatusFilter
            statusFilter={statusFilter}
            onStatusFilterChange={onStatusFilterChange}
          />
        </div>
        <div>
          <ListKiSortSelect sort={sort} onSortChange={onSortChange} />
        </div>
      </div>
    </div>
  );
};
