/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TemplateOriginFieldsSource, WorkflowValidationRuleId } from '@kbn/workflows';
import { pickTemplateOriginFields } from '@kbn/workflows';
import type { WorkflowYaml } from '@kbn/workflows/spec/schema';
import type { YamlValidationDiagnostic, YamlValidationResult } from '@kbn/workflows-yaml';
import type { WorkflowFormResponse } from '../../../common/forms';
import type {
  WorkflowStepTriggerTab,
  WorkflowTriggerTab,
} from '../../features/run_workflow/ui/types';
import {
  WorkflowAiChatEventTypes,
  workflowEventNames,
  WorkflowExecutionEventTypes,
  WorkflowFormEventTypes,
  WorkflowImportExportEventTypes,
  WorkflowLifecycleEventTypes,
  WorkflowUIEventTypes,
  WorkflowValidationEventTypes,
} from '../lib/telemetry/events/workflows';
import type {
  WorkflowAiChatEntryPoint,
  WorkflowAiSessionType,
} from '../lib/telemetry/events/workflows/ai_chat/types';
import type {
  WorkflowFormLocation,
  WorkflowFormUnpublishReason,
} from '../lib/telemetry/events/workflows/forms/types';
import type { WorkflowExportReferenceResolution } from '../lib/telemetry/events/workflows/import_export/types';
import type {
  WorkflowEditorType,
  WorkflowTelemetryOrigin,
} from '../lib/telemetry/events/workflows/types';
import type {
  ReportWorkflowExecutionsOpenInEditorClickedActionParams,
  WorkflowDetailTab,
} from '../lib/telemetry/events/workflows/ui/types';
import type { WorkflowValidationErrorType } from '../lib/telemetry/events/workflows/validation/types';
import type { TelemetryServiceClient } from '../lib/telemetry/types';
import {
  extractStepInfoFromWorkflowYaml,
  extractWorkflowMetadata,
} from '../lib/telemetry/utils/extract_workflow_metadata';

/**
 * Identifies one reported validation error. Keyed on the rule ID rather than the message,
 * so a reworded or translated message does not re-report the same error.
 */
const reportedValidationErrorKey = (result: YamlValidationDiagnostic): string =>
  `${result.owner}-${result.ruleId}-${result.startLineNumber}-${result.startColumn}`;

export class WorkflowsBaseTelemetry {
  // Track reported validation errors per workflow ID
  private reportedValidationErrors = new Map<string | undefined, Set<string>>();

  constructor(protected readonly telemetryService: TelemetryServiceClient) {}

  protected getBaseResultParams = (
    error: Error | undefined
  ): { result: 'success' | 'failed'; errorMessage?: string } => ({
    result: error ? 'failed' : 'success',
    ...(error && { errorMessage: error.message }),
  });

  // Workflow lifecycle actions

  /**
   * Reports a workflow creation attempt.
   *
   * @param params.workflowDefinition - Optional workflow definition to extract metadata from.
   *                                    If provided, metadata (stepCount, connectorTypes, etc.) will be automatically extracted.
   */
  reportWorkflowCreated = (params: {
    workflowId?: string;
    error?: Error;
    editorType?: WorkflowEditorType;
    workflowDefinition?: Partial<WorkflowYaml> | null;
    origin?: WorkflowTelemetryOrigin;
    aiAssisted?: boolean;
    /** Template the workflow was created from, read from the created workflow DTO. */
    templateOrigin?: TemplateOriginFieldsSource;
  }) => {
    const {
      workflowId,
      error,
      editorType,
      workflowDefinition,
      origin,
      aiAssisted,
      templateOrigin,
    } = params;

    // Always extract metadata - extractWorkflowMetadata returns defaults if workflowDefinition is null/undefined
    const metadata = extractWorkflowMetadata(workflowDefinition);

    this.telemetryService.reportEvent(WorkflowLifecycleEventTypes.WorkflowCreated, {
      eventName: workflowEventNames[WorkflowLifecycleEventTypes.WorkflowCreated],
      workflowId,
      ...(editorType && { editorType }),
      ...(origin && { origin }),
      ...(aiAssisted !== undefined && { aiAssisted }),
      ...pickTemplateOriginFields(templateOrigin),
      enabled: metadata.enabled,
      stepCount: metadata.stepCount,
      connectorTypes: metadata.connectorTypes,
      stepTypes: metadata.stepTypes,
      stepTypeCounts: metadata.stepTypeCounts,
      triggerTypes: metadata.triggerTypes,
      ...(metadata.concurrencyMax !== undefined && { concurrencyMax: metadata.concurrencyMax }),
      ...(metadata.concurrencyStrategy && { concurrencyStrategy: metadata.concurrencyStrategy }),
      settingsUsed: metadata.settingsUsed,
      hasDescription: metadata.hasDescription,
      tagCount: metadata.tagCount,
      constCount: metadata.constCount,
      hasTriggerConditions: metadata.hasTriggerConditions,
      hasTriggerWorkflowEventsIgnore: metadata.hasTriggerWorkflowEventsIgnore,
      hasTriggerWorkflowEventsAllow: metadata.hasTriggerWorkflowEventsAllow,
      hasTriggerWorkflowEventsAvoidLoop: metadata.hasTriggerWorkflowEventsAvoidLoop,
      ...this.getBaseResultParams(error),
    });
  };

