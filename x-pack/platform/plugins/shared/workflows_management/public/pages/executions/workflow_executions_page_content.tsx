/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer } from '@elastic/eui';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import type { Filter, Query, TimeRange } from '@kbn/es-query';
import { i18n } from '@kbn/i18n';
import { useUiSetting } from '@kbn/kibana-react-plugin/public';
import type { ExecutionRunAsMode } from '@kbn/workflows';
import { WORKFLOWS_UI_SHOW_EXECUTOR_SETTING_ID } from '@kbn/workflows/common/constants';
import { useWorkflowExecutionRerun } from './use_workflow_executions_bulk_actions';
import { useWorkflowExecutionsPageFilters } from './use_workflow_executions_page_filters';
import { WorkflowExecutionDetailFlyout } from './workflow_execution_detail_flyout';
import { createWorkflowExecutionsDataView } from './workflow_executions_data_view';
import { WorkflowExecutionsFilters } from './workflow_executions_filters';
import { WorkflowExecutionsSearchBar } from './workflow_executions_search_bar';
import { isUnsupportedFilter } from './workflow_executions_search_query';
import { WorkflowExecutionsTable } from './workflow_executions_table';
import { useKibana } from '../../hooks/use_kibana';
import { useSpaceId } from '../../hooks/use_space_id';
import { useTelemetry } from '../../hooks/use_telemetry';
import { useWorkflowUrlState } from '../../hooks/use_workflow_url_state';

const DEFAULT_TIME_RANGE: TimeRange = {
  from: 'now-24h',
  to: 'now',
};

const DEFAULT_QUERY: Query = {
  query: '',
  language: 'kuery',
};

const DEFAULT_REFRESH_INTERVAL_MS = 5_000;

/**
 * Deselecting is a consequence of the filter change, not a navigation the user asked for, and the
 * filters themselves are not in the URL — so it must replace, or Back restores the execution
 * against filters that no longer match it.
 */
const clearSelectedExecutionIfChanged = (
  previousKeyRef: React.MutableRefObject<string | null>,
  nextKey: string,
  clearSelectedExecution: () => void
) => {
  if (previousKeyRef.current !== null && previousKeyRef.current !== nextKey) {
    clearSelectedExecution();
  }
  previousKeyRef.current = nextKey;
};

