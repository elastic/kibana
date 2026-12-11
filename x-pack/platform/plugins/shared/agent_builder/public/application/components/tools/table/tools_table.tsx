/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CriteriaWithPagination, EuiInMemoryTableProps } from '@elastic/eui';
import { Comparators, EuiInMemoryTable, EuiSkeletonText, EuiText, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import type { ToolDefinition } from '@kbn/agent-builder-common';
import { AGENT_BUILDER_EVENT_TYPES, AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useKibana } from '../../../hooks/use_kibana';
import { useToolsService } from '../../../hooks/tools/use_tools';
import { labels } from '../../../utils/i18n';
import { useToolsTableColumns } from './tools_table_columns';
import { ToolsTableHeader } from './tools_table_header';
import { toolQuickActionsHoverStyles } from './tools_table_quick_actions';
import { useToolsTableSearch } from './tools_table_search';

export const AgentBuilderToolsTable = memo(() => {
  const { euiTheme } = useEuiTheme();
  const {
    services: { analytics },
  } = useKibana();
  const { tools, isLoading: isLoadingTools, error: toolsError } = useToolsService();
  const [tablePageIndex, setTablePageIndex] = useState(0);
  const [tablePageSize, setTablePageSize] = useState(10);
  // `undefined` is EUI's neutral sort (third click on the column header): items keep their original order.
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc' | undefined>('asc');
  const [selectedTools, setSelectedTools] = useState<ToolDefinition[]>([]);
  const { searchConfig, results: tableTools } = useToolsTableSearch();
  const columns = useToolsTableColumns();
  const hasFiredListViewRef = useRef(false);

  useEffect(() => {
    if (!isLoadingTools && !hasFiredListViewRef.current) {
      hasFiredListViewRef.current = true;
      analytics.reportEvent(AGENT_BUILDER_EVENT_TYPES.ManageEntityListView, {
        entity_type: AGENT_BUILDER_UI_EBT.entity.TOOL,
        entity_count: tools.length,
      });
    }
  }, [isLoadingTools, tools.length, analytics]);

  useEffect(() => {
    setTablePageIndex(0);
  }, [tableTools]);

  // Drop selected tools that no longer exist (e.g. after a delete).
  const existingSelectedTools = useMemo(() => {
    const selectedIds = new Set(selectedTools.map((tool) => tool.id));
    return tools.filter((tool) => selectedIds.has(tool.id));
  }, [tools, selectedTools]);

  // Mirror EUI's sort so currentPageTools always aligns with the displayed page.
  const sortedTableTools = useMemo(
    () =>
      sortDirection
        ? [...tableTools].sort(
            Comparators.property<ToolDefinition>('id', Comparators.default(sortDirection))
          )
        : tableTools,
    [tableTools, sortDirection]
  );

  const currentPageTools = useMemo(
    () =>
      sortedTableTools.slice(tablePageIndex * tablePageSize, (tablePageIndex + 1) * tablePageSize),
    [sortedTableTools, tablePageIndex, tablePageSize]
  );

  // Refs keep handleSelectionChange stable; a new callback recreates the selection
  // object, which causes EUI's class component to loop via componentDidUpdate.
  const selectedToolsRef = useRef(existingSelectedTools);
  selectedToolsRef.current = existingSelectedTools;
  const currentPageToolsRef = useRef(currentPageTools);
  currentPageToolsRef.current = currentPageTools;

  const handleSelectionChange = useCallback((newSelection: ToolDefinition[]) => {
    // Preserve off-page selections and merge with the current-page change.
    const currentPageIds = new Set(currentPageToolsRef.current.map((tool) => tool.id));
    const offPageSelected = selectedToolsRef.current.filter((tool) => !currentPageIds.has(tool.id));
    setSelectedTools([...offPageSelected, ...newSelection]);
  }, []);

  // Only pass current-page items: EUI's getDerivedStateFromProps calls onSelectionChange for any selected item not in items[], wiping off-page selections.
  const selectedCurrentPageTools = useMemo(() => {
    const selectedIds = new Set(existingSelectedTools.map((tool) => tool.id));
    return currentPageTools.filter((tool) => selectedIds.has(tool.id));
  }, [currentPageTools, existingSelectedTools]);

  const selection: EuiInMemoryTableProps<ToolDefinition>['selection'] = useMemo(
    () => ({
      selectable: (tool) => !tool.readonly,
      onSelectionChange: handleSelectionChange,
      selected: selectedCurrentPageTools,
    }),
    [handleSelectionChange, selectedCurrentPageTools]
  );

  return (
    <EuiInMemoryTable
      tableCaption={labels.tools.toolsTableCaption(tools.length)}
      data-test-subj="agentBuilderToolsTable"
      css={css`
        border-top: 1px solid ${euiTheme.colors.borderBaseSubdued};
        table {
          background-color: transparent; /* Ensure top border visibility */
        }
        ${toolQuickActionsHoverStyles}
      `}
      childrenBetween={
        <ToolsTableHeader
          isLoading={isLoadingTools}
          pageIndex={tablePageIndex}
          pageSize={tablePageSize}
          tools={tableTools}
          total={tools.length}
          selectedTools={existingSelectedTools}
          setSelectedTools={setSelectedTools}
        />
      }
      loading={isLoadingTools}
      columns={columns}
      items={tableTools}
      itemId="id"
      error={toolsError ? labels.tools.listToolsErrorMessage : undefined}
      search={searchConfig}
      onTableChange={({ page, sort }: CriteriaWithPagination<ToolDefinition>) => {
        // EuiBasicTable clears selection before firing onChange on page and sort changes.
        // Capture now and restore below; React batches both calls so this one wins.
        const selectionToRestore = selectedToolsRef.current;
        setSortDirection(sort?.direction);
        if (page) {
          setTablePageIndex(page.index);
          if (page.size !== tablePageSize) {
            setTablePageSize(page.size);
            setTablePageIndex(0);
          }
        }
        setSelectedTools(selectionToRestore);
      }}
      pagination={{
        pageIndex: tablePageIndex,
        pageSize: tablePageSize,
        pageSizeOptions: [10, 25, 50, 100],
        showPerPageOptions: true,
      }}
      rowProps={(tool) => ({
        'data-test-subj': `agentBuilderToolsTableRow-${tool.id}`,
      })}
      selection={selection}
      // `true` keeps the column sortable with no active sort, matching EUI's neutral sort.
      sorting={sortDirection ? { sort: { field: 'id', direction: sortDirection } } : true}
      noItemsMessage={
        isLoadingTools ? (
          <EuiSkeletonText lines={1} />
        ) : (
          <EuiText component="p" size="s" textAlign="center" color="subdued">
            {tools.length > 0 && tableTools.length === 0
              ? labels.tools.noEsqlToolsMatchMessage
              : labels.tools.noEsqlToolsMessage}
          </EuiText>
        )
      }
    />
  );
});
