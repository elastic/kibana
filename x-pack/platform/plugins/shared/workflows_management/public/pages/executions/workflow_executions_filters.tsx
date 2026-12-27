/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiSelect } from '@elastic/eui';
import React, { useCallback, useMemo } from 'react';
import type { Filter, Query, TimeRange } from '@kbn/es-query';
import { i18n } from '@kbn/i18n';
import { useUiSetting } from '@kbn/kibana-react-plugin/public';
import { Storage } from '@kbn/kibana-utils-browser';
import { useQuery } from '@kbn/react-query';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { EXECUTION_RUN_AS_MODES, type ExecutionRunAsMode } from '@kbn/workflows';
import { WORKFLOWS_UI_SHOW_EXECUTOR_SETTING_ID } from '@kbn/workflows/common/constants';
import { useWorkflowsApi, useWorkflowsCapabilities } from '@kbn/workflows-ui';
import { migrateExecutionFilterControls } from './migrate_execution_filter_controls';
import { getWorkflowExecutionsFilterDataViewSpec } from './workflow_executions_data_view';
import {
  DEFAULT_EXECUTION_PAGE_FILTERS,
  EXECUTION_FILTERS_STORAGE_KEY,
  EXECUTOR_FILTER_FIELDS,
} from './workflow_executions_page_constants';
import {
  buildExcludeManagedExecutionsFilter,
  buildExcludeStepRunsFilter,
  buildReadableWorkflowsFilter,
} from './workflow_executions_scope_filters';
import { useKibana } from '../../hooks/use_kibana';
import { useSpaceId } from '../../hooks/use_space_id';
import { runAsModeLabel, runAsModeNames } from '../../shared/ui/execution_identity';
import {
  type FilterControlConfig,
  FilterControls,
  type FilterGroupHandler,
} from '../../shared/ui/filter_controls';

const withoutExecutorControls = <T extends { field_name: string }>(controls: T[] | undefined) =>
  controls?.filter(({ field_name: fieldName }) => !EXECUTOR_FILTER_FIELDS.has(fieldName));

export interface WorkflowExecutionsFiltersProps {
  controlsUrlState?: FilterControlConfig[];
  filters: Filter[];
  onFilterGroupInit?: (handler: FilterGroupHandler | undefined) => void;
  query?: Query;
  runAsMode?: ExecutionRunAsMode;
  onRunAsModeChange?: (mode: ExecutionRunAsMode | undefined) => void;
  setControlsUrlState: (controls: FilterControlConfig[]) => void;
  timeRange: TimeRange;
  onFiltersChange: (filters: Filter[]) => void;
}

