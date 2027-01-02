/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { computeTokenHmac, timingSafeEqualHex } from '@kbn/crypto';
import { i18n } from '@kbn/i18n';
import { ExecutionStatus, isHitlWaitStepType, readHitlExternalResumeToken } from '@kbn/workflows';
import type { ResumeWorkflowExecutionResponseDto, WorkflowStepExecutionDto } from '@kbn/workflows';
import {
  WorkflowExecutionInvalidStatusError,
  WorkflowExecutionNotFoundError,
} from '@kbn/workflows/common/errors';
import type { WorkflowFormDefinition } from '@kbn/workflows/common/forms';
import { getAllConditionalFields } from '@kbn/workflows/spec/lib/conditional_inputs';
import type { FormInputIssue } from '@kbn/workflows/spec/lib/form_inputs';
import { validateFormInputs } from '@kbn/workflows/spec/lib/form_inputs';
import type { JsonModelSchemaType } from '@kbn/workflows/spec/schema/common/json_model_schema';
import { FormUiSchema } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import { ExternalResumeError } from './external_resume_error';
import {
  parseExternalResumeFormBody,
  validateExternalResumeInput,
} from './external_resume_form_fields';
import { toFormInputs } from '../../forms/form_submission';
import { withHitlClaim } from '../hitl_claim_release';
import type { WorkflowsService } from '../workflows_management_service';

const FORM_TITLE = i18n.translate('workflows.externalResume.formTitle', {
  defaultMessage: 'Submit your response',
});

const FORM_DEFAULT_MESSAGE = i18n.translate('workflows.externalResume.formDefaultMessage', {
  defaultMessage: 'Please provide the requested information below.',
});

export interface ExternalResumeViaGetParams {
  token: string;
  executionId: string;
  stepId: string;
  spaceId: string;
  query: Record<string, unknown>;
}

export interface ExternalResumeWorkflowExecutionWithInputParams {
  token: string;
  executionId: string;
  stepId: string;
  spaceId: string;
  input: Record<string, unknown>;
}

export interface ExternalResumeFormParams {
  token: string;
  executionId: string;
  stepId: string;
  spaceId: string;
}

export interface ExternalResumeFormSubmitParams extends ExternalResumeFormParams {
  values: Record<string, unknown>;
}

/** The result of a form submit: the step resumed, or one issue per invalid field. */
export type ExternalResumeFormSubmitResult =
  | { status: 'submitted'; resumed: ResumeWorkflowExecutionResponseDto }
  | { status: 'invalid'; issues: FormInputIssue[] };

interface ResolvedExternalResumeContext {
  stepExecution: WorkflowStepExecutionDto;
}

export async function resumeWorkflowExecutionExternallyViaGet(
  workflowsService: WorkflowsService,
  { token, executionId, stepId, spaceId, query }: ExternalResumeViaGetParams
): Promise<ResumeWorkflowExecutionResponseDto> {
  const { stepExecution } = await resolveExternalResumeContext(workflowsService, {
    token,
    executionId,
    stepId,
    spaceId,
  });

  if (stepExecution.stepType === 'waitForApproval') {
    if (!Object.hasOwn(query, 'approved')) {
      throw new ExternalResumeError('approved query parameter is required', 400, true);
    }

    return resumeWorkflowExecutionWithResolvedContext(workflowsService, {
      stepExecutionId: stepExecution.id,
      executionId,
      spaceId,
      input: { approved: parseApprovedQueryParam(query.approved) },
    });
  }

  if (stepExecution.stepType === 'waitForInput') {
    const schema = getStepInputSchema(stepExecution.input);
    const queryInput = getExternalResumeInputFromQuery(query, schema);
    if (Object.keys(queryInput).length === 0) {
      throw new ExternalResumeError(
        'Query-param resume requires at least one schema field; use the form link instead.',
        400,
        true
      );
    }

    const validatedInput = parseExternalResumeFormSubmission(queryInput, schema);

    return resumeWorkflowExecutionWithResolvedContext(workflowsService, {
      stepExecutionId: stepExecution.id,
      executionId,
      spaceId,
      input: validatedInput,
    });
  }

  throw new ExternalResumeError('This workflow step does not support external resume', 400, true);
}

