/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useQueryClient } from '@kbn/react-query';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import {
  DEFAULT_WAIT_FOR_APPROVAL_APPROVE_LABEL,
  DEFAULT_WAIT_FOR_APPROVAL_REJECT_LABEL,
  ExecutionStatus,
  getStepByNameFromNestedSteps,
} from '@kbn/workflows';
import type { JsonModelSchemaType } from '@kbn/workflows/spec/schema/common/json_model_schema';
import type { PageUi } from '@kbn/workflows/spec/schema/triggers/page_trigger_schema';
import { PageUiSchema } from '@kbn/workflows/spec/schema/triggers/page_trigger_schema';
import { useStepExecution } from './use_step_execution';
import type { ApprovalLabels } from '../ui/resume_execution_button';

export interface WaitingStepResume {
  waitingStepExecutionId: string | undefined;
  waitingStepStartedAt: string | undefined;
  resumeMessage: string | undefined;
  resumeSchema: JsonModelSchemaType | undefined;
  /** Layout hints for the form drawn from `resumeSchema`. */
  resumeUi?: PageUi;
  approvalLabels: ApprovalLabels | undefined;
  isBreakpointPause?: boolean;
  pausedStepInput?: Record<string, unknown>;
  /** True when the waiting step is known but its input could not be fetched. */
  hasResumeError: boolean;
  retryResume: () => void;
}

const approvalLabelsFrom = (approveLabel?: string, rejectLabel?: string): ApprovalLabels => ({
  approveLabel:
    typeof approveLabel === 'string' ? approveLabel : DEFAULT_WAIT_FOR_APPROVAL_APPROVE_LABEL,
  rejectLabel:
    typeof rejectLabel === 'string' ? rejectLabel : DEFAULT_WAIT_FOR_APPROVAL_REJECT_LABEL,
});

interface WaitingStepInput {
  message?: unknown;
  schema?: unknown;
  ui?: unknown;
  approveLabel?: unknown;
  rejectLabel?: unknown;
}

const waitingStepInput = (input: unknown): WaitingStepInput | undefined =>
  input != null && typeof input === 'object' ? (input as WaitingStepInput) : undefined;

/** Prompt copied onto a selected wait step, including one that belongs to a child run. */
export function resumeMessageForStepExecution(
  step: { input?: unknown } | undefined
): string | undefined {
  const message = waitingStepInput(step?.input)?.message;
  return typeof message === 'string' && message.length > 0 ? message : undefined;
}

/** JSON Schema copied onto a selected waitForInput step, including one that belongs to a child run. */
export function resumeSchemaForStepExecution(
  step: { input?: unknown } | undefined
): JsonModelSchemaType | undefined {
  const schema = waitingStepInput(step?.input)?.schema;
  if (schema == null || typeof schema !== 'object' || Array.isArray(schema)) {
    return undefined;
  }
  return schema as JsonModelSchemaType;
}

/** The layout hints of a waitForInput step's form, when the step has some the form can use. */
export function resumeUiForStepExecution(
  step: { input?: unknown } | undefined
): PageUi | undefined {
  const parsed = PageUiSchema.safeParse(waitingStepInput(step?.input)?.ui);
  return parsed.success ? parsed.data : undefined;
}

/** Approve/Reject labels for a selected wait step, including one that belongs to a child run. */
export function approvalLabelsForStepExecution(step: {
  stepType?: string;
  input?: unknown;
}): ApprovalLabels | undefined {
  const input = waitingStepInput(step.input);
  const isApproval =
    step.stepType === 'waitForApproval' ||
    typeof input?.approveLabel === 'string' ||
    typeof input?.rejectLabel === 'string';
  if (!isApproval) return undefined;
  return approvalLabelsFrom(
    typeof input?.approveLabel === 'string' ? input.approveLabel : undefined,
    typeof input?.rejectLabel === 'string' ? input.rejectLabel : undefined
  );
}

