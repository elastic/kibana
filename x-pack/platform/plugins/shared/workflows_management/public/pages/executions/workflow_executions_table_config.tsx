/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiDataGridColumn, EuiDataGridProps } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { WorkflowExecutionListItemDto } from '@kbn/workflows';

export const DEFAULT_WORKFLOW_EXECUTIONS_TABLE_COLUMNS = [
  'workflow',
  'runName',
  'tags',
  'triggers',
  'executedBy',
  'effectiveIdentity',
  'startedAt',
  'duration',
] as const;

export type WorkflowExecutionsTableColumnId =
  (typeof DEFAULT_WORKFLOW_EXECUTIONS_TABLE_COLUMNS)[number];

/**
 * Fixed widths for predictable columns so Workflow can absorb leftover space.
 */
export const EXECUTIONS_TABLE_COLUMN_WIDTH_TAGS = 210;
export const EXECUTIONS_TABLE_COLUMN_WIDTH_RUN_NAME = 250;
export const EXECUTIONS_TABLE_COLUMN_WIDTH_TRIGGER = 140;
export const EXECUTIONS_TABLE_COLUMN_WIDTH_STARTED = 180;
export const EXECUTIONS_TABLE_COLUMN_WIDTH_DURATION = 110;

/** Floor width so fixed columns + Actions + a usable Workflow column (~200px) still fit; below this we scroll. */
export const EXECUTIONS_TABLE_MIN_WIDTH_PX = 1550;

export interface WorkflowExecutionsGridColumnSettings {
  display: string;
  isResizable?: boolean;
  initialWidth?: number;
  schema?: EuiDataGridColumn['schema'];
}

export const WORKFLOW_EXECUTIONS_TABLE_COLUMN_SETTINGS: Record<
  WorkflowExecutionsTableColumnId,
  WorkflowExecutionsGridColumnSettings
> = {
  workflow: {
    display: i18n.translate('workflows.executionsPage.column.workflow', {
      defaultMessage: 'Workflow',
    }),
    isResizable: false,
  },
  runName: {
    display: i18n.translate('workflows.executionsPage.column.executionNameLabel', {
      defaultMessage: 'Execution name',
    }),
    initialWidth: EXECUTIONS_TABLE_COLUMN_WIDTH_RUN_NAME,
  },
  tags: {
    display: i18n.translate('workflows.executionsPage.column.tags', {
      defaultMessage: 'Tags',
    }),
    initialWidth: EXECUTIONS_TABLE_COLUMN_WIDTH_TAGS,
  },
  triggers: {
    display: i18n.translate('workflows.executionsPage.column.trigger', {
      defaultMessage: 'Trigger',
    }),
    initialWidth: EXECUTIONS_TABLE_COLUMN_WIDTH_TRIGGER,
  },
  executedBy: {
    display: i18n.translate('workflows.executionsPage.column.startedBy', {
      defaultMessage: 'Started by',
    }),
    initialWidth: 160,
  },
  effectiveIdentity: {
    display: i18n.translate('workflows.executionsPage.column.ranAs', {
      defaultMessage: 'Ran as',
    }),
    initialWidth: 200,
  },
  startedAt: {
    display: i18n.translate('workflows.executionsPage.column.started', {
      defaultMessage: 'Started',
    }),
    initialWidth: EXECUTIONS_TABLE_COLUMN_WIDTH_STARTED,
  },
  duration: {
    display: i18n.translate('workflows.executionsPage.column.duration', {
      defaultMessage: 'Duration',
    }),
    initialWidth: EXECUTIONS_TABLE_COLUMN_WIDTH_DURATION,
    schema: 'numeric',
  },
};

export const WORKFLOW_EXECUTIONS_TABLE_GRID_SETTINGS = {
  columns: WORKFLOW_EXECUTIONS_TABLE_COLUMN_SETTINGS,
};

const SORTABLE_COLUMNS = new Set<WorkflowExecutionsTableColumnId>([
  'workflow',
  'triggers',
  'startedAt',
  'duration',
]);

export const getWorkflowExecutionsTableColumns = (
  showExecutor: boolean
): readonly WorkflowExecutionsTableColumnId[] =>
  showExecutor
    ? DEFAULT_WORKFLOW_EXECUTIONS_TABLE_COLUMNS
    : DEFAULT_WORKFLOW_EXECUTIONS_TABLE_COLUMNS.filter((columnId) => columnId !== 'executedBy');

export const buildWorkflowExecutionsGridColumns = (
  columnWidths: Partial<Record<string, number>>,
  showExecutor = true
): EuiDataGridProps['columns'] =>
  getWorkflowExecutionsTableColumns(showExecutor).map((columnId) => {
    const settings = WORKFLOW_EXECUTIONS_TABLE_COLUMN_SETTINGS[columnId];
    const column: EuiDataGridColumn = {
      id: columnId,
      displayAsText: settings.display,
      isSortable: SORTABLE_COLUMNS.has(columnId),
      initialWidth: columnWidths[columnId] ?? settings.initialWidth,
      isResizable: settings.isResizable,
      schema: settings.schema,
    };

    return column;
  });

export interface WorkflowExecutionsGridCellContext {
  executions: WorkflowExecutionListItemDto[];
  onOpenExecution: (execution: WorkflowExecutionListItemDto) => void;
}
