/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type { SecurityServiceStart } from '@kbn/core-security-server';
import type { AuditEvent } from '@kbn/security-plugin-types-server';
import type { WorkflowFormAccess } from '../../../forms/form_saved_object';
import {
  getWorkflowFormSavedObjectId,
  WORKFLOW_FORM_SAVED_OBJECT_TYPE,
} from '../../../forms/form_saved_object';
import type {
  WorkflowFormAuditLog,
  WorkflowFormAuditParams,
  WorkflowFormRetireReason,
} from '../../../forms/types';
import type { WorkflowsService } from '../../workflows_management_service';

/**
 * Stable action names for xpack.security.audit.ignore_filters.
 * Bulk create/delete APIs use dedicated actions (`workflow_bulk_*`) so operators can filter bulk
 * traffic without matching on message text.
 */
export const WorkflowManagementAuditActions = {
  CREATE: 'workflow_create',
  BULK_CREATE: 'workflow_bulk_create',
  UPDATE: 'workflow_update',
  RESTORE: 'workflow_restore',
  DELETE: 'workflow_delete',
  BULK_DELETE: 'workflow_bulk_delete',
  CLONE: 'workflow_clone',
  EXPORT: 'workflow_export',
  MGET: 'workflow_mget',
  QUOTA_READ: 'workflow_quota_read',
  GET: 'workflow_get',
  RUN: 'workflow_run',
  TEST: 'workflow_test',
  TEST_STEP: 'workflow_test_step',
  CANCEL_EXECUTION: 'workflow_execution_cancel',
  RESUME_EXECUTION: 'workflow_execution_resume',
  HITL_WAITING: 'workflow_hitl_waiting',
  HITL_TIMED_OUT: 'workflow_hitl_timed_out',
  FORM_LINK_READ: 'workflow_form_link_read',
  FORM_SECRET_ROTATE: 'workflow_form_secret_rotate',
  FORM_ACCESS_CHANGE: 'workflow_form_access_change',
  FORM_ENABLED_CHANGE: 'workflow_form_enabled_change',
  FORM_CREATE: 'workflow_form_create',
  FORM_RETIRE: 'workflow_form_retire',
  FORM_VIEW: 'workflow_form_view',
  FORM_SUBMIT: 'workflow_form_submit',
} as const;

const FORM_USER_AGENT_MAX_LENGTH = 512;

/** What happened to one public form request. Every value but `served` and `submitted` fails. */
export type WorkflowFormRequestOutcome =
  | 'served'
  | 'submitted'
  | 'uploaded'
  | 'invalid_input'
  | 'not_found'
  | 'rate_limited'
  | 'error';

const FORM_REQUEST_VERBS = {
  view: 'opened',
  load: 'loaded the form of',
  submit: 'submitted',
  upload: 'uploaded a file to',
} as const;

type WorkflowAuditEventType = 'access' | 'change' | 'creation' | 'deletion';

export interface WorkflowAuditFields {
  managed?: boolean;
  originalWorkflowId?: string | null;
  ownerPlugin?: string | null;
  spaceId?: string;
  reason?: string;
}

interface WorkflowAuditParams extends WorkflowAuditFields {
  id: string;
  error?: unknown;
}

const getManagedWorkflowMessageSuffix = (fields?: WorkflowAuditFields): string => {
  if (fields?.managed !== true) {
    return '';
  }

  return [
    'managed=true',
    fields.originalWorkflowId ? `originalWorkflowId=${fields.originalWorkflowId}` : undefined,
    fields.ownerPlugin ? `ownerPlugin=${fields.ownerPlugin}` : undefined,
    fields.spaceId ? `space=${fields.spaceId}` : undefined,
    fields.reason ? `reason=${fields.reason}` : undefined,
  ]
    .filter((field): field is string => field !== undefined)
    .map((field) => ` [${field}]`)
    .join('');
};

/**
 * Builds a workflow-management audit event (success vs failure from presence of `error`).
 * Non-`Error` values use ECS error code `Unknown` and `String(error)` as the message.
 */
