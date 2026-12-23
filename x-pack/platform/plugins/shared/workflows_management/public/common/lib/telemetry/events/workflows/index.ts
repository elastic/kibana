/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { workflowSetupEventNames, workflowSetupTelemetryEvents } from './setup_events';
import type { WorkflowsTelemetryEvent } from './types';
import {
  workflowVisualEditorEventNames,
  workflowVisualEditorTelemetryEvents,
} from './visual_editor';

// Re-export types for convenience
export type { WorkflowEditorType } from './types';
export * from './ai_chat/types';
export * from './execution/types';
export * from './import_export/types';
export * from './lifecycle/types';
export * from './ui/types';
export * from './validation/types';
export * from './visual_editor/types';

export const workflowEventNames = {
  ...workflowSetupEventNames,
  ...workflowVisualEditorEventNames,
};

/** Every workflows browser event. At runtime they register separately, see `TelemetryService`. */
export const workflowsTelemetryEvents: WorkflowsTelemetryEvent[] = [
  ...workflowSetupTelemetryEvents,
  ...workflowVisualEditorTelemetryEvents,
];