  /**
   * Reports a workflow update attempt.
   * The telemetry service automatically determines the update type and publishes the appropriate event:
   * - For enable/disable actions, publishes WorkflowEnabledStateChanged
   * - For all other updates, publishes WorkflowUpdated
   */
  reportWorkflowUpdated = (params: {
    workflowId: string;
    workflowUpdate: Partial<{
      yaml?: string;
      enabled?: boolean;
      tags?: unknown;
      description?: string;
      name?: string;
    }>;
    workflowDefinition?: Partial<WorkflowYaml> | null;
    originalWorkflow?: Partial<WorkflowYaml> | null;
    hasValidationErrors: boolean;
    validationErrorCount: number;
    validationErrorTypes?: string[];
    error?: Error;
    editorType?: WorkflowEditorType;
    isBulkAction?: boolean;
    bulkActionCount?: number;
    origin?: WorkflowTelemetryOrigin;
    aiAssisted?: boolean;
    /** Template the workflow was created from, read from the workflow DTO. */
    templateOrigin?: TemplateOriginFieldsSource;
  }) => {
    const {
      workflowId,
      workflowUpdate,
      workflowDefinition,
      originalWorkflow,
      hasValidationErrors,
      validationErrorCount,
      validationErrorTypes,
      error,
      editorType,
      isBulkAction = false,
      origin,
      aiAssisted,
      templateOrigin,
    } = params;

    // Check if enabled changed (directly or via YAML update)
    const enabledChanged =
      workflowUpdate.enabled !== undefined ||
      (workflowUpdate.yaml !== undefined &&
        originalWorkflow?.enabled !== undefined &&
        workflowDefinition?.enabled !== undefined &&
        originalWorkflow.enabled !== workflowDefinition.enabled);

    // Determine editorType: 'yaml' if yaml is in update, otherwise use provided or default to 'ui'
    const finalEditorType: WorkflowEditorType | undefined =
      workflowUpdate.yaml !== undefined
        ? 'yaml'
        : editorType || (origin === 'workflow_detail' ? 'ui' : undefined);

    // Build updatedFields list (simple: just the keys in workflowUpdate)
    const updatedFields = Object.keys(workflowUpdate);

    // Report enabled state changed event if enabled was modified
    if (enabledChanged) {
      const enabledValue = workflowUpdate.enabled ?? workflowDefinition?.enabled;
      if (enabledValue !== undefined) {
        const { hasCustomEventTrigger } = extractWorkflowMetadata(workflowDefinition);
        this.reportWorkflowEnabledStateChanged({
          workflowId,
          enabled: enabledValue,
          isBulkAction,
          ...(isBulkAction &&
            params.bulkActionCount !== undefined && {
              bulkActionCount: params.bulkActionCount,
            }),
          ...(finalEditorType && { editorType: finalEditorType }),
          ...(origin && { origin }),
          hasCustomEventTrigger,
          error,
          templateOrigin,
        });
        return;
      }
    }

    // Report general workflow updated event
    this.telemetryService.reportEvent(WorkflowLifecycleEventTypes.WorkflowUpdated, {
      eventName: workflowEventNames[WorkflowLifecycleEventTypes.WorkflowUpdated],
      workflowId,
      hasValidationErrors,
      validationErrorCount,
      ...(validationErrorTypes && { validationErrorTypes }),
      ...(finalEditorType && { editorType: finalEditorType }),
      ...(origin && { origin }),
      ...(aiAssisted !== undefined && { aiAssisted }),
      ...(updatedFields.length > 0 && { updatedFields }),
      ...(workflowDefinition && {
        triggerTypes: extractWorkflowMetadata(workflowDefinition).triggerTypes,
      }),
      ...pickTemplateOriginFields(templateOrigin),
      ...this.getBaseResultParams(error),
    });
  };