export const WorkflowExecutionsFilters = React.memo<WorkflowExecutionsFiltersProps>(
  ({
    controlsUrlState,
    filters,
    onFilterGroupInit,
    onFiltersChange,
    onRunAsModeChange,
    query,
    runAsMode,
    setControlsUrlState,
    timeRange,
  }) => {
    const { dataViews } = useKibana().services;
    const spaceId = useSpaceId();
    const api = useWorkflowsApi();
    const { canReadManagedWorkflowExecution } = useWorkflowsCapabilities();
    const showExecutor = useUiSetting<boolean>(WORKFLOWS_UI_SHOW_EXECUTOR_SETTING_ID, true);

    // When executor identities are hidden, user controls are removed from defaults,
    // URL state, and whatever local storage restores. The data view also drops the fields so the
    // add-control editor cannot put the control back.
    const defaultControls = useMemo(
      () =>
        showExecutor
          ? DEFAULT_EXECUTION_PAGE_FILTERS
          : withoutExecutorControls(DEFAULT_EXECUTION_PAGE_FILTERS),
      [showExecutor]
    );
    const visibleControlsUrlState = useMemo(
      () => (showExecutor ? controlsUrlState : withoutExecutorControls(controlsUrlState)),
      [controlsUrlState, showExecutor]
    );
    const transformControls = useCallback(
      (controls: FilterControlConfig[]) => migrateExecutionFilterControls(controls, showExecutor),
      [showExecutor]
    );

    // The options lists read the execution data as the current user, which ignores workflow access
    // control, so they are scoped to the workflows the user can read until that data enforces it.
    const {
      data: readableWorkflows,
      isError,
      refetch,
    } = useQuery({
      networkMode: 'always',
      queryKey: ['workflows', 'executions', 'readableWorkflowIds', spaceId],
      queryFn: () => api.getReadableWorkflowIds(),
      enabled: Boolean(spaceId),
      retry: false,
    });
    const readableWorkflowIds = readableWorkflows?.workflowIds;

    const parentFilters = useMemo(
      () => [
        buildExcludeStepRunsFilter(),
        ...(canReadManagedWorkflowExecution ? [] : [buildExcludeManagedExecutionsFilter()]),
        ...(readableWorkflowIds ? [buildReadableWorkflowsFilter(readableWorkflowIds)] : []),
      ],
      [canReadManagedWorkflowExecution, readableWorkflowIds]
    );

    const handleRetry = useCallback(() => {
      void refetch();
    }, [refetch]);

    const dataViewSpec = useMemo(
      () => getWorkflowExecutionsFilterDataViewSpec(showExecutor),
      [showExecutor]
    );

    const services = useMemo(
      () => ({
        dataViews,
        storage: Storage,
      }),
      [dataViews]
    );

    const runAsModeOptions = useMemo(
      () => [
        {
          value: '',
          text: i18n.translate('workflows.execution.identity.all', { defaultMessage: 'All' }),
        },
        ...EXECUTION_RUN_AS_MODES.map((mode) => ({
          value: mode,
          text: runAsModeNames[mode],
        })),
      ],
      []
    );

    const handleRunAsModeChange = useCallback(
      ({ target }: React.ChangeEvent<HTMLSelectElement>) => {
        onRunAsModeChange?.(EXECUTION_RUN_AS_MODES.find((mode) => mode === target.value));
      },
      [onRunAsModeChange]
    );

    if (!spaceId) {
      return null;
    }

    // Without the scope the options are never fetched, so a failure must be surfaced, not hidden.
    if (isError && !readableWorkflows) {
      return (
        <KbnWarningCallout
          announceOnMount
          data-test-subj="workflowExecutionsFiltersError"
          title={i18n.translate('workflows.executionsPage.filters.scopeError.title', {
            defaultMessage: 'Filters are unavailable',
          })}
          text={i18n.translate('workflows.executionsPage.filters.scopeError.description', {
            defaultMessage: 'The workflows you can access could not be loaded.',
          })}
          actionProps={{
            primary: {
              children: i18n.translate('workflows.executionsPage.filters.scopeError.retry', {
                defaultMessage: 'Retry',
              }),
              onClick: handleRetry,
              'data-test-subj': 'workflowExecutionsFiltersRetry',
            },
          }}
        />
      );
    }

    // Wait for the scope so the options are never fetched unscoped, not even once.
    if (!readableWorkflows) {
      return null;
    }

    return (
      <div data-test-subj="workflowExecutionsFilters">
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
          <EuiFlexItem grow>
            <FilterControls
              key={showExecutor ? 'show-executor' : 'hide-executor'}
              controlsUrlState={visibleControlsUrlState}
              dataViewSpec={dataViewSpec}
              defaultControls={defaultControls}
              filters={filters}
              maxControls={DEFAULT_EXECUTION_PAGE_FILTERS.length}
              onFiltersChange={onFiltersChange}
              onInit={onFilterGroupInit}
              parentFilters={parentFilters}
              query={query}
              services={services}
              setControlsUrlState={setControlsUrlState}
              spaceId={spaceId}
              storageKey={EXECUTION_FILTERS_STORAGE_KEY}
              timeRange={timeRange}
              transformControls={transformControls}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiSelect
              compressed
              prepend={runAsModeLabel}
              aria-label={runAsModeLabel}
              data-test-subj="workflowExecutionsRunAsModeFilter"
              options={runAsModeOptions}
              value={runAsMode ?? ''}
              onChange={handleRunAsModeChange}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      </div>
    );
  }
);
WorkflowExecutionsFilters.displayName = 'WorkflowExecutionsFilters';
