/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { FilterControlConfig } from '../../shared/ui/filter_controls';

export type ExecutionTableSortOrder = ReadonlyArray<readonly [string, 'asc' | 'desc']>;

export const EXECUTION_FILTERS_URL_PARAM_KEY = 'workflowsExecutionsPageFilters' as const;
export const EXECUTION_FILTERS_STORAGE_KEY = 'workflows.executions.pageFilters' as const;
export const EXECUTION_TABLE_DEFAULT_PAGE_SIZE = 50;
export const EXECUTION_TABLE_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export const EXECUTION_TABLE_DEFAULT_SORT: ExecutionTableSortOrder = [['startedAt', 'desc']];

export const EXECUTION_TABLE_SORT_FIELD_MAP: Record<string, string> = {
  workflow: 'workflowId',
  triggers: 'triggeredBy',
  startedAt: 'startedAt',
  duration: 'duration',
};

export const EXECUTED_BY_FILTER_FIELD = 'executedByUser.name';
/** Field the Triggered by control used before display names were stored on the execution. */
export const LEGACY_EXECUTED_BY_FILTER_FIELD = 'executedBy';
export const RAN_AS_PROFILE_FIELD = 'effectiveIdentity.profileUid';
export const RUN_AS_MODE_FIELD = 'effectiveIdentity.mode';
export const EXECUTOR_FILTER_FIELDS = new Set([
  EXECUTED_BY_FILTER_FIELD,
  LEGACY_EXECUTED_BY_FILTER_FIELD,
  RAN_AS_PROFILE_FIELD,
]);

export const DEFAULT_EXECUTION_PAGE_FILTERS: FilterControlConfig[] = [
  {
    title: i18n.translate('workflows.executionsPage.filterStatus', {
      defaultMessage: 'Status',
    }),
    field_name: 'status',
    persist: true,
  },
  {
    title: i18n.translate('workflows.executionsPage.filterWorkflow', {
      defaultMessage: 'Workflow',
    }),
    field_name: 'workflowId',
    persist: true,
  },
  {
    title: i18n.translate('workflows.executionsPage.filterExecutedBy', {
      defaultMessage: 'Triggered by',
    }),
    // The display-name snapshot persisted on the execution document; filtering by it keeps
    // the options list human-readable without any client-side profile lookup.
    field_name: EXECUTED_BY_FILTER_FIELD,
  },
  {
    title: i18n.translate('workflows.executionsPage.filterRanAs', {
      defaultMessage: 'Ran as (profile UID)',
    }),
    field_name: RAN_AS_PROFILE_FIELD,
  },
  {
    title: i18n.translate('workflows.executionsPage.filterRunAsMode', {
      defaultMessage: 'Run as mode',
    }),
    field_name: RUN_AS_MODE_FIELD,
  },
  {
    title: i18n.translate('workflows.executionsPage.filterExecutionNameLabel', {
      defaultMessage: 'Execution name',
    }),
    field_name: 'runName',
  },
  {
    title: i18n.translate('workflows.executionsPage.filterTrigger', {
      defaultMessage: 'Trigger',
    }),
    field_name: 'triggeredBy',
  },
];