  /**
   * Reports a workflow deletion attempt.
   */
  reportWorkflowDeleted = (params: {
    workflowIds: string[];
    isBulkDelete: boolean;
    error?: Error;
    origin?: WorkflowTelemetryOrigin;
  }) => {
    const { workflowIds, isBulkDelete, error, origin } = params;
    this.telemetryService.reportEvent(WorkflowLifecycleEventTypes.WorkflowDeleted, {
      eventName: workflowEventNames[WorkflowLifecycleEventTypes.WorkflowDeleted],
      workflowIds,
      isBulkDelete,
      ...(origin && { origin }),
      ...this.getBaseResultParams(error),
    });
  };

  /**
   * Reports a workflow clone attempt.
   */
  reportWorkflowCloned = (params: {
    sourceWorkflowId: string;
    newWorkflowId?: string;
    error?: Error;
    editorType?: WorkflowEditorType;
    origin?: WorkflowTelemetryOrigin;
  }) => {
    const { sourceWorkflowId, newWorkflowId, error, editorType, origin } = params;
    this.telemetryService.reportEvent(WorkflowLifecycleEventTypes.WorkflowCloned, {
      eventName: workflowEventNames[WorkflowLifecycleEventTypes.WorkflowCloned],
      sourceWorkflowId,
      ...(newWorkflowId && { newWorkflowId }),
      ...(editorType && { editorType }),
      ...(origin && { origin }),
      ...this.getBaseResultParams(error),
    });
  };

  /**
   * Reports a workflow enabled state change attempt (enable or disable).
   */
  reportWorkflowEnabledStateChanged = (params: {
    workflowId: string;
    enabled: boolean;
    isBulkAction: boolean;
    bulkActionCount?: number;
    hasCustomEventTrigger?: boolean;
    error?: Error;
    editorType?: WorkflowEditorType;
    origin?: WorkflowTelemetryOrigin;
    /** Template the workflow was created from, read from the workflow DTO. */
    templateOrigin?: TemplateOriginFieldsSource;
  }) => {
    const {
      workflowId,
      enabled,
      isBulkAction,
      bulkActionCount,
      hasCustomEventTrigger,
      error,
      editorType,
      origin,
      templateOrigin,
    } = params;
    this.telemetryService.reportEvent(WorkflowLifecycleEventTypes.WorkflowEnabledStateChanged, {
      eventName: workflowEventNames[WorkflowLifecycleEventTypes.WorkflowEnabledStateChanged],
      workflowId,
      enabled,
      isBulkAction,
      ...(bulkActionCount !== undefined && {
        bulkActionCount,
      }),
      ...(hasCustomEventTrigger !== undefined && { hasCustomEventTrigger }),
      ...(editorType && { editorType }),
      ...(origin && { origin }),
      ...pickTemplateOriginFields(templateOrigin),
      ...this.getBaseResultParams(error),
    });
  };

  // Validation actions

