/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RootSchema } from '@kbn/core/public';
import { workflowAiChatEventNames, workflowAiChatEventSchemas } from './ai_chat';
import { workflowExecutionEventNames, workflowExecutionEventSchemas } from './execution';
import { workflowImportExportEventNames, workflowImportExportEventSchemas } from './import_export';
import { workflowLifecycleEventNames, workflowLifecycleEventSchemas } from './lifecycle';
import type {
  AllWorkflowEventTypes,
  WorkflowsTelemetryEvent,
  WorkflowsTelemetryEventsMap,
} from './types';
import { workflowUIEventNames, workflowUIEventSchemas } from './ui';
import { workflowValidationEventNames, workflowValidationEventSchemas } from './validation';
import type { WorkflowVisualEditorEventTypes } from './visual_editor/types';

/**
 * The events registered when the plugin sets up, which is why they are part of its page-load bundle.
 * The visual editor events are not here: they are registered on demand (see `TelemetryService`).
 * Import nothing from `visual_editor` that is not a type.
 */
type WorkflowSetupEventTypes = Exclude<AllWorkflowEventTypes, WorkflowVisualEditorEventTypes>;

export const workflowSetupEventNames = {
  ...workflowAiChatEventNames,
  ...workflowExecutionEventNames,
  ...workflowImportExportEventNames,
  ...workflowLifecycleEventNames,
  ...workflowUIEventNames,
  ...workflowValidationEventNames,
};

// This type ensures that the event schemas are correctly typed according to the event type
type WorkflowSetupEventSchemas = {
  [T in WorkflowSetupEventTypes]: RootSchema<WorkflowsTelemetryEventsMap[T]>;
};

export const workflowSetupEventSchemas: WorkflowSetupEventSchemas = {
  ...workflowAiChatEventSchemas,
  ...workflowExecutionEventSchemas,
  ...workflowImportExportEventSchemas,
  ...workflowLifecycleEventSchemas,
  ...workflowUIEventSchemas,
  ...workflowValidationEventSchemas,
};

export const workflowSetupTelemetryEvents: WorkflowsTelemetryEvent[] = Object.entries(
  workflowSetupEventSchemas
).map(([key, schema]) => ({
  eventType: key as WorkflowSetupEventTypes,
  schema,
}));