/** Resolves the active waitForInput pause and its resume copy for Provide action / Approve–Reject. */
export function useWaitingStepResume(
  executionId: string,
  workflowExecution: WorkflowExecutionDto | null | undefined
): WaitingStepResume {
  const queryClient = useQueryClient();

  const waitingStep = useMemo(() => {
    if (
      !workflowExecution ||
      workflowExecution.id !== executionId ||
      workflowExecution.status !== ExecutionStatus.WAITING_FOR_INPUT
    ) {
      return undefined;
    }
    return workflowExecution.stepExecutions?.find(
      (step) => step.status === ExecutionStatus.WAITING_FOR_INPUT
    );
  }, [executionId, workflowExecution]);

  const waitingStepExecutionId = waitingStep?.id;
  const waitingStepStartedAt = waitingStep?.startedAt;
  const waitingStepType = waitingStep?.stepType;
  const waitingStepId = waitingStep?.stepId;
  const workflowSteps = workflowExecution?.workflowDefinition?.steps;

  const {
    data: pausedStepFullData,
    isLoading: isPausedStepLoading,
    isError: isPausedStepError,
    refetch: refetchPausedStep,
  } = useStepExecution(executionId, waitingStepExecutionId, ExecutionStatus.WAITING_FOR_INPUT);

  const hasResumeError = Boolean(waitingStepExecutionId && isPausedStepError);
  const retryResume = useCallback(() => {
    void refetchPausedStep();
  }, [refetchPausedStep]);

  const prevWaitingStepExecutionIdRef = useRef<string | undefined>();
  useEffect(() => {
    const previousWaitingStepExecutionId = prevWaitingStepExecutionIdRef.current;
    if (previousWaitingStepExecutionId && !waitingStepExecutionId) {
      // Execution left WAITING_FOR_INPUT — nudge full step I/O fetches so output
      // appears without a manual page refresh (same lazy-load path as waitForInput).
      void queryClient.invalidateQueries({ queryKey: ['stepExecution', executionId] });
    }
    prevWaitingStepExecutionIdRef.current = waitingStepExecutionId;
  }, [waitingStepExecutionId, executionId, queryClient]);

  return useMemo(() => {
    const isBreakpointPause =
      waitingStep?.state?.breakpointPaused === true ||
      pausedStepFullData?.state?.breakpointPaused === true;

    if (waitingStepExecutionId && isBreakpointPause) {
      const rawPausedInput = pausedStepFullData?.input ?? waitingStep?.input;
      const pausedStepInput =
        rawPausedInput != null &&
        typeof rawPausedInput === 'object' &&
        !Array.isArray(rawPausedInput)
          ? (rawPausedInput as Record<string, unknown>)
          : undefined;
      return {
        waitingStepExecutionId,
        waitingStepStartedAt,
        resumeMessage: undefined,
        resumeSchema: undefined,
        approvalLabels: undefined,
        isBreakpointPause: true,
        pausedStepInput,
        hasResumeError,
        retryResume,
      };
    }

    const inputReady =
      Boolean(waitingStepExecutionId) &&
      !isPausedStepLoading &&
      pausedStepFullData?.id === waitingStepExecutionId;

    if (!inputReady) {
      if (waitingStepExecutionId && waitingStepType === 'waitForApproval') {
        const definitionStep =
          waitingStepId && workflowSteps
            ? getStepByNameFromNestedSteps(workflowSteps, waitingStepId)
            : null;
        const withConfig =
          definitionStep?.type === 'waitForApproval'
            ? (definitionStep.with as
                | {
                    message?: string;
                    approveLabel?: string;
                    rejectLabel?: string;
                  }
                | undefined)
            : undefined;

        return {
          waitingStepExecutionId,
          waitingStepStartedAt,
          resumeMessage: typeof withConfig?.message === 'string' ? withConfig.message : undefined,
          resumeSchema: undefined,
          approvalLabels: approvalLabelsFrom(withConfig?.approveLabel, withConfig?.rejectLabel),
          hasResumeError,
          retryResume,
        };
      }
      return {
        waitingStepExecutionId: undefined,
        waitingStepStartedAt: undefined,
        resumeMessage: undefined,
        resumeSchema: undefined,
        approvalLabels: undefined,
        hasResumeError,
        retryResume,
      };
    }

    const stepInput = pausedStepFullData?.input as
      | {
          message?: string;
          schema?: JsonModelSchemaType;
          approveLabel?: string;
          rejectLabel?: string;
        }
      | undefined;
    const stepType = pausedStepFullData?.stepType ?? waitingStepType;
    const isApproval =
      stepType === 'waitForApproval' ||
      typeof stepInput?.approveLabel === 'string' ||
      typeof stepInput?.rejectLabel === 'string';

    return {
      waitingStepExecutionId,
      waitingStepStartedAt,
      resumeMessage: stepInput?.message,
      resumeSchema: stepInput?.schema,
      resumeUi: resumeUiForStepExecution({ input: stepInput }),
      approvalLabels: isApproval
        ? approvalLabelsFrom(stepInput?.approveLabel, stepInput?.rejectLabel)
        : undefined,
      hasResumeError,
      retryResume,
    };
  }, [
    hasResumeError,
    isPausedStepLoading,
    pausedStepFullData,
    retryResume,
    waitingStep?.input,
    waitingStep?.state?.breakpointPaused,
    waitingStepExecutionId,
    waitingStepId,
    waitingStepStartedAt,
    waitingStepType,
    workflowSteps,
  ]);
}