  /**
   * Reports workflow validation errors.
   * Call this when validation errors occur during workflow creation or update.
   * All errors are reported in a single event.
   *
   * @param params.validationResults - Array of all validation results.
   *                                   The telemetry service filters for errors, handles deduplication, and extracts rule IDs and error types.
   */
  reportWorkflowValidationError = (params: {
    workflowId?: string;
    validationResults: YamlValidationResult[];
    editorType?: WorkflowEditorType;
    origin?: WorkflowTelemetryOrigin;
  }) => {
    const { workflowId, validationResults, editorType, origin } = params;

    // Filter for errors only. Decorations carry no `ruleId`, and their severity is
    // never 'error', so this also narrows the union to diagnostics.
    const errorResults = validationResults.filter(
      (result): result is YamlValidationDiagnostic => result.severity === 'error'
    );

    // Get or create the set of reported errors for this workflow
    let workflowReportedErrors = this.reportedValidationErrors.get(workflowId);
    if (!workflowReportedErrors) {
      workflowReportedErrors = new Set<string>();
      this.reportedValidationErrors.set(workflowId, workflowReportedErrors);
    }

    // Find new errors that haven't been reported yet for this workflow
    const newErrorResults = errorResults.filter(
      (result) => !workflowReportedErrors.has(reportedValidationErrorKey(result))
    );

    // If there are new errors, report them
    if (newErrorResults.length > 0) {
      const uniqueErrorTypes = new Set<WorkflowValidationErrorType>();
      const uniqueRuleIds = new Set<WorkflowValidationRuleId>();
      for (const result of newErrorResults) {
        uniqueErrorTypes.add(result.owner as WorkflowValidationErrorType);
        uniqueRuleIds.add(result.ruleId);
      }

      const errorTypes = Array.from(uniqueErrorTypes);
      const ruleIds = Array.from(uniqueRuleIds);
      const errorCount = newErrorResults.length;

      this.telemetryService.reportEvent(WorkflowValidationEventTypes.WorkflowValidationError, {
        eventName: workflowEventNames[WorkflowValidationEventTypes.WorkflowValidationError],
        ...(workflowId && { workflowId }),
        errorTypes,
        ruleIds,
        errorCount,
        ...(editorType && { editorType }),
        ...(origin && { origin }),
      });

      // Track reported errors for this workflow
      newErrorResults.forEach((result) => {
        workflowReportedErrors.add(reportedValidationErrorKey(result));
      });
    }

    // Clear reported errors that are no longer present for this workflow
    const currentErrorKeys = new Set(errorResults.map(reportedValidationErrorKey));
    const updatedReportedErrors = new Set(
      Array.from(workflowReportedErrors).filter((key) => currentErrorKeys.has(key))
    );
    this.reportedValidationErrors.set(workflowId, updatedReportedErrors);
  };

  // Execution initiation actions

  /**
   * Reports a workflow test run initiation.
   */
  reportWorkflowTestRunInitiated = (params: {
    workflowId?: string;
    hasInputs: boolean;
    inputCount: number;
    error?: Error;
    editorType?: WorkflowEditorType;
    origin?: WorkflowTelemetryOrigin;
    triggerTab?: WorkflowTriggerTab;
    hasCustomEventTrigger?: boolean;
  }) => {
    const {
      workflowId,
      hasInputs,
      inputCount,
      error,
      editorType,
      origin,
      triggerTab,
      hasCustomEventTrigger,
    } = params;
    this.telemetryService.reportEvent(WorkflowExecutionEventTypes.WorkflowTestRunInitiated, {
      eventName: workflowEventNames[WorkflowExecutionEventTypes.WorkflowTestRunInitiated],
      ...(workflowId && { workflowId }),
      hasInputs,
      inputCount,
      ...(editorType && { editorType }),
      ...(origin && { origin }),
      ...(triggerTab && { triggerTab }),
      ...(hasCustomEventTrigger !== undefined && { hasCustomEventTrigger }),
      ...this.getBaseResultParams(error),
    });
  };

  /**
   * Reports a workflow step test run initiation.
   *
   * @param params.workflowYaml - The workflow YAML string to extract step information from
   * @param params.stepId - The step ID (name) to find and report
   */
  reportWorkflowStepTestRunInitiated = (params: {
    workflowYaml?: string | null;
    stepId: string;
    error?: Error;
    editorType?: WorkflowEditorType;
    origin?: WorkflowTelemetryOrigin;
    triggerTab?: WorkflowStepTriggerTab;
  }) => {
    const { workflowYaml, stepId, error, editorType, origin, triggerTab } = params;

    // Extract step information from workflow YAML
    const stepInfo = workflowYaml ? extractStepInfoFromWorkflowYaml(workflowYaml, stepId) : null;

    const stepType = stepInfo?.stepType || 'unknown';
    const connectorType = stepInfo?.connectorType;
    const workflowId = stepInfo?.workflowId;

    this.telemetryService.reportEvent(WorkflowExecutionEventTypes.WorkflowStepTestRunInitiated, {
      eventName: workflowEventNames[WorkflowExecutionEventTypes.WorkflowStepTestRunInitiated],
      ...(workflowId && { workflowId }),
      stepId,
      stepType,
      ...(connectorType && { connectorType }),
      ...(editorType && { editorType }),
      ...(origin && { origin }),
      ...(triggerTab && { triggerTab }),
      ...this.getBaseResultParams(error),
    });
  };

