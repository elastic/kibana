/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiMarkdownFormat,
  EuiText,
} from '@elastic/eui';
import type { JSONSchema7 } from 'json-schema';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSelector } from 'react-redux-v7';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { useQueryClient } from '@kbn/react-query';
import type { StepContext } from '@kbn/workflows';
import { convertJsonSchemaToZod } from '@kbn/workflows/spec/lib/build_fields_zod_validator';
import type { JsonModelSchemaType } from '@kbn/workflows/spec/schema/common/json_model_schema';
import type { FormUi } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import {
  generateSampleFromJsonSchema,
  ResumeExecutionModal,
  useWorkflowsApi,
  useWorkflowsCapabilities,
} from '@kbn/workflows-ui';

import { z } from '@kbn/zod/v4';
import { selectWorkflow } from '../../../entities/workflows/store/workflow_detail/selectors';
import { useTelemetry } from '../../../hooks/use_telemetry';
import { useWorkflowUrlState } from '../../../hooks/use_workflow_url_state';
import type { ContextOverrideData } from '../../../shared/utils/build_step_context_override/build_step_context_override';

export interface ApprovalLabels {
  approveLabel: string;
  rejectLabel: string;
}

const editBreakpointInputTitle = i18n.translate(
  'workflows.executionDetail.editBreakpointInput.title',
  { defaultMessage: 'Edit step input' }
);

const editBreakpointInputSubmitLabel = i18n.translate(
  'workflows.executionDetail.editBreakpointInput.submitLabel',
  { defaultMessage: 'Continue' }
);

interface ResumeExecutionButtonProps {
  executionId: string;
  workflowId?: string;
  /** Step execution `startedAt` (ISO) for telemetry: approximate human-wait duration vs time in modal */
  stepStartedAt?: string;
  resumeMessage?: string;
  resumeSchema?: JsonModelSchemaType;
  /** Layout hints for the form drawn from `resumeSchema`. */
  resumeUi?: FormUi;
  approvalLabels?: ApprovalLabels;
  isBreakpointPause?: boolean;
  pausedStepInput?: Record<string, unknown>;
  /** When true, opens the input modal immediately on mount */
  autoOpen?: boolean;
  /** Step execution document id for the active waitForInput pause; when it changes, re-enable after a prior submit */
  waitingStepExecutionId?: string;
  /** Lifted by the flyout so the submit state resets when the run or its waiting step changes. */
  submitState?: {
    isSubmitting: boolean;
    isSubmitted: boolean;
    setSubmitting: (value: boolean) => void;
    setSubmitted: (value: boolean) => void;
  };
  /**
   * `callout` (default): warning banner used in step detail.
   * `button`: CTA only, for the inline tree-row panel.
   */
  appearance?: 'callout' | 'button';
}