function createEvent(
  action: string,
  eventType: WorkflowAuditEventType,
  message: string,
  error?: unknown,
  fields?: WorkflowAuditFields
): AuditEvent {
  const event: AuditEvent = {
    message: `${message}${getManagedWorkflowMessageSuffix(fields)}`,
    event: {
      action,
      category: ['database'],
      type: [eventType],
      outcome: error !== undefined ? 'failure' : 'success',
    },
  };

  if (error !== undefined) {
    event.error =
      error instanceof Error
        ? { code: error.name, message: error.message }
        : { code: 'Unknown', message: String(error) };
  }

  return event;
}

interface WorkflowManagementAuditLogDeps {
  service: WorkflowsService;
}

/**
 * Audit logger for workflow management.
 * Instantiated once with deps; each method takes only `request` + params.
 * Best-effort: sync throws are caught; audit never affects HTTP responses.
 */
export class WorkflowManagementAuditLog implements WorkflowFormAuditLog {
  private security?: SecurityServiceStart;

  constructor(private readonly deps: WorkflowManagementAuditLogDeps) {
    this.deps.service
      .getCoreStart()
      .then((coreStart) => {
        this.security = coreStart.security; // security service is initialized
      })
      .catch(() => {
        // Best-effort: do not fail requests if audit logging fails
      });
  }

  private getActor(request?: KibanaRequest): 'User' | 'System' {
    return request ? 'User' : 'System';
  }

  private log(request: KibanaRequest | undefined, event: AuditEvent): void {
    try {
      if (!this.security) {
        return;
      }
      const auditLogger = request
        ? this.security?.audit.asScoped(request)
        : this.security?.audit.withoutRequest;
      auditLogger?.log(event);
    } catch {
      // Best-effort only: never let audit affect the HTTP response.
    }
  }

  logWorkflowCreated(
    request: KibanaRequest | undefined,
    params: WorkflowAuditParams & { viaBulkImport?: boolean }
  ): void {
    const { id, viaBulkImport } = params;
    const actor = this.getActor(request);
    const message = viaBulkImport
      ? `${actor} created workflow via bulk import [id=${id}]`
      : `${actor} created workflow [id=${id}]`;
    const action = viaBulkImport
      ? WorkflowManagementAuditActions.BULK_CREATE
      : WorkflowManagementAuditActions.CREATE;
    this.log(request, createEvent(action, 'creation', message, undefined, params));
  }

  logWorkflowCreateFailed(
    request: KibanaRequest | undefined,
    error: unknown,
    options: WorkflowAuditFields & { bulkOperation?: boolean } = {}
  ): void {
    const actor = this.getActor(request);
    const message = options.bulkOperation
      ? `${actor} failed bulk workflow create`
      : `${actor} failed to create a workflow`;
    const action = options.bulkOperation
      ? WorkflowManagementAuditActions.BULK_CREATE
      : WorkflowManagementAuditActions.CREATE;
    this.log(request, createEvent(action, 'creation', message, error, options));
  }

  /**
   * One `workflow_bulk_create` audit per created workflow and per failed bulk row (bulk POST /api/workflows).
   */
  logBulkWorkflowCreateResults(
    request: KibanaRequest | undefined,
    params: {
      created: ReadonlyArray<{ id: string }>;
      failed: ReadonlyArray<{ index: number; id: string; error: string }>;
    }
  ): void {
    const actor = this.getActor(request);
    for (const workflow of params.created) {
      this.log(
        request,
        createEvent(
          WorkflowManagementAuditActions.BULK_CREATE,
          'creation',
          `${actor} created workflow via bulk import [id=${workflow.id}]`
        )
      );
    }
    for (const row of params.failed) {
      this.log(
        request,
        createEvent(
          WorkflowManagementAuditActions.BULK_CREATE,
          'creation',
          `${actor} failed to create workflow via bulk import [index=${row.index}] [id=${row.id}]`,
          row.error
        )
      );
    }
  }

  logWorkflowUpdated(request: KibanaRequest | undefined, params: WorkflowAuditParams): void {
    const { id, error } = params;
    const actor = this.getActor(request);
    const message =
      error !== undefined
        ? `${actor} failed to update workflow [id=${id}]`
        : `${actor} updated workflow [id=${id}]`;
    this.log(
      request,
      createEvent(WorkflowManagementAuditActions.UPDATE, 'change', message, error, params)
    );
  }