  /**
   * Reports a workflow manual run initiation.
   */
  reportWorkflowRunInitiated = (params: {
    workflowId: string;
    hasInputs: boolean;
    inputCount: number;
    error?: Error;
    editorType?: WorkflowEditorType;
    origin?: WorkflowTelemetryOrigin;
    triggerTab?: WorkflowTriggerTab;
    hasCustomEventTrigger?: boolean;
  }) => {
    const {
      workflowId,
      hasInputs,
      inputCount,
      error,
      editorType,
      origin,
      triggerTab,
      hasCustomEventTrigger,
    } = params;
    this.telemetryService.reportEvent(WorkflowExecutionEventTypes.WorkflowRunInitiated, {
      eventName: workflowEventNames[WorkflowExecutionEventTypes.WorkflowRunInitiated],
      workflowId,
      hasInputs,
      inputCount,
      ...(editorType && { editorType }),
      ...(origin && { origin }),
      ...(triggerTab && { triggerTab }),
      ...(hasCustomEventTrigger !== undefined && { hasCustomEventTrigger }),
      ...this.getBaseResultParams(error),
    });
  };

  /**
   * Reports a workflow run cancellation request.
   */
  reportWorkflowRunCancelled = (params: {
    workflowExecutionId: string;
    workflowId?: string;
    timeToCancellation?: number;
    error?: Error;
    origin?: WorkflowTelemetryOrigin;
  }) => {
    const { workflowExecutionId, workflowId, timeToCancellation, error, origin } = params;
    this.telemetryService.reportEvent(WorkflowExecutionEventTypes.WorkflowRunCancelled, {
      eventName: workflowEventNames[WorkflowExecutionEventTypes.WorkflowRunCancelled],
      workflowExecutionId,
      ...(workflowId && { workflowId }),
      ...(timeToCancellation !== undefined && { timeToCancellation }),
      ...(origin && { origin }),
      ...this.getBaseResultParams(error),
    });
  };

  /**
   * Reports a bulk cancellation request for all non-terminal executions of a workflow (current space).
   * Use {@link reportWorkflowRunCancelled} when cancelling a single execution by id.
   */
  reportWorkflowExecutionsCancelled = (params: {
    workflowId: string;
    error?: Error;
    origin?: WorkflowTelemetryOrigin;
  }) => {
    const { workflowId, error, origin } = params;
    this.telemetryService.reportEvent(WorkflowExecutionEventTypes.WorkflowExecutionsCancelled, {
      eventName: workflowEventNames[WorkflowExecutionEventTypes.WorkflowExecutionsCancelled],
      workflowId,
      ...(origin && { origin }),
      ...this.getBaseResultParams(error),
    });
  };

  /**
   * Reports a HITL workflow execution resume attempt.
   */
  reportWorkflowRunResumed = (params: {
    workflowExecutionId: string;
    workflowId?: string;
    timeInModalMs?: number;
    timeSinceStepStartedMs?: number;
    error?: Error;
  }) => {
    const { workflowExecutionId, workflowId, timeInModalMs, timeSinceStepStartedMs, error } =
      params;
    this.telemetryService.reportEvent(WorkflowExecutionEventTypes.WorkflowRunResumed, {
      eventName: workflowEventNames[WorkflowExecutionEventTypes.WorkflowRunResumed],
      workflowExecutionId,
      ...(workflowId && { workflowId }),
      ...(timeInModalMs !== undefined && { timeInModalMs }),
      ...(timeSinceStepStartedMs !== undefined && { timeSinceStepStartedMs }),
      ...this.getBaseResultParams(error),
    });
  };

  // UI interaction actions