export async function resumeWorkflowExecutionExternallyWithInput(
  workflowsService: WorkflowsService,
  { token, executionId, stepId, spaceId, input }: ExternalResumeWorkflowExecutionWithInputParams
): Promise<ResumeWorkflowExecutionResponseDto> {
  const { stepExecution } = await resolveExternalResumeContext(workflowsService, {
    token,
    executionId,
    stepId,
    spaceId,
  });

  if (stepExecution.stepType === 'waitForApproval') {
    if (typeof input.approved !== 'boolean') {
      throw new ExternalResumeError('approved boolean is required', 400, true);
    }

    return resumeWorkflowExecutionWithResolvedContext(workflowsService, {
      stepExecutionId: stepExecution.id,
      executionId,
      spaceId,
      input: { approved: input.approved },
    });
  }

  if (stepExecution.stepType !== 'waitForInput') {
    throw new ExternalResumeError(
      'This workflow step does not accept structured external input',
      400,
      true
    );
  }

  const schema = getStepInputSchema(stepExecution.input);
  const validatedInput = parseExternalResumeFormSubmission(input, schema);

  return resumeWorkflowExecutionWithResolvedContext(workflowsService, {
    stepExecutionId: stepExecution.id,
    executionId,
    spaceId,
    input: validatedInput,
  });
}

/**
 * Checks the resume link of a `waitForInput` step and returns what the form app needs to draw its
 * form. Never the workflow steps, the token, or a password default.
 */
export async function getExternalResumeFormDefinition(
  workflowsService: WorkflowsService,
  params: ExternalResumeFormParams
): Promise<WorkflowFormDefinition> {
  const { stepExecution } = await resolveExternalResumeFormContext(workflowsService, params);
  const stepInput = getStepInputRecord(stepExecution.input);
  const schema = getStepInputSchema(stepExecution.input);
  // Checked again on read: the step input is stored data. An invalid mapping is left out.
  const ui = FormUiSchema.safeParse(stepInput.ui);
  const message =
    typeof stepInput.message === 'string' && stepInput.message.length > 0
      ? stepInput.message
      : FORM_DEFAULT_MESSAGE;

  return {
    title: FORM_TITLE,
    description: message,
    ...(schema === undefined ? {} : { inputs: toFormInputs(schema) }),
    ...(ui.success && ui.data !== undefined ? { ui: ui.data } : {}),
  };
}

/**
 * Validates the JSON values of the form app like a workflow form does, then resumes the step. The
 * values of undeclared fields are dropped.
 */
export async function submitExternalResumeForm(
  workflowsService: WorkflowsService,
  { values, ...params }: ExternalResumeFormSubmitParams
): Promise<ExternalResumeFormSubmitResult> {
  const { stepExecution } = await resolveExternalResumeFormContext(workflowsService, params);
  const validation = validateFormInputs(getStepInputSchema(stepExecution.input), values);
  if (!validation.success) {
    return { status: 'invalid', issues: validation.issues };
  }

  const resumed = await resumeWorkflowExecutionWithResolvedContext(workflowsService, {
    stepExecutionId: stepExecution.id,
    executionId: params.executionId,
    spaceId: params.spaceId,
    input: validation.data,
  });
  return { status: 'submitted', resumed };
}

async function resolveExternalResumeFormContext(
  workflowsService: WorkflowsService,
  { token, executionId, stepId, spaceId }: ExternalResumeFormParams
): Promise<ResolvedExternalResumeContext> {
  const context = await resolveExternalResumeContext(workflowsService, {
    token,
    executionId,
    stepId,
    spaceId,
  });
  if (context.stepExecution.stepType !== 'waitForInput') {
    throw new ExternalResumeError(
      'This workflow step does not expose an external input form',
      400,
      true
    );
  }
  return context;
}

export function parseExternalResumeFormSubmission(
  body: Record<string, unknown>,
  schema: JsonModelSchemaType | undefined
): Record<string, unknown> {
  try {
    const parsed = parseExternalResumeFormBody(body, schema);
    return validateExternalResumeInput(parsed, schema);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid form submission';
    throw new ExternalResumeError(message, 400, true);
  }
}

async function resolveExternalResumeContext(
  workflowsService: WorkflowsService,
  {
    token,
    executionId,
    stepId,
    spaceId,
  }: {
    token: string;
    executionId: string;
    stepId: string;
    spaceId: string;
  }
): Promise<ResolvedExternalResumeContext> {
  const stepExecution = await workflowsService.getStepExecution(
    { executionId, id: stepId },
    spaceId
  );
  if (!stepExecution) {
    throw new ExternalResumeError('Workflow execution not found', 404);
  }

  const lookup = validateExternalResumeStepExecution(stepExecution);

  if ('reason' in lookup) {
    throw new ExternalResumeError('This workflow response link is no longer valid', 409);
  }

  const storedToken = readHitlExternalResumeToken(stepExecution);
  const expiresAtMs = storedToken ? Date.parse(storedToken.expiresAt) : NaN;
  if (!storedToken || !Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    throw new ExternalResumeError('Link expired or already used', 401);
  }

  const computed = computeTokenHmac(token, executionId, stepId, storedToken.expiresAt);
  if (!timingSafeEqualHex(computed, storedToken.hash)) {
    throw new ExternalResumeError('Invalid resume token', 401);
  }

  return { stepExecution };
}