  logWorkflowRestored(
    request: KibanaRequest | undefined,
    params: WorkflowAuditParams & { eventId: string; version?: number; sequence?: number }
  ): void {
    const { id, eventId, version, sequence, error } = params;
    const actor = this.getActor(request);
    const metadataSuffix = [
      sequence !== undefined ? `[sequence=${sequence}]` : undefined,
      version !== undefined ? `[version=${version}]` : undefined,
    ]
      .filter((part): part is string => part !== undefined)
      .join(' ');
    const metadataPart = metadataSuffix.length > 0 ? ` ${metadataSuffix}` : '';
    const message =
      error !== undefined
        ? `${actor} failed to restore workflow from history [id=${id}] [eventId=${eventId}]`
        : `${actor} restored workflow from history [id=${id}] [eventId=${eventId}]${metadataPart}`;
    this.log(
      request,
      createEvent(WorkflowManagementAuditActions.RESTORE, 'change', message, error, params)
    );
  }

  logWorkflowDeleted(
    request: KibanaRequest | undefined,
    params: WorkflowAuditParams & { viaBulkDelete?: boolean; force?: boolean }
  ): void {
    const { id, viaBulkDelete, force, error } = params;
    const actor = this.getActor(request);
    const forceTag = force ? ' (force)' : '';
    let message: string;
    if (error !== undefined) {
      message = viaBulkDelete
        ? `${actor} failed to delete workflow via bulk delete [id=${id}]${forceTag}`
        : `${actor} failed to delete workflow [id=${id}]${forceTag}`;
    } else {
      message = viaBulkDelete
        ? `${actor} deleted workflow via bulk delete [id=${id}]${forceTag}`
        : `${actor} deleted workflow [id=${id}]${forceTag}`;
    }
    const action = viaBulkDelete
      ? WorkflowManagementAuditActions.BULK_DELETE
      : WorkflowManagementAuditActions.DELETE;
    this.log(request, createEvent(action, 'deletion', message, error, params));
  }

  /**
   * One `workflow_bulk_delete` audit event per successfully removed id and per failed id (bulk API).
   */
  logBulkWorkflowDeleteResults(
    request: KibanaRequest | undefined,
    params: {
      successfulIds: readonly string[];
      failures: ReadonlyArray<{ id: string; error: string } & WorkflowAuditFields>;
      force?: boolean;
      workflows?: ReadonlyArray<{ id: string } & WorkflowAuditFields>;
    }
  ): void {
    const actor = this.getActor(request);
    const forceTag = params.force ? ' (force)' : '';
    for (const id of params.successfulIds) {
      const workflow = params.workflows?.find((candidate) => candidate.id === id);
      this.log(
        request,
        createEvent(
          WorkflowManagementAuditActions.BULK_DELETE,
          'deletion',
          `${actor} deleted workflow via bulk delete [id=${id}]${forceTag}`,
          undefined,
          workflow
        )
      );
    }
    for (const f of params.failures) {
      this.log(
        request,
        createEvent(
          WorkflowManagementAuditActions.BULK_DELETE,
          'deletion',
          `${actor} failed to delete workflow via bulk delete [id=${f.id}]${forceTag}`,
          f.error,
          f
        )
      );
    }
  }

  logBulkWorkflowDeleteFailed(
    request: KibanaRequest | undefined,
    error: unknown,
    options: WorkflowAuditFields & { force?: boolean } = {}
  ): void {
    const actor = this.getActor(request);
    const forceTag = options.force ? ' (force)' : '';
    this.log(
      request,
      createEvent(
        WorkflowManagementAuditActions.BULK_DELETE,
        'deletion',
        `${actor} failed bulk workflow delete${forceTag}`,
        error,
        options
      )
    );
  }

  logWorkflowCloned(
    request: KibanaRequest,
    params: { sourceId: string; newId?: string; error?: unknown }
  ): void {
    const { sourceId, newId, error } = params;
    const message =
      error !== undefined
        ? `User failed to clone workflow [id=${sourceId}]`
        : `User cloned workflow [sourceId=${sourceId}] to [id=${newId}]`;
    this.log(
      request,
      createEvent(WorkflowManagementAuditActions.CLONE, 'creation', message, error)
    );
  }