  /**
   * Reports a workflow list page view.
   * This event tracks list page views, pagination, and search/filter usage patterns.
   */
  reportWorkflowListViewed = (params: {
    workflowCount: number;
    pageNumber: number;
    search: { query?: string; [key: string]: unknown };
  }) => {
    const { workflowCount, pageNumber, search } = params;

    // Build filterTypes array - includes "query" if search query is used, plus any filter fields
    const filterTypes: string[] = [];

    // Add "query" if a search query is provided
    if (search.query) {
      filterTypes.push('query');
    }

    // Add filter fields (array properties with length > 0, excluding size, page, query)
    Object.entries(search)
      .filter(
        ([key, value]) =>
          !['size', 'page', 'query'].includes(key) && Array.isArray(value) && value.length > 0
      )
      .forEach(([key]) => filterTypes.push(key));

    this.telemetryService.reportEvent(WorkflowUIEventTypes.WorkflowListViewed, {
      eventName: workflowEventNames[WorkflowUIEventTypes.WorkflowListViewed],
      workflowCount,
      pageNumber,
      ...(filterTypes.length > 0 && { filterTypes }),
    });
  };

  /**
   * Reports a workflow detail page view.
   */
  reportWorkflowDetailViewed = (params: {
    workflowId: string;
    tab: WorkflowDetailTab;
    editorType?: WorkflowEditorType;
  }) => {
    const { workflowId, tab, editorType } = params;
    this.telemetryService.reportEvent(WorkflowUIEventTypes.WorkflowDetailViewed, {
      eventName: workflowEventNames[WorkflowUIEventTypes.WorkflowDetailViewed],
      workflowId,
      tab,
      ...(editorType && { editorType }),
    });
  };

  reportWorkflowCreateOpened = (params: { editorType?: WorkflowEditorType }) => {
    this.telemetryService.reportEvent(WorkflowUIEventTypes.WorkflowCreateOpened, {
      eventName: workflowEventNames[WorkflowUIEventTypes.WorkflowCreateOpened],
      ...(params.editorType && { editorType: params.editorType }),
    });
  };

  reportWorkflowAccessDeniedPrivileges = () => {
    this.telemetryService.reportEvent(WorkflowUIEventTypes.WorkflowAccessDeniedPrivileges, {
      eventName: workflowEventNames[WorkflowUIEventTypes.WorkflowAccessDeniedPrivileges],
    });
  };

  reportWorkflowAccessDeniedLicense = () => {
    this.telemetryService.reportEvent(WorkflowUIEventTypes.WorkflowAccessDeniedLicense, {
      eventName: workflowEventNames[WorkflowUIEventTypes.WorkflowAccessDeniedLicense],
    });
  };

  reportWorkflowAccessDeniedServerlessTier = () => {
    this.telemetryService.reportEvent(WorkflowUIEventTypes.WorkflowAccessDeniedServerlessTier, {
      eventName: workflowEventNames[WorkflowUIEventTypes.WorkflowAccessDeniedServerlessTier],
    });
  };

  // Executions view actions

  reportWorkflowExecutionsPageViewed = () => {
    this.telemetryService.reportEvent(WorkflowUIEventTypes.WorkflowExecutionsPageViewed, {
      eventName: workflowEventNames[WorkflowUIEventTypes.WorkflowExecutionsPageViewed],
    });
  };

  reportWorkflowExecutionsFilterApplied = (params: { filterTypes: string[] }) => {
    this.telemetryService.reportEvent(WorkflowUIEventTypes.WorkflowExecutionsFilterApplied, {
      eventName: workflowEventNames[WorkflowUIEventTypes.WorkflowExecutionsFilterApplied],
      filterTypes: params.filterTypes,
    });
  };

  reportWorkflowExecutionsSearchUsed = (params: { hasQuery: boolean }) => {
    this.telemetryService.reportEvent(WorkflowUIEventTypes.WorkflowExecutionsSearchUsed, {
      eventName: workflowEventNames[WorkflowUIEventTypes.WorkflowExecutionsSearchUsed],
      hasQuery: params.hasQuery,
    });
  };

  reportWorkflowExecutionsDetailOpened = (params: { executionId: string }) => {
    this.telemetryService.reportEvent(WorkflowUIEventTypes.WorkflowExecutionsDetailOpened, {
      eventName: workflowEventNames[WorkflowUIEventTypes.WorkflowExecutionsDetailOpened],
      executionId: params.executionId,
    });
  };