export const ResumeExecutionButton: React.FC<ResumeExecutionButtonProps> = ({
  executionId,
  workflowId,
  stepStartedAt,
  resumeMessage,
  resumeSchema,
  resumeUi,
  approvalLabels,
  isBreakpointPause = false,
  pausedStepInput,
  autoOpen = false,
  waitingStepExecutionId,
  submitState,
  appearance = 'callout',
}) => {
  const { notifications } = useKibana().services;
  const queryClient = useQueryClient();
  const workflowsApi = useWorkflowsApi();
  const { canExecuteWorkflow } = useWorkflowsCapabilities();
  // Overriding a breakpoint's input needs edit access to the workflow; plain Continue does not.
  const canEditWorkflow = useSelector(selectWorkflow)?.permissions?.edit !== false;
  const { clearResumeParam } = useWorkflowUrlState();
  const telemetry = useTelemetry();
  const [isModalOpen, setIsModalOpen] = useState(autoOpen && !approvalLabels && !isBreakpointPause);
  const [localSubmitting, setLocalSubmitting] = useState(false);
  const [localSubmitted, setLocalSubmitted] = useState(false);
  const [pendingApproval, setPendingApproval] = useState<boolean | null>(null);
  const isSubmitting = submitState?.isSubmitting ?? localSubmitting;
  const isSubmitted = submitState?.isSubmitted ?? localSubmitted;
  const setIsSubmitting = submitState?.setSubmitting ?? setLocalSubmitting;
  const setIsSubmitted = submitState?.setSubmitted ?? setLocalSubmitted;
  const modalOpenedAtRef = useRef<number | null>(null);
  // Submit state can be shared across runs, so a late resume must not write back
  // into the run the user opened in the meantime.
  const executionIdRef = useRef(executionId);
  executionIdRef.current = executionId;
  const isApprovalMode = Boolean(approvalLabels);

  useEffect(() => {
    if (autoOpen && !approvalLabels && !isBreakpointPause) {
      modalOpenedAtRef.current = Date.now();
      setIsModalOpen(true);
    }
  }, [autoOpen, approvalLabels, isBreakpointPause]);

  useEffect(() => {
    if (submitState) {
      return;
    }
    setLocalSubmitted(false);
  }, [submitState, waitingStepExecutionId]);

  useEffect(() => {
    if (!isSubmitting) {
      setPendingApproval(null);
    }
  }, [isSubmitting]);

  const contextOverride = useMemo<ContextOverrideData | undefined>(() => {
    if (isBreakpointPause) {
      return {
        schema: z.record(z.string(), z.unknown()),
        stepContext: (pausedStepInput ?? {}) as Partial<StepContext>,
      };
    }
    if (!resumeSchema || isApprovalMode) return undefined;
    try {
      const jsonSchema = resumeSchema as JSONSchema7;
      const zodSchema = convertJsonSchemaToZod(jsonSchema, { unsupportedPattern: 'native' });
      const defaults = generateSampleFromJsonSchema(jsonSchema);
      return {
        schema: zodSchema,
        stepContext: defaults as Partial<StepContext>,
        rawJsonSchema: resumeSchema,
      };
    } catch {
      return undefined;
    }
  }, [isBreakpointPause, pausedStepInput, resumeSchema, isApprovalMode]);

  // A waiting step's questions are answered in a form; a paused breakpoint edits its input as JSON.
  // A schema that lists no `properties` (a map of free keys) has no field to draw, so it stays JSON.
  const form = useMemo(
    () =>
      resumeSchema?.properties && !isBreakpointPause && !isApprovalMode
        ? { ui: resumeUi }
        : undefined,
    [isApprovalMode, isBreakpointPause, resumeSchema, resumeUi]
  );

  const openModal = useCallback(() => {
    modalOpenedAtRef.current = Date.now();
    setIsModalOpen(true);
  }, []);

  const closeModal = useCallback(() => {
    clearResumeParam();
    setIsModalOpen(false);
  }, [clearResumeParam]);

  const handleSubmit = useCallback(
    async (stepInputs: Record<string, unknown>) => {
      setIsSubmitting(true);
      const isSameRun = () => executionIdRef.current === executionId;
      const submittedAt = Date.now();
      const timeInModalMs =
        modalOpenedAtRef.current != null ? submittedAt - modalOpenedAtRef.current : undefined;
      const stepStartMs = stepStartedAt != null ? Date.parse(stepStartedAt) : NaN;
      const timeSinceStepStartedMs = !Number.isNaN(stepStartMs)
        ? Math.max(0, submittedAt - stepStartMs)
        : undefined;
      try {
        await workflowsApi.resumeExecution(executionId, {
          input: stepInputs,
          stepExecutionId: waitingStepExecutionId,
        });
        await queryClient.invalidateQueries({ queryKey: ['stepExecution', executionId] });
        notifications?.toasts.addSuccess({
          title: isBreakpointPause
            ? i18n.translate(
                'workflows.executionDetail.continueBreakpoint.successNotificationTitle',
                {
                  defaultMessage: 'Continued from breakpoint',
                }
              )
            : i18n.translate('workflows.executionDetail.resumeButton.successNotificationTitle', {
                defaultMessage: 'Workflow resumed',
              }),
        });
        telemetry.reportWorkflowRunResumed({
          workflowExecutionId: executionId,
          workflowId,
          timeInModalMs,
          timeSinceStepStartedMs,
        });
        if (isSameRun()) {
          setIsSubmitted(true);
          closeModal();
        }
      } catch (error) {
        const errorObj = error instanceof Error ? error : new Error(String(error));
        notifications?.toasts.addError?.(errorObj, {
          title: i18n.translate('workflows.executionDetail.resumeButton.errorNotificationTitle', {
            defaultMessage: 'Error resuming workflow',
          }),
        });
        telemetry.reportWorkflowRunResumed({
          workflowExecutionId: executionId,
          workflowId,
          timeInModalMs,
          timeSinceStepStartedMs,
          error: errorObj,
        });
      } finally {
        if (isSameRun()) {
          setIsSubmitting(false);
        }
      }
    },
    [
      executionId,
      workflowId,
      stepStartedAt,
      workflowsApi,
      queryClient,
      notifications,
      telemetry,
      closeModal,
      waitingStepExecutionId,
      setIsSubmitted,
      setIsSubmitting,
      isBreakpointPause,
    ]
  );

  const handleModalSubmit = useCallback(
    async ({ stepInputs }: { stepInputs: Record<string, unknown> }) => {
      await handleSubmit(stepInputs);
    },
    [handleSubmit]
  );

  const handleApprovalChoice = useCallback(
    (approved: boolean) => {
      if (modalOpenedAtRef.current == null) {
        modalOpenedAtRef.current = Date.now();
      }
      setPendingApproval(approved);
      void handleSubmit({ approved });
    },
    [handleSubmit]
  );

  const handleContinueBreakpoint = useCallback(() => {
    if (modalOpenedAtRef.current == null) {
      modalOpenedAtRef.current = Date.now();
    }
    void handleSubmit({});
  }, [handleSubmit]);

  const provideActionButton = isBreakpointPause ? (
    <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center" wrap>
      <EuiFlexItem grow={false}>
        <EuiButton
          fill={appearance === 'callout'}
          color="primary"
          size="s"
          iconType="play"
          onClick={handleContinueBreakpoint}
          disabled={!canExecuteWorkflow || isSubmitting || isSubmitted}
          isLoading={isSubmitting}
          data-test-subj="continueBreakpointButton"
        >
          <FormattedMessage
            id="workflows.executionDetail.continueBreakpointButton.label"
            defaultMessage="Continue"
          />
        </EuiButton>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButton
          color="text"
          size="s"
          iconType="pencil"
          onClick={openModal}
          disabled={
            !canExecuteWorkflow ||
            !canEditWorkflow ||
            isSubmitting ||
            isSubmitted ||
            !pausedStepInput
          }
          data-test-subj="editBreakpointInputButton"
        >
          <FormattedMessage
            id="workflows.executionDetail.editBreakpointInputButton.label"
            defaultMessage="Edit input & continue"
          />
        </EuiButton>
      </EuiFlexItem>
    </EuiFlexGroup>
  ) : (
    <EuiButton
      fill={appearance === 'callout'}
      color="warning"
      size="s"
      onClick={openModal}
      disabled={!canExecuteWorkflow || isSubmitting || isSubmitted}
      isLoading={isSubmitting}
      data-test-subj="provideActionButton"
    >
      <FormattedMessage
        id="workflows.executionDetail.resumeButton.label"
        defaultMessage="Provide action"
      />
    </EuiButton>
  );

  const approvalButtons =
    isApprovalMode && approvalLabels ? (
      <EuiFlexGroup gutterSize="s" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiButton
            fill
            color="success"
            size="s"
            iconType="check"
            onClick={() => handleApprovalChoice(true)}
            disabled={!canExecuteWorkflow || isSubmitting || isSubmitted}
            isLoading={isSubmitting}
            data-test-subj="approveActionButton"
          >
            {approvalLabels.approveLabel}
          </EuiButton>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            color="danger"
            size="s"
            iconType="cross"
            onClick={() => handleApprovalChoice(false)}
            disabled={!canExecuteWorkflow || isSubmitting || isSubmitted}
            isLoading={isSubmitting}
            data-test-subj="rejectActionButton"
          >
            {approvalLabels.rejectLabel}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
    ) : null;

  if (isApprovalMode && approvalLabels) {
    if (appearance === 'button') {
      return approvalButtons;
    }
    return (
      <EuiCallOut color="warning" announceOnMount={false} data-test-subj="waitForApprovalCallout">
        <EuiFlexGroup direction="column" gutterSize="m">
          <EuiFlexItem
            grow={false}
            data-test-subj="waitForApprovalMessage"
            css={{
              maxHeight: 'min(12rem, 30vh)',
              overflowY: 'auto',
              overflowWrap: 'anywhere',
            }}
          >
            {resumeMessage ? (
              <EuiMarkdownFormat textSize="s">{resumeMessage}</EuiMarkdownFormat>
            ) : (
              <EuiText size="s">
                <FormattedMessage
                  id="workflows.executionDetail.approvalButton.defaultMessage"
                  defaultMessage="Your approval is required to continue this workflow."
                />
              </EuiText>
            )}
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiButton
                  fill
                  color="success"
                  size="s"
                  iconType="check"
                  onClick={() => handleApprovalChoice(true)}
                  disabled={!canExecuteWorkflow || isSubmitting || isSubmitted}
                  isLoading={isSubmitting && pendingApproval === true}
                  data-test-subj="approveActionButton"
                >
                  {approvalLabels.approveLabel}
                </EuiButton>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton
                  color="danger"
                  size="s"
                  iconType="cross"
                  onClick={() => handleApprovalChoice(false)}
                  disabled={!canExecuteWorkflow || isSubmitting || isSubmitted}
                  isLoading={isSubmitting && pendingApproval === false}
                  data-test-subj="rejectActionButton"
                >
                  {approvalLabels.rejectLabel}
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiCallOut>
    );
  }

  if (appearance === 'button') {
    return (
      <>
        {provideActionButton}
        {isModalOpen && (
          <ResumeExecutionModal
            initialcontextOverride={contextOverride}
            resumeMessage={
              isBreakpointPause
                ? i18n.translate('workflows.executionDetail.editBreakpointInput.description', {
                    defaultMessage:
                      'Modify the resolved step input JSON before continuing execution.',
                  })
                : resumeMessage
            }
            title={isBreakpointPause ? editBreakpointInputTitle : undefined}
            submitLabel={isBreakpointPause ? editBreakpointInputSubmitLabel : undefined}
            form={form}
            onClose={closeModal}
            onSubmit={handleModalSubmit}
          />
        )}
      </>
    );
  }

  return (
    <>
      <EuiCallOut color="warning" data-test-subj="waitForInputCallout">
        <EuiFlexGroup
          alignItems="center"
          justifyContent="spaceBetween"
          gutterSize="s"
          responsive={false}
          wrap
        >
          <EuiFlexItem>
            {isBreakpointPause ? (
              <FormattedMessage
                id="workflows.executionDetail.breakpointPause.calloutText"
                defaultMessage="Paused at breakpoint"
              />
            ) : (
              <FormattedMessage
                id="workflows.executionDetail.resumeButton.calloutText"
                defaultMessage="User action is required"
              />
            )}
          </EuiFlexItem>
          <EuiFlexItem grow={false}>{provideActionButton}</EuiFlexItem>
        </EuiFlexGroup>
      </EuiCallOut>

      {isModalOpen && (
        <ResumeExecutionModal
          initialcontextOverride={contextOverride}
          resumeMessage={
            isBreakpointPause
              ? i18n.translate('workflows.executionDetail.editBreakpointInput.description', {
                  defaultMessage:
                    'Modify the resolved step input JSON before continuing execution.',
                })
              : resumeMessage
          }
          title={isBreakpointPause ? editBreakpointInputTitle : undefined}
          submitLabel={isBreakpointPause ? editBreakpointInputSubmitLabel : undefined}
          form={form}
          onClose={closeModal}
          onSubmit={handleModalSubmit}
        />
      )}
    </>
  );
};