async function resumeWorkflowExecutionWithResolvedContext(
  workflowsService: WorkflowsService,
  {
    stepExecutionId,
    executionId,
    spaceId,
    input,
  }: {
    stepExecutionId: string;
    executionId: string;
    spaceId: string;
    input: Record<string, unknown>;
  }
): Promise<ResumeWorkflowExecutionResponseDto> {
  const workflowsExecutionEngine = await workflowsService.getWorkflowsExecutionEngine();
  const resumedBy = `external_resume:${stepExecutionId}`;

  const claimed = await workflowsService.claimHitlStepForExternalResume(
    stepExecutionId,
    executionId,
    resumedBy,
    spaceId
  );
  if (!claimed) {
    throw new ExternalResumeError('This workflow response link is no longer valid', 409);
  }

  try {
    return await withHitlClaim(
      {
        workflowsService,
        logger: workflowsService.logger,
        executionId,
        stepExecutionId,
        claim: claimed,
        spaceId,
      },
      () =>
        workflowsExecutionEngine.resumeWorkflowExecution(executionId, spaceId, input, undefined, {
          resumedBy,
          stepExecutionId,
        })
    );
  } catch (error) {
    if (error instanceof WorkflowExecutionNotFoundError) {
      throw new ExternalResumeError('Workflow execution not found', 404);
    }
    if (error instanceof WorkflowExecutionInvalidStatusError) {
      throw new ExternalResumeError('Workflow execution is not waiting for external input', 409);
    }
    throw error;
  }
}

type ExternalResumeStepLookupFailureReason = 'step_not_waiting' | 'step_finished';

type ExternalResumeStepLookupResult =
  | { stepExecution: WorkflowStepExecutionDto }
  | { reason: ExternalResumeStepLookupFailureReason };

function validateExternalResumeStepExecution(
  stepExecution: WorkflowStepExecutionDto
): ExternalResumeStepLookupResult {
  if (
    !isHitlWaitStepType(stepExecution.stepType) ||
    stepExecution.status !== ExecutionStatus.WAITING_FOR_INPUT
  ) {
    return { reason: 'step_not_waiting' };
  }

  if (stepExecution.finishedAt || stepExecution.error) {
    return { reason: 'step_finished' };
  }

  return { stepExecution };
}

function getStepInputRecord(input: unknown): Record<string, unknown> {
  if (input != null && typeof input === 'object') {
    return input as Record<string, unknown>;
  }
  return {};
}

function getStepInputSchema(input: unknown): JsonModelSchemaType | undefined {
  const stepInput = getStepInputRecord(input);
  const schema = stepInput.schema;
  if (schema != null && typeof schema === 'object') {
    return schema as JsonModelSchemaType;
  }
  return undefined;
}

function normalizeExternalResumeQueryValue(value: unknown, fieldSchema: unknown): unknown {
  if (!Array.isArray(value)) {
    return value;
  }

  const fieldType = (fieldSchema as { type?: string } | undefined)?.type;
  return fieldType === 'array' ? value : value[0];
}

function getExternalResumeInputFromQuery(
  query: Record<string, unknown>,
  schema: JsonModelSchemaType | undefined
): Record<string, unknown> {
  // Every branch field: the validator drops the values of the inactive branches.
  const properties = getAllConditionalFields(schema)?.properties ?? {};
  const allowed = new Set(Object.keys(properties));
  const input: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(query)) {
    if (key !== 'token' && allowed.has(key)) {
      input[key] = normalizeExternalResumeQueryValue(value, properties[key]);
    }
  }

  return input;
}

export function parseApprovedQueryParam(value: unknown): boolean {
  if (value === true || value === 'true') {
    return true;
  }

  if (value === false || value === 'false') {
    return false;
  }

  throw new ExternalResumeError('approved query parameter must be true or false', 400, true);
}

export function resolveExternalResumeCredentials(query: { token?: string }): { token: string } {
  const { token } = query;
  if (typeof token !== 'string' || token.length === 0) {
    throw new ExternalResumeError('token query parameter is required', 401);
  }
  return { token };
}