  reportWorkflowExecutionsStepExpanded = (params: { stepType: string }) => {
    this.telemetryService.reportEvent(WorkflowUIEventTypes.WorkflowExecutionsStepExpanded, {
      eventName: workflowEventNames[WorkflowUIEventTypes.WorkflowExecutionsStepExpanded],
      stepType: params.stepType,
    });
  };

  reportWorkflowExecutionsOpenInEditorClicked = (
    params: Omit<ReportWorkflowExecutionsOpenInEditorClickedActionParams, 'eventName'>
  ) => {
    this.telemetryService.reportEvent(WorkflowUIEventTypes.WorkflowExecutionsOpenInEditorClicked, {
      eventName: workflowEventNames[WorkflowUIEventTypes.WorkflowExecutionsOpenInEditorClicked],
      workflowId: params.workflowId,
      origin: params.origin,
    });
  };

  // Import/Export actions

  /**
   * Reports a workflow export attempt.
   */
  reportWorkflowExported = (params: {
    workflowCount: number;
    format: 'yaml' | 'zip';
    referenceResolution: WorkflowExportReferenceResolution;
    error?: Error;
  }) => {
    const { workflowCount, format, referenceResolution, error } = params;
    this.telemetryService.reportEvent(WorkflowImportExportEventTypes.WorkflowExported, {
      eventName: workflowEventNames[WorkflowImportExportEventTypes.WorkflowExported],
      workflowCount,
      format,
      referenceResolution,
      ...this.getBaseResultParams(error),
    });
  };

  /**
   * Reports a workflow import attempt.
   */
  reportWorkflowImported = (params: {
    workflowCount: number;
    format: 'yaml' | 'zip';
    conflictResolution: 'generateNewIds' | 'overwrite';
    hasConflicts: boolean;
    successCount: number;
    failedCount: number;
    minStepCount: number;
    maxStepCount: number;
    minTriggerCount: number;
    maxTriggerCount: number;
    error?: Error;
  }) => {
    const {
      workflowCount,
      format,
      conflictResolution,
      hasConflicts,
      successCount,
      failedCount,
      minStepCount,
      maxStepCount,
      minTriggerCount,
      maxTriggerCount,
      error,
    } = params;
    this.telemetryService.reportEvent(WorkflowImportExportEventTypes.WorkflowImported, {
      eventName: workflowEventNames[WorkflowImportExportEventTypes.WorkflowImported],
      workflowCount,
      format,
      conflictResolution,
      hasConflicts,
      successCount,
      failedCount,
      minStepCount,
      maxStepCount,
      minTriggerCount,
      maxTriggerCount,
      ...this.getBaseResultParams(error),
    });
  };

  // AI Chat session actions

  reportWorkflowAiChatOpened = (params: {
    entryPoint: WorkflowAiChatEntryPoint;
    sessionType: WorkflowAiSessionType;
    workflowId?: string;
    autoOpened: boolean;
  }) => {
    this.telemetryService.reportEvent(WorkflowAiChatEventTypes.WorkflowAiChatOpened, {
      eventName: workflowEventNames[WorkflowAiChatEventTypes.WorkflowAiChatOpened],
      entryPoint: params.entryPoint,
      sessionType: params.sessionType,
      autoOpened: params.autoOpened,
      ...(params.workflowId && { workflowId: params.workflowId }),
    });
  };

  reportAiProposalReceived = (params: {
    workflowId?: string;
    conversationId?: string;
    proposalId: string;
    toolId: string;
    sessionType: WorkflowAiSessionType;
  }) => {
    this.telemetryService.reportEvent(WorkflowAiChatEventTypes.WorkflowAiProposalReceived, {
      eventName: workflowEventNames[WorkflowAiChatEventTypes.WorkflowAiProposalReceived],
      ...(params.workflowId && { workflowId: params.workflowId }),
      ...(params.conversationId && { conversationId: params.conversationId }),
      proposalId: params.proposalId,
      toolId: params.toolId,
      sessionType: params.sessionType,
    });
  };