  /**
   * Export audit: one `workflow_export` event per id on success; a single failure event when `error` is set.
   */
  logWorkflowsExported(
    request: KibanaRequest,
    params: { ids?: readonly string[]; error?: unknown }
  ): void {
    const { ids, error } = params;
    if (error !== undefined) {
      this.log(
        request,
        createEvent(
          WorkflowManagementAuditActions.EXPORT,
          'access',
          'User failed to export workflows',
          error
        )
      );
      return;
    }
    for (const id of ids ?? []) {
      this.log(
        request,
        createEvent(
          WorkflowManagementAuditActions.EXPORT,
          'access',
          `User exported workflow [id=${id}]`
        )
      );
    }
  }

  logWorkflowAccessed(request: KibanaRequest, params: { id: string; error?: unknown }): void {
    const { id, error } = params;
    const message =
      error !== undefined
        ? `User failed to read workflow [id=${id}]`
        : `User accessed workflow [id=${id}]`;
    this.log(request, createEvent(WorkflowManagementAuditActions.GET, 'access', message, error));
  }

  logWorkflowMget(
    request: KibanaRequest,
    params: { requestedCount?: number; returnedCount?: number; error?: unknown }
  ): void {
    const { error, requestedCount, returnedCount } = params;
    const message =
      error !== undefined
        ? `User failed workflows mget: ${String(error)}`
        : `User requested workflows by ids: requested ${requestedCount}, returned ${returnedCount}`;
    this.log(request, createEvent(WorkflowManagementAuditActions.MGET, 'access', message, error));
  }

  logWorkflowQuotaRead(
    request: KibanaRequest,
    params: { requestedCount: number; returnedCount?: number; error?: unknown }
  ): void {
    const { requestedCount, returnedCount, error } = params;
    const message =
      error !== undefined
        ? `User failed to read workflow trigger quota usage: requested ${requestedCount}`
        : `User read workflow trigger quota usage: requested ${requestedCount}, returned ${returnedCount}`;
    this.log(
      request,
      createEvent(WorkflowManagementAuditActions.QUOTA_READ, 'access', message, error)
    );
  }

  logWorkflowRun(
    request: KibanaRequest,
    params: { workflowId: string; executionId?: string; error?: unknown }
  ): void {
    const { workflowId, executionId, error } = params;
    const message =
      error !== undefined
        ? `User failed to run workflow [id=${workflowId}]`
        : `User ran workflow [id=${workflowId}] [executionId=${executionId}]`;
    this.log(request, createEvent(WorkflowManagementAuditActions.RUN, 'change', message, error));
  }

  logWorkflowTest(
    request: KibanaRequest,
    params: { workflowExecutionId: string; workflowId?: string; error?: unknown }
  ): void {
    const { workflowExecutionId, workflowId, error } = params;
    const wfPart = workflowId !== undefined ? `[workflowId=${workflowId}]` : '[draft yaml]';
    const executionPart =
      workflowExecutionId !== undefined ? `[executionId=${workflowExecutionId}]` : '';
    const message =
      error !== undefined
        ? `User failed to test workflow ${wfPart} ${executionPart}`
        : `User tested workflow ${wfPart} ${executionPart}`;
    this.log(request, createEvent(WorkflowManagementAuditActions.TEST, 'change', message, error));
  }

  logWorkflowStepTest(
    request: KibanaRequest,
    params: {
      stepId: string;
      workflowExecutionId: string;
      workflowId?: string;
      error?: unknown;
    }
  ): void {
    const { stepId, workflowExecutionId, workflowId, error } = params;
    const wfPart = workflowId !== undefined ? `[workflowId=${workflowId}]` : '[draft yaml]';
    const executionPart =
      workflowExecutionId !== undefined ? `[executionId=${workflowExecutionId}]` : '';
    const message =
      error !== undefined
        ? `User failed to test workflow step [stepId=${stepId}] ${wfPart} ${executionPart}`
        : `User tested workflow step [stepId=${stepId}] ${wfPart} ${executionPart}`;
    this.log(
      request,
      createEvent(WorkflowManagementAuditActions.TEST_STEP, 'change', message, error)
    );
  }

