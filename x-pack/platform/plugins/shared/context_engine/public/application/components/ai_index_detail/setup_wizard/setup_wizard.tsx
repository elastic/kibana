/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer, EuiStepsHorizontal } from '@elastic/eui';
import type { EuiStepsHorizontalProps, UseEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import React, { useEffect, useRef, useState } from 'react';
import type { GetAiIndexResponse } from '../../../../../common/http_api/ai_indices';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../../common/telemetry';
import { useKibana } from '../../../hooks/use_kibana';
import type { SetupWizardStep } from './types';

const finishedToast = i18n.translate('xpack.contextEngine.setupWizard.finishedToast', {
  defaultMessage: 'Setup finished. You can change any of it in Settings.',
});

const closedToast = i18n.translate('xpack.contextEngine.setupWizard.closedToast', {
  defaultMessage: 'Setup closed. Everything is in Settings when you need it.',
});

const continueErrorTitle = i18n.translate('xpack.contextEngine.setupWizard.continueErrorTitle', {
  defaultMessage: 'Unable to save this step',
});

const wizardStyle = ({ euiTheme }: UseEuiTheme) =>
  css({ maxWidth: euiTheme.breakpoint.l, marginInline: 'auto', width: '100%' });

type StepStatus = EuiStepsHorizontalProps['steps'][number]['status'];

const getStepStatus = (stepIndex: number, currentIndex: number): StepStatus => {
  if (stepIndex === currentIndex) {
    return 'current';
  }
  return stepIndex < currentIndex ? 'complete' : 'incomplete';
};

interface SetupWizardProps {
  aiIndex: GetAiIndexResponse;
  steps: readonly SetupWizardStep[];
  /** The step to show. The wizard keeps no step of its own: it lives in local storage. */
  currentStepId: string;
  doneStepIds: ReadonlySet<string>;
  onStepChange: (stepId: string) => void;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}

/** First-run setup of an AI index, shown on its Overview tab until setup is done or closed. */
export const SetupWizard = ({
  aiIndex,
  steps,
  currentStepId,
  doneStepIds,
  onStepChange,
  onClose,
  onSaved,
}: SetupWizardProps) => {
  const {
    services: { notifications },
  } = useKibana();
  // Covers a step's save and the reload after it, so Continue can't be clicked twice.
  const [isContinuing, setIsContinuing] = useState(false);
  // A step that saves on its own (Sources) holds the wizard: navigating now would lose the save.
  const [isStepBusy, setIsStepBusy] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownStepId = useRef(currentStepId);

  // A step change moves focus to the new heading, so it doesn't stay on a button that is gone or
  // disabled. The first render keeps the page's focus.
  useEffect(() => {
    if (shownStepId.current === currentStepId) {
      return;
    }
    shownStepId.current = currentStepId;
    headingRef.current?.focus();
  }, [currentStepId]);

  const currentIndex = Math.max(
    0,
    steps.findIndex(({ id }) => id === currentStepId)
  );
  const currentStep = steps[currentIndex];
  const previousStep: SetupWizardStep | undefined = steps[currentIndex - 1];
  const nextStep: SetupWizardStep | undefined = steps[currentIndex + 1];
  const isBusy = isContinuing || isStepBusy;

  const finish = () => {
    onClose();
    notifications.toasts.addSuccess(finishedToast);
  };

  // Leaving setup early is not a success, so it only informs.
  const exit = () => {
    onClose();
    notifications.toasts.addInfo(closedToast);
  };

  const goToNextStep = () => {
    if (nextStep === undefined) {
      finish();
      return;
    }
    onStepChange(nextStep.id);
  };

  const goToStep = (stepId: string) => {
    if (isBusy) {
      return;
    }
    onStepChange(stepId);
  };

  /** Never rejects, so a failed save can't leave the wizard stuck in its busy state. */
  const saveAndReload = async (save: () => Promise<boolean>): Promise<boolean> => {
    try {
      if (!(await save())) {
        return false;
      }
      await onSaved();
      return true;
    } catch (error) {
      // A step's save shows its own errors, so this only catches what slipped past it.
      notifications.toasts.addError(error instanceof Error ? error : new Error(String(error)), {
        title: continueErrorTitle,
      });
      return false;
    }
  };

  const continueWith = async (save?: () => Promise<boolean>) => {
    if (save === undefined) {
      goToNextStep();
      return;
    }
    setIsContinuing(true);
    const isSaved = await saveAndReload(save);
    setIsContinuing(false);
    if (isSaved) {
      goToNextStep();
    }
  };

  /**
   * The steps before the current one are ticked, done or skipped: the ticks show how far the user
   * got, not what they set up.
   */
  const stepsBar: EuiStepsHorizontalProps['steps'] = steps.map(({ id, texts }, stepIndex) => ({
    title: texts.stepTitle,
    status: getStepStatus(stepIndex, currentIndex),
    onClick: () => goToStep(id),
    // Not `disabled`: that would hide the step status while a save runs.
    'aria-disabled': isBusy,
    'data-test-subj': `contextSetupWizardStep-${id}`,
    ...getEbtProps({
      element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageSetupWizard,
      action: CONTEXT_ENGINE_UI_EBT.action.setupWizard.GO_TO_STEP,
      detail: id,
    }),
  }));

  const { Content } = currentStep;

  return (
    <div css={wizardStyle} data-test-subj="contextSetupWizard">
      <EuiStepsHorizontal steps={stepsBar} size="s" />
      <EuiSpacer size="l" />
      <Content
        // A new step starts with its own fresh draft.
        key={currentStep.id}
        aiIndex={aiIndex}
        onSaved={onSaved}
        onBusyChange={setIsStepBusy}
        layout={{
          step: currentStep,
          headingRef,
          isDone: doneStepIds.has(currentStep.id),
          isFirstStep: previousStep === undefined,
          isLastStep: nextStep === undefined,
          isBusy,
          onBack: () => {
            if (previousStep !== undefined) {
              goToStep(previousStep.id);
            }
          },
          onExit: exit,
          onContinue: continueWith,
        }}
      />
    </div>
  );
};