  reportAiProposalResolved = (params: {
    workflowId?: string;
    conversationId?: string;
    proposalId: string;
    resolution: 'accepted' | 'rejected';
    toolId: string;
    isBulkAction: boolean;
  }) => {
    this.telemetryService.reportEvent(WorkflowAiChatEventTypes.WorkflowAiProposalResolved, {
      eventName: workflowEventNames[WorkflowAiChatEventTypes.WorkflowAiProposalResolved],
      ...(params.workflowId && { workflowId: params.workflowId }),
      ...(params.conversationId && { conversationId: params.conversationId }),
      proposalId: params.proposalId,
      resolution: params.resolution,
      toolId: params.toolId,
      isBulkAction: params.isBulkAction,
    });
  };

  reportWorkflowAiSessionCompleted = (params: {
    sessionType: WorkflowAiSessionType;
    workflowId?: string;
    conversationId?: string;
    proposalsAccepted: number;
    proposalsDeclined: number;
    proposalsPending: number;
    autoOpened: boolean;
  }) => {
    this.telemetryService.reportEvent(WorkflowAiChatEventTypes.WorkflowAiSessionCompleted, {
      eventName: workflowEventNames[WorkflowAiChatEventTypes.WorkflowAiSessionCompleted],
      sessionType: params.sessionType,
      ...(params.workflowId && { workflowId: params.workflowId }),
      ...(params.conversationId && { conversationId: params.conversationId }),
      proposalsAccepted: params.proposalsAccepted,
      proposalsDeclined: params.proposalsDeclined,
      proposalsPending: params.proposalsPending,
      autoOpened: params.autoOpened,
    });
  };

  // Workflow form authoring actions

  reportWorkflowFormPublished = (params: {
    workflowId: string;
    location: WorkflowFormLocation;
    status: WorkflowFormResponse['status'];
  }) => {
    const { workflowId, location, status } = params;
    this.telemetryService.reportEvent(WorkflowFormEventTypes.WorkflowFormPublished, {
      eventName: workflowEventNames[WorkflowFormEventTypes.WorkflowFormPublished],
      workflowId,
      location,
      outcome: status.online ? 'online' : 'blocked',
      blockerReasons: status.reasons,
    });
  };

  reportWorkflowFormSharingViewed = (params: {
    workflowId: string;
    location: WorkflowFormLocation;
    form: Pick<WorkflowFormResponse, 'access' | 'status'>;
  }) => {
    const { workflowId, location, form } = params;
    this.telemetryService.reportEvent(WorkflowFormEventTypes.WorkflowFormSharingViewed, {
      eventName: workflowEventNames[WorkflowFormEventTypes.WorkflowFormSharingViewed],
      workflowId,
      location,
      status: form.status.online ? 'online' : form.access == null ? 'not_published' : 'offline',
      blockerReasons: form.status.reasons,
    });
  };

  reportWorkflowFormLinkCopied = (params: {
    workflowId: string;
    location: WorkflowFormLocation;
  }) => {
    this.telemetryService.reportEvent(WorkflowFormEventTypes.WorkflowFormLinkCopied, {
      eventName: workflowEventNames[WorkflowFormEventTypes.WorkflowFormLinkCopied],
      workflowId: params.workflowId,
      location: params.location,
    });
  };

  reportWorkflowFormUnpublished = (params: {
    workflowId: string;
    location: WorkflowFormLocation;
    reason: WorkflowFormUnpublishReason;
  }) => {
    this.telemetryService.reportEvent(WorkflowFormEventTypes.WorkflowFormUnpublished, {
      eventName: workflowEventNames[WorkflowFormEventTypes.WorkflowFormUnpublished],
      workflowId: params.workflowId,
      location: params.location,
      reason: params.reason,
    });
  };

  reportWorkflowFormLinkRotated = (params: {
    workflowId: string;
    location: WorkflowFormLocation;
  }) => {
    this.telemetryService.reportEvent(WorkflowFormEventTypes.WorkflowFormLinkRotated, {
      eventName: workflowEventNames[WorkflowFormEventTypes.WorkflowFormLinkRotated],
      workflowId: params.workflowId,
      location: params.location,
    });
  };

  reportWorkflowFormPreviewViewed = (params: {
    workflowId?: string;
    location: WorkflowFormLocation;
  }) => {
    this.telemetryService.reportEvent(WorkflowFormEventTypes.WorkflowFormPreviewViewed, {
      eventName: workflowEventNames[WorkflowFormEventTypes.WorkflowFormPreviewViewed],
      ...(params.workflowId && { workflowId: params.workflowId }),
      location: params.location,
    });
  };
}