  logExecutionCanceled(
    request: KibanaRequest | undefined,
    params: {
      executionId?: string;
      /** Used for bulk-cancel failures where no single execution id applies. */
      workflowId?: string;
      error?: unknown;
      channel?: string;
    }
  ): void {
    const { executionId, workflowId, error, channel } = params;
    const actor = this.getActor(request);
    const channelPart = channel !== undefined ? ` [channel=${channel}]` : '';

    let targetPart = '';
    if (executionId !== undefined) {
      targetPart = `[executionId=${executionId}]`;
    } else if (workflowId !== undefined) {
      targetPart = `[workflowId=${workflowId}]`;
    }

    let message: string;
    if (error !== undefined && executionId === undefined) {
      message = `${actor} failed to cancel all active workflow executions ${targetPart}${channelPart}`;
    } else if (error !== undefined) {
      message = `${actor} failed to cancel workflow execution ${targetPart}${channelPart}`;
    } else {
      message = `${actor} canceled workflow execution ${targetPart}${channelPart}`;
    }

    this.log(
      request,
      createEvent(WorkflowManagementAuditActions.CANCEL_EXECUTION, 'change', message, error)
    );
  }

  logExecutionResumed(
    request: KibanaRequest | undefined,
    params: {
      executionId: string;
      error?: unknown;
      /** Present on success; mirrors execution context written by the engine. */
      resumedBy?: string;
      channel?: string;
      /** Present on failure when releasing the step claim was attempted. */
      claimReleased?: boolean;
    }
  ): void {
    const { executionId, error, resumedBy, channel, claimReleased } = params;
    const actor = this.getActor(request);
    const channelPart = channel !== undefined ? ` [channel=${channel}]` : '';
    let message: string;
    if (error !== undefined) {
      const claimReleasedPart =
        claimReleased !== undefined ? ` [claimReleased=${claimReleased}]` : '';
      message = `${actor} failed to resume workflow execution [executionId=${executionId}]${channelPart}${claimReleasedPart}`;
    } else {
      const responderPart = resumedBy !== undefined ? ` [responder=${resumedBy}]` : '';
      message = `${actor} resumed workflow execution [executionId=${executionId}]${responderPart}${channelPart}`;
    }
    this.log(
      request,
      createEvent(WorkflowManagementAuditActions.RESUME_EXECUTION, 'change', message, error)
    );
  }

  logHitlWaiting(
    request: KibanaRequest | undefined,
    params: { executionId: string; stepExecutionId?: string; stepType?: string }
  ): void {
    const { executionId, stepExecutionId, stepType } = params;
    const actor = this.getActor(request);
    const stepPart = stepExecutionId !== undefined ? ` [stepExecutionId=${stepExecutionId}]` : '';
    const typePart = stepType !== undefined ? ` [stepType=${stepType}]` : '';
    this.log(
      request,
      createEvent(
        WorkflowManagementAuditActions.HITL_WAITING,
        'change',
        `${actor} opened HITL wait [executionId=${executionId}]${stepPart}${typePart}`
      )
    );
  }

  logHitlTimedOut(
    request: KibanaRequest | undefined,
    params: { executionId: string; stepExecutionId?: string; stepType?: string }
  ): void {
    const { executionId, stepExecutionId, stepType } = params;
    const actor = this.getActor(request);
    const stepPart = stepExecutionId !== undefined ? ` [stepExecutionId=${stepExecutionId}]` : '';
    const typePart = stepType !== undefined ? ` [stepType=${stepType}]` : '';
    this.log(
      request,
      createEvent(
        WorkflowManagementAuditActions.HITL_TIMED_OUT,
        'change',
        `${actor} timed out HITL wait [executionId=${executionId}]${stepPart}${typePart}`
      )
    );
  }

  logFormLinkRead(request: KibanaRequest, params: WorkflowFormAuditParams): void {
    this.logFormEvent(request, WorkflowManagementAuditActions.FORM_LINK_READ, 'access', {
      ...params,
      verb: 'read the link of',
    });
  }

  logFormSecretRotated(request: KibanaRequest, params: WorkflowFormAuditParams): void {
    this.logFormEvent(request, WorkflowManagementAuditActions.FORM_SECRET_ROTATE, 'change', {
      ...params,
      verb: 'rotated the secret of',
    });
  }