export const WorkflowExecutionsPageContent = React.memo(() => {
  const { fieldFormats, notifications } = useKibana().services;
  const showExecutor = useUiSetting<boolean>(WORKFLOWS_UI_SHOW_EXECUTOR_SETTING_ID, true);
  const spaceId = useSpaceId();
  const telemetry = useTelemetry();
  const dataView = useMemo(
    () => createWorkflowExecutionsDataView(fieldFormats, showExecutor),
    [fieldFormats, showExecutor]
  );

  const [query, setQuery] = useState<Query>(DEFAULT_QUERY);
  const [submittedQuery, setSubmittedQuery] = useState<Query>(DEFAULT_QUERY);
  const [timeRange, setTimeRange] = useState<TimeRange>(DEFAULT_TIME_RANGE);
  const [controlFilters, setControlFilters] = useState<Filter[]>([]);
  const [runAsMode, setRunAsMode] = useState<ExecutionRunAsMode | undefined>(undefined);
  const [searchBarFilters, setSearchBarFilters] = useState<Filter[]>([]);
  const [isRefreshPaused, setIsRefreshPaused] = useState(false);
  const [refreshIntervalMs, setRefreshIntervalMs] = useState(DEFAULT_REFRESH_INTERVAL_MS);
  const { selectedExecutionId, setSelectedExecution } = useWorkflowUrlState();
  const rerunExecution = useWorkflowExecutionRerun({ setSelectedExecution });
  const { applyWorkflowIdFilter, controlsUrlState, onFilterGroupInit, setControlsUrlState } =
    useWorkflowExecutionsPageFilters();
  const previousSubmittedSearchKey = useRef<string | null>(null);
  const previousControlFiltersKey = useRef<string | null>(null);
  const previousRunAsModeKey = useRef<string | null>('');
  const previousSearchBarFiltersKey = useRef<string | null>(null);

  const combinedFilters = useMemo(
    () => [...controlFilters, ...searchBarFilters],
    [controlFilters, searchBarFilters]
  );

  const handleRefreshChange = useCallback(
    ({ isPaused, refreshInterval }: { isPaused: boolean; refreshInterval: number }) => {
      setIsRefreshPaused(isPaused);
      setRefreshIntervalMs(refreshInterval);
    },
    []
  );

  const handleQueryChange = useCallback(
    ({ query: nextQuery, dateRange }: { query?: Query; dateRange: TimeRange }) => {
      if (nextQuery) {
        setQuery(nextQuery);
      }
      setTimeRange(dateRange);
    },
    []
  );

  const handleQuerySubmit = useCallback(
    ({ query: nextQuery, dateRange }: { query?: Query; dateRange: TimeRange }) => {
      const nextQueryState = nextQuery ?? query;
      const prevKey = previousSubmittedSearchKey.current;
      const nextKey = JSON.stringify({ query: nextQueryState, dateRange });

      if (nextQuery) {
        setQuery(nextQuery);
        setSubmittedQuery(nextQuery);
      }
      setTimeRange(dateRange);

      if (prevKey !== nextKey) {
        const filterTypes: string[] = [];
        const queryString = String(nextQueryState?.query ?? '');
        if (queryString) {
          filterTypes.push('query');
        }
        if (dateRange.from !== DEFAULT_TIME_RANGE.from || dateRange.to !== DEFAULT_TIME_RANGE.to) {
          filterTypes.push('timeRange');
        }
        telemetry.reportWorkflowExecutionsFilterApplied({ filterTypes });

        if (queryString) {
          telemetry.reportWorkflowExecutionsSearchUsed({ hasQuery: true });
        }
      }

      clearSelectedExecutionIfChanged(previousSubmittedSearchKey, nextKey, () =>
        setSelectedExecution(null, { replace: true })
      );
    },
    [query, setSelectedExecution, telemetry]
  );

  const handleControlFiltersChange = useCallback(
    (filters: Filter[]) => {
      setControlFilters(filters);
      const nextKey = JSON.stringify(filters);
      if (previousControlFiltersKey.current !== nextKey && filters.length > 0) {
        const filterTypes = filters
          .map((f) => (f.meta?.key as string | undefined) ?? 'unknown')
          .filter(Boolean);
        telemetry.reportWorkflowExecutionsFilterApplied({ filterTypes });
      }
      clearSelectedExecutionIfChanged(previousControlFiltersKey, nextKey, () =>
        setSelectedExecution(null, { replace: true })
      );
    },
    [setSelectedExecution, telemetry]
  );

  const handleRunAsModeChange = useCallback(
    (nextMode: ExecutionRunAsMode | undefined) => {
      setRunAsMode(nextMode);
      const nextKey = nextMode ?? '';
      if (previousRunAsModeKey.current !== nextKey && nextMode) {
        telemetry.reportWorkflowExecutionsFilterApplied({ filterTypes: ['runAsMode'] });
      }
      clearSelectedExecutionIfChanged(previousRunAsModeKey, nextKey, () =>
        setSelectedExecution(null, { replace: true })
      );
    },
    [setSelectedExecution, telemetry]
  );

  const handleSearchBarFiltersUpdated = useCallback(
    (updatedFilters: Filter[]) => {
      // Filters that cannot be sent to the API are disabled so the pill does not claim to narrow the table.
      const hasUnsupported = updatedFilters.some(isUnsupportedFilter);
      const filters = hasUnsupported
        ? updatedFilters.map((f) =>
            isUnsupportedFilter(f) ? { ...f, meta: { ...f.meta, disabled: true } } : f
          )
        : updatedFilters;
      if (hasUnsupported) {
        notifications.toasts.addWarning(
          i18n.translate('workflows.executionsPage.unsupportedFilterWarning', {
            defaultMessage:
              'Some filters cannot be applied to the executions list and were disabled. Use a KQL query instead.',
          })
        );
      }
      setSearchBarFilters(filters);
      const nextKey = JSON.stringify(filters);
      if (previousSearchBarFiltersKey.current !== nextKey && filters.length > 0) {
        const filterTypes = filters
          .map((f) => (f.meta?.key as string | undefined) ?? 'unknown')
          .filter(Boolean);
        telemetry.reportWorkflowExecutionsFilterApplied({ filterTypes });
      }
      clearSelectedExecutionIfChanged(previousSearchBarFiltersKey, nextKey, () =>
        setSelectedExecution(null, { replace: true })
      );
    },
    [notifications.toasts, setSelectedExecution, telemetry]
  );

  const handleCloseExecution = useCallback(() => {
    setSelectedExecution(null);
  }, [setSelectedExecution]);

  const handleViewAllExecutionsForWorkflow = useCallback(
    (workflowId: string) => {
      applyWorkflowIdFilter(workflowId);
      setSelectedExecution(null, { replace: true });
    },
    [applyWorkflowIdFilter, setSelectedExecution]
  );

  const handleTimeRangeLinkClick = useCallback(() => {
    // Prefer focusing the date-range toggle so the user can narrow the window.
    // Fallbacks cover unified-search markup differences across versions.
    const datePickerTrigger =
      document.querySelector<HTMLElement>(
        '[data-test-subj="workflowExecutionsSearchBar"] [data-test-subj="superDatePickerToggleQuickMenuButton"]'
      ) ??
      document.querySelector<HTMLElement>(
        '[data-test-subj="workflowExecutionsSearchBar"] [data-test-subj="superDatePickerShowDatesButton"]'
      ) ??
      document.querySelector<HTMLElement>(
        '[data-test-subj="workflowExecutionsSearchBar"] [data-test-subj="superDatePickerstartDatePopoverButton"]'
      );

    if (datePickerTrigger) {
      datePickerTrigger.focus();
      datePickerTrigger.click();
    }

    // TODO: Wire a SearchBar/date-picker ref API when available instead of DOM query.
  }, []);

  return (
    <div data-test-subj="workflowExecutionsPageContent">
      <WorkflowExecutionsSearchBar
        dataView={dataView}
        filters={searchBarFilters}
        isRefreshPaused={isRefreshPaused}
        onFiltersUpdated={handleSearchBarFiltersUpdated}
        onQueryChange={handleQueryChange}
        onQuerySubmit={handleQuerySubmit}
        onRefreshChange={handleRefreshChange}
        query={query}
        refreshInterval={refreshIntervalMs}
        timeRange={timeRange}
      />
      <EuiSpacer size="m" />
      <WorkflowExecutionsFilters
        controlsUrlState={controlsUrlState}
        filters={controlFilters}
        onFilterGroupInit={onFilterGroupInit}
        onFiltersChange={handleControlFiltersChange}
        onRunAsModeChange={handleRunAsModeChange}
        query={submittedQuery}
        runAsMode={runAsMode}
        setControlsUrlState={setControlsUrlState}
        timeRange={timeRange}
      />
      <EuiSpacer size="l" />
      {spaceId ? (
        <WorkflowExecutionsTable
          filters={combinedFilters}
          liveUpdateIntervalMs={
            !isRefreshPaused && refreshIntervalMs > 0 ? refreshIntervalMs : undefined
          }
          onReRunExecution={rerunExecution}
          onViewAllExecutionsForWorkflow={handleViewAllExecutionsForWorkflow}
          onTimeRangeLinkClick={handleTimeRangeLinkClick}
          query={submittedQuery}
          runAsMode={runAsMode}
          spaceId={spaceId}
          timeRange={timeRange}
        />
      ) : null}
      {selectedExecutionId ? (
        <WorkflowExecutionDetailFlyout
          executionId={selectedExecutionId}
          onClose={handleCloseExecution}
          onReRunExecution={rerunExecution}
          onViewAllExecutionsForWorkflow={handleViewAllExecutionsForWorkflow}
        />
      ) : null}
    </div>
  );
});
WorkflowExecutionsPageContent.displayName = 'WorkflowExecutionsPageContent';