  logFormAccessChanged(
    request: KibanaRequest | undefined,
    params: WorkflowFormAuditParams & { access: WorkflowFormAccess | null }
  ): void {
    this.logFormEvent(request, WorkflowManagementAuditActions.FORM_ACCESS_CHANGE, 'change', {
      ...params,
      verb: 'set the access level of',
      detail: `access=${params.access?.level ?? 'none'}`,
    });
  }

  logFormEnabledChanged(
    request: KibanaRequest,
    params: WorkflowFormAuditParams & { enabled: boolean }
  ): void {
    this.logFormEvent(request, WorkflowManagementAuditActions.FORM_ENABLED_CHANGE, 'change', {
      ...params,
      verb: params.enabled ? 'enabled' : 'disabled',
    });
  }

  logFormCreated(request: KibanaRequest | undefined, params: WorkflowFormAuditParams): void {
    this.logFormEvent(request, WorkflowManagementAuditActions.FORM_CREATE, 'creation', {
      ...params,
      verb: 'created',
    });
  }

  logFormRetired(
    request: KibanaRequest | undefined,
    params: WorkflowFormAuditParams & { reason: WorkflowFormRetireReason }
  ): void {
    this.logFormEvent(request, WorkflowManagementAuditActions.FORM_RETIRE, 'deletion', {
      ...params,
      verb: 'retired',
      detail: `reason=${params.reason}`,
    });
  }

  /**
   * Logs one public form request, also a failed one. The visitor is anonymous, so the event
   * carries the socket IP (added by the audit logger) and the user agent. Never the secret.
   */
  logFormRequest(
    request: KibanaRequest,
    params: {
      /**
       * `view` opens the form URL (audited only when it fails), `load` reads the form
       * definition, `submit` posts it.
       */
      kind: 'view' | 'load' | 'submit' | 'upload';
      /** The form the link id named. Unset until its secret matched. */
      ref?: { workflowId: string; formId: string };
      spaceId: string;
      outcome: WorkflowFormRequestOutcome;
      /** Why the visitor got the 404. The visitor never sees it. */
      reason?: string;
      executionId?: string;
      error?: unknown;
    }
  ): void {
    const { kind, ref, spaceId, outcome, reason, executionId, error } = params;
    const ids = ref ? `[workflowId=${ref.workflowId}] [formId=${ref.formId}] ` : '';
    const failed = outcome !== 'served' && outcome !== 'submitted' && outcome !== 'uploaded';
    const executionPart = executionId ? ` [executionId=${executionId}]` : '';
    const reasonPart = reason ? ` [reason=${reason}]` : '';
    const event = createEvent(
      kind === 'submit' || kind === 'upload'
        ? WorkflowManagementAuditActions.FORM_SUBMIT
        : WorkflowManagementAuditActions.FORM_VIEW,
      kind === 'submit' || kind === 'upload' ? 'creation' : 'access',
      `Anonymous visitor ${FORM_REQUEST_VERBS[kind]} workflow form ${ids}[space=${spaceId}] [outcome=${outcome}]${reasonPart}${executionPart}`,
      error
    );
    const userAgent = request.headers['user-agent'];
    this.log(request, {
      ...event,
      event: { ...event.event, outcome: failed ? 'failure' : 'success' },
      // The visitor controls this header, so keep the audit record bounded.
      ...(typeof userAgent === 'string'
        ? { user_agent: { original: userAgent.slice(0, FORM_USER_AGENT_MAX_LENGTH) } }
        : {}),
    });
  }

  private logFormEvent(
    request: KibanaRequest | undefined,
    action: string,
    eventType: WorkflowAuditEventType,
    params: WorkflowFormAuditParams & { verb: string; detail?: string }
  ): void {
    const { workflowId, formId, spaceId, verb, detail, error } = params;
    const fields = `[workflowId=${workflowId}] [formId=${formId}] [space=${spaceId}]${
      detail ? ` [${detail}]` : ''
    }`;
    const actor = this.getActor(request);
    const message =
      error !== undefined
        ? `${actor} failed to run "${verb}" on workflow form ${fields}`
        : `${actor} ${verb} workflow form ${fields}`;
    this.log(request, {
      ...createEvent(action, eventType, message, error),
      kibana: {
        saved_object: {
          type: WORKFLOW_FORM_SAVED_OBJECT_TYPE,
          id: getWorkflowFormSavedObjectId({ workflowId, formId }),
        },
      },
    });
  }
}
