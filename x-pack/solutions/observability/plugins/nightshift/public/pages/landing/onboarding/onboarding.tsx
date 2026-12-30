/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import {
  EuiButton,
  EuiFlexGroup,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { NightshiftHeader } from '../header';
import {
  NIGHTSHIFT_EBT_ACTIONS,
  NIGHTSHIFT_EBT_DETAILS,
  NIGHTSHIFT_EBT_ELEMENTS,
} from '../../../common/ebt_constants';
import { useFlyoutShareUrlCustomAction } from '../../../components/ui/flyout_share_url_button';
import {
  buildNightshiftInvestigationFlyoutShareUrl,
  clearNightshiftInvestigationIdParam,
  getNightshiftInvestigationIdFromSearch,
  setNightshiftInvestigationIdParam,
} from '../../../common/url_params';
import { useIsMobile } from '../../../hooks/use_is_mobile';
import { useKibana } from '../../../hooks/use_kibana';
import {
  ONBOARDING_STEP_IDS,
  OnboardingSteps,
  type OnboardingStepId,
  type OnboardingStepState,
  type OnboardingStepStatus,
} from './onboarding_steps';
import { NightshiftSetupPrompt } from './nightshift_setup_prompt';
import {
  isNightshiftSetUp,
  useInvestigatorServiceAccount,
} from '../../../data/service_accounts/use_investigator_service_account';
import { ADD_DATA_TITLE, OnboardingAddDataStep } from './add_data_step';
import { CONNECT_SOURCES_TITLE, OnboardingConnectSourcesStep } from './connect_sources_step';
import { OnboardingFirstInvestigationStep } from './first_investigation_step';
import { OnboardingAutomationStep } from './automation_step';
import { InvestigatingStatusDots } from '../../../components/entities/investigation/investigation_status_badge';
import { useOnboarding, useStartOnboardingSuggestions } from './use_onboarding';
import { useFetchAutomations } from '../../../data/automations/use_automations';
import { useIsAssigningAgentConnectors } from '../../../data/sandbox_connectors/use_agent_connectors';
import { useConnectorsByType } from '../../../data/sandbox_connectors/use_connectors_by_type';
import {
  isAdditionalType,
  isTelemetryType,
} from '../../../components/entities/sandbox_connector/connect_sources_grid';

/** A step the user went back to; otherwise the step follows from the onboarding state. */
type StepOverride = 'addData' | 'connectSources' | 'investigate' | undefined;

const HERO_TITLES: Record<OnboardingStepId, string> = {
  enable: i18n.translate('xpack.nightshift.onboarding.heroTitleEnable', {
    defaultMessage: 'Meet Elastic nightshift',
  }),
  addData: i18n.translate('xpack.nightshift.onboarding.heroTitleAddData', {
    defaultMessage: 'Meet Elastic nightshift',
  }),
  connectSources: i18n.translate('xpack.nightshift.onboarding.heroTitleConnectSources', {
    defaultMessage: 'Meet Elastic nightshift',
  }),
  investigate: i18n.translate('xpack.nightshift.onboarding.heroTitleInvestigate', {
    defaultMessage: 'Run your first investigation',
  }),
  automate: i18n.translate('xpack.nightshift.onboarding.heroTitleAutomate', {
    defaultMessage: 'Create first automation',
  }),
};

const PROCEED_LABEL = i18n.translate('xpack.nightshift.onboarding.proceedButton', {
  defaultMessage: 'Proceed',
});

const SKIP_LABEL = i18n.translate('xpack.nightshift.onboarding.skipStepButton', {
  defaultMessage: 'Skip this step',
});

const OPTIONAL_HINT = i18n.translate('xpack.nightshift.onboarding.steps.optionalHint', {
  defaultMessage: 'Optional',
});

const INVESTIGATE_SECTION_TITLE = i18n.translate(
  'xpack.nightshift.onboarding.investigate.sectionTitle',
  { defaultMessage: 'Run your first investigation' }
);
const FINDING_SIGNALS_SECTION_TITLE = i18n.translate(
  'xpack.nightshift.onboarding.investigate.findingSignalsSectionTitle',
  { defaultMessage: 'Looking for signals worth investigating' }
);

const AUTOMATE_SECTION_TITLE = i18n.translate(
  'xpack.nightshift.onboarding.automate.tryFirstInvestigationTitle',
  {
    defaultMessage: 'Run your first investigation',
  }
);

/**
 * First-run Nightshift: enable the space, add telemetry data, connect other sources, try a first
 * investigation, create a first automation. The steps follow from the latest onboarding workflow
 * execution, the space's latest investigation and (in the page) whether an automation exists.
 * The current step and the stepper share a card. Only the Enable step shows the intro video.
 * Completed steps other than Enable link back to themselves.
 */
export function NightshiftOnboarding({
  latestInvestigation,
  automationsHref,
  onFinish,
}: {
  latestInvestigation?: InvestigationSummary;
  automationsHref?: string;
  /** "Skip this step" / Done on the last step. */
  onFinish: () => void;
}): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const isMobile = useIsMobile();
  const { agentBuilder } = useKibana().services;
  const history = useHistory();
  const { search } = useLocation();
  const { data, isInitialLoading, refetch } = useOnboarding();
  // The enable step binds the space's service accounts and installs the agent in one click.
  const serviceAccount = useInvestigatorServiceAccount();
  const startSuggestions = useStartOnboardingSuggestions();
  const isAssigningConnectors = useIsAssigningAgentConnectors();
  const { groups: connectorGroups } = useConnectorsByType();
  const [stepOverride, setStepOverride] = useState<StepOverride>();
  const automations = useFetchAutomations({ enabled: automationsHref != null });
  const hasAutomation = (automations.data?.automations.length ?? 0) > 0;

  const execution = data?.execution;
  // Step 1 is done once the space is bound to its service accounts and the agent is installed:
  // one click does both, and removing the binding brings the step back.
  const isEnabled = data?.agent_installed === true && isNightshiftSetUp(serviceAccount.data);
  // Step 2 is done once an exploration run exists.
  const isConnected = execution != null;
  // A source is connected once a connector of a type offered on the step is assigned to the
  // agent: creating one from a card assigns it; a preconfigured one has to be assigned by hand.
  const hasSourceOf = (isOfType: (actionTypeId: string) => boolean) =>
    connectorGroups.some(
      ({ actionType, assignedCount }) => isOfType(actionType.id) && assignedCount > 0
    );
  // Proceed on Add data needs a telemetry source; Connect other sources can be skipped without one.
  const hasTelemetrySource = hasSourceOf(isTelemetryType);
  const hasAdditionalSource = hasSourceOf(isAdditionalType);

  // A new execution (setup changed, or a retry) ends any detour.
  const [lastExecutionId, setLastExecutionId] = useState(execution?.execution_id);
  if (execution?.execution_id !== lastExecutionId) {
    setLastExecutionId(execution?.execution_id);
    setStepOverride(undefined);
  }

  // A detour back to the suggestions hides the investigation card, so the user can start another.
  const investigation = stepOverride === 'investigate' ? undefined : latestInvestigation;
  // The investigation's goal is met once it has finished, not when it starts.
  const isInvestigationDone = investigation != null && !investigation.in_progress;
  const isInvestigationRunning = investigation != null && investigation.in_progress;

  // Before an exploration run exists, Proceed on Add data moves to Connect other sources locally.
  const step: OnboardingStepId = !isEnabled
    ? 'enable'
    : stepOverride === 'addData' || stepOverride === 'connectSources'
      ? stepOverride
      : !isConnected
        ? 'addData'
        : isInvestigationDone
          ? 'automate'
          : 'investigate';

  const stepActionRef = useRef<HTMLButtonElement | null>(null);
  const previousStep = useRef(step);
  useEffect(() => {
    if (previousStep.current === step) {
      return;
    }
    previousStep.current = step;
    if (document.activeElement && document.activeElement !== document.body) {
      return;
    }
    stepActionRef.current?.focus();
  }, [step]);

  const showSetupPrompt = step === 'enable' && !isInitialLoading;

  const selectedInvestigationId = useMemo(
    () => getNightshiftInvestigationIdFromSearch(search),
    [search]
  );
  const openInvestigation = useCallback(
    ({ id: investigationId }: Pick<InvestigationSummary, 'id'>) => {
      const params = new URLSearchParams(history.location.search);
      setNightshiftInvestigationIdParam(params, investigationId);
      history.replace({ search: params.toString() });
    },
    [history]
  );
  const closeInvestigation = useCallback(() => {
    const params = new URLSearchParams(history.location.search);
    clearNightshiftInvestigationIdParam(params);
    history.replace({ search: params.toString() });
  }, [history]);

  const getInvestigationShareUrl = useCallback(
    () =>
      selectedInvestigationId
        ? buildNightshiftInvestigationFlyoutShareUrl(selectedInvestigationId)
        : window.location.href,
    [selectedInvestigationId]
  );
  const shareInvestigationAction = useFlyoutShareUrlCustomAction(getInvestigationShareUrl);

  // `?investigationId=` opens the investigation's Agent Builder conversation details flyout.
  useEffect(() => {
    if (!selectedInvestigationId || !agentBuilder) {
      return;
    }
    let closeFlyout: (() => void) | undefined;
    let isCancelled = false;
    void agentBuilder
      .openConversationDetails({
        conversationId: selectedInvestigationId,
        trailingActions: [shareInvestigationAction],
        // Closed by the user, not replaced by another selection or unmounted.
        onClose: () => {
          if (!isCancelled) {
            closeInvestigation();
          }
        },
      })
      .then((close) => {
        if (isCancelled) {
          close();
        } else {
          closeFlyout = close;
        }
      });
    return () => {
      isCancelled = true;
      closeFlyout?.();
    };
  }, [agentBuilder, closeInvestigation, selectedInvestigationId, shareInvestigationAction]);

  // Status is positional: earlier steps are complete, later ones disabled.
  const currentIndex = ONBOARDING_STEP_IDS.indexOf(step);
  const statusOf = (id: OnboardingStepId): OnboardingStepStatus => {
    const index = ONBOARDING_STEP_IDS.indexOf(id);
    return index < currentIndex ? 'complete' : index > currentIndex ? 'disabled' : 'current';
  };
  // Links follow reachability, not position: a step links whenever its Proceed path is open, so
  // a step stays reachable from a detour to an earlier one, and a step not reachable yet cannot
  // be jumped to. Enable and Automate never link.
  const isReachable: Record<'addData' | 'connectSources' | 'investigate', boolean> = {
    addData: isEnabled,
    // Same gate as Proceed on Add data.
    connectSources: isEnabled && (isConnected || hasTelemetrySource),
    investigate: isConnected,
  };
  const linkTo = (id: 'addData' | 'connectSources' | 'investigate') =>
    isReachable[id] && step !== id ? () => setStepOverride(id) : undefined;

  const returnToSuggestions = () => {
    if (isAssigningConnectors) return;
    startSuggestions.start(isConnected ? refetch : undefined, () => setStepOverride(undefined));
  };
  const canReturnToSuggestions =
    isConnected && !latestInvestigation && (step === 'addData' || step === 'connectSources');

  const steps: Record<OnboardingStepId, OnboardingStepState> = {
    enable: { status: statusOf('enable') },
    addData: {
      status: statusOf('addData'),
      onClick: linkTo('addData'),
      // The goal is met once a telemetry source is connected, before Proceed moves on.
      isComplete: step !== 'enable' && hasTelemetrySource,
    },
    connectSources: {
      status: statusOf('connectSources'),
      onClick: linkTo('connectSources'),
      // Like Add data: the goal is met once another source is connected, before Proceed.
      isComplete: step !== 'enable' && hasAdditionalSource,
      hint: step === 'connectSources' ? OPTIONAL_HINT : undefined,
    },
    investigate: {
      status: statusOf('investigate'),
      onClick: canReturnToSuggestions ? returnToSuggestions : linkTo('investigate'),
      isDisabled: canReturnToSuggestions && (isAssigningConnectors || startSuggestions.isLoading),
      hint: isInvestigationRunning
        ? i18n.translate('xpack.nightshift.onboarding.steps.investigatingHint', {
            defaultMessage: 'Agent is investigating…',
          })
        : step === 'investigate' && execution?.status === 'running'
          ? i18n.translate('xpack.nightshift.onboarding.steps.analyzingHint', {
              defaultMessage: 'Analyzing your data…',
            })
          : undefined,
    },
    automate: {
      status: hasAutomation ? 'complete' : step === 'automate' ? 'current' : 'disabled',
      // Only a completed automate step links back, and only from a detour (clearing it is the way
      // back); while the trial runs without a detour, clicking would not change the view.
      onClick:
        hasAutomation && step !== 'automate' && stepOverride != null
          ? () => setStepOverride(undefined)
          : undefined,
    },
  };

  const stepAction =
    step === 'addData' ? (
      hasTelemetrySource && (
        <EuiButton
          key={step}
          buttonRef={stepActionRef}
          fill
          fullWidth
          size="s"
          iconType="sortRight"
          iconSide="right"
          onClick={() => setStepOverride('connectSources')}
          data-test-subj="nightshiftOnboardingAddDataProceedButton"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.PROCEED_ONBOARDING,
            element: NIGHTSHIFT_EBT_ELEMENTS.ONBOARDING_STEPS,
            detail: step,
          })}
        >
          {PROCEED_LABEL}
        </EuiButton>
      )
    ) : step === 'connectSources' ? (
      <EuiButton
        key={step}
        buttonRef={stepActionRef}
        color={hasAdditionalSource ? 'primary' : 'text'}
        fill={hasAdditionalSource}
        fullWidth
        size="s"
        iconType="sortRight"
        iconSide="right"
        isLoading={startSuggestions.isLoading}
        isDisabled={isAssigningConnectors}
        onClick={
          isConnected && latestInvestigation
            ? () => setStepOverride(undefined)
            : returnToSuggestions
        }
        data-test-subj="nightshiftOnboardingConnectSourcesProceedButton"
        {...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.PROCEED_ONBOARDING,
          element: NIGHTSHIFT_EBT_ELEMENTS.ONBOARDING_STEPS,
          detail: step,
        })}
      >
        {hasAdditionalSource ? PROCEED_LABEL : SKIP_LABEL}
      </EuiButton>
    ) : step === 'investigate' ? (
      // A finished investigation can be skipped past; a running one is waited for, but a detour to
      // the suggestions can return to its card.
      latestInvestigation == null ? null : latestInvestigation.in_progress ? (
        stepOverride === 'investigate' && (
          <EuiButton
            fullWidth
            size="s"
            iconType="sortLeft"
            onClick={() => setStepOverride(undefined)}
            data-test-subj="nightshiftOnboardingBackToInvestigationButton"
          >
            {i18n.translate('xpack.nightshift.onboarding.backToInvestigation', {
              defaultMessage: 'Back to investigation',
            })}
          </EuiButton>
        )
      ) : (
        <EuiButton
          key={step}
          buttonRef={stepActionRef}
          color="text"
          fullWidth
          size="s"
          iconType="sortRight"
          iconSide="right"
          onClick={() => setStepOverride(undefined)}
          data-test-subj="nightshiftOnboardingProceedToAutomationButton"
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.PROCEED_ONBOARDING,
            element: NIGHTSHIFT_EBT_ELEMENTS.ONBOARDING_STEPS,
            detail: step,
          })}
        >
          {SKIP_LABEL}
        </EuiButton>
      )
    ) : step === 'automate' ? (
      <EuiButton
        key={step}
        buttonRef={stepActionRef}
        color={hasAutomation ? 'primary' : 'text'}
        fullWidth
        size="s"
        fill={hasAutomation}
        iconType={hasAutomation ? 'check' : 'sortRight'}
        iconSide={hasAutomation ? 'left' : 'right'}
        onClick={onFinish}
        {...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.FINISH_ONBOARDING,
          element: NIGHTSHIFT_EBT_ELEMENTS.ONBOARDING_STEPS,
          detail: hasAutomation ? NIGHTSHIFT_EBT_DETAILS.DONE : NIGHTSHIFT_EBT_DETAILS.SKIPPED,
        })}
        data-test-subj={
          hasAutomation ? 'nightshiftOnboardingDoneButton' : 'nightshiftOnboardingFinishButton'
        }
      >
        {hasAutomation
          ? i18n.translate('xpack.nightshift.onboarding.doneButton', {
              defaultMessage: 'Done',
            })
          : SKIP_LABEL}
      </EuiButton>
    ) : undefined;

  // While the first investigations are looked for, the section says so (the list shows a skeleton).
  // The setup prompt provides its own title for the Enable step.
  const isFindingSignals = step === 'investigate' && execution?.status === 'running';
  const sectionTitle =
    step === 'addData'
      ? ADD_DATA_TITLE
      : step === 'connectSources'
        ? CONNECT_SOURCES_TITLE
        : step === 'investigate'
          ? isFindingSignals
            ? FINDING_SIGNALS_SECTION_TITLE
            : INVESTIGATE_SECTION_TITLE
          : step === 'automate'
            ? AUTOMATE_SECTION_TITLE
            : undefined;

  const stepsColumns = isMobile ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) 280px';
  const panelPadding = isMobile ? 'l' : 'xl';
  const showSuggestions = step === 'investigate' && !investigation && !isInitialLoading;
  const sectionHeading = sectionTitle && (
    <>
      <EuiTitle size="xs">
        <h2 data-test-subj="nightshiftOnboardingStepTitle">
          {sectionTitle}
          {isFindingSignals && (
            <span
              css={css`
                margin-inline-start: ${euiTheme.size.xs};
              `}
            >
              <InvestigatingStatusDots testSubj="nightshiftOnboardingFindingSignalsDots" />
            </span>
          )}
        </h2>
      </EuiTitle>
      {/* Suggestion rows add their own top padding. */}
      <EuiSpacer size={showSuggestions ? 's' : 'm'} />
    </>
  );

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="none"
      responsive={false}
      data-test-subj="nightshiftOnboarding"
      css={css`
        margin-top: ${euiTheme.size.l};
        padding-bottom: calc(${euiTheme.size.xxl} * 1.5);
      `}
    >
      <NightshiftHeader title={HERO_TITLES[step]} />
      <EuiSpacer size="l" />
      <EuiPanel
        hasBorder
        borderRadius="none"
        paddingSize="none"
        data-test-subj="nightshiftOnboardingCard"
        css={css`
          display: grid;
          grid-template-columns: ${stepsColumns};
          border-radius: ${euiTheme.border.radius.frame};
          overflow: ${showSetupPrompt ? 'hidden' : 'visible'};
        `}
      >
        <EuiPanel
          color="transparent"
          hasBorder={false}
          paddingSize={showSetupPrompt || showSuggestions ? 'none' : panelPadding}
          css={css`
            min-inline-size: 0;
          `}
        >
          {!showSuggestions && sectionHeading}
          {showSetupPrompt ? (
            <NightshiftSetupPrompt status={serviceAccount.data} />
          ) : isInitialLoading ? (
            <EuiLoadingSpinner size="l" />
          ) : step === 'connectSources' ? (
            <OnboardingConnectSourcesStep />
          ) : step === 'addData' || !execution ? (
            <OnboardingAddDataStep />
          ) : !investigation ? (
            <OnboardingFirstInvestigationStep
              execution={execution}
              heading={sectionHeading}
              paddingSize={panelPadding}
              onInvestigationStarted={() => setStepOverride(undefined)}
            />
          ) : (
            <OnboardingAutomationStep
              investigation={investigation}
              isInvestigationSelected={selectedInvestigationId === investigation.id}
              automations={automations.data?.automations ?? []}
              automationsAvailable={automationsHref != null}
              onInvestigationClick={openInvestigation}
            />
          )}
        </EuiPanel>
        <EuiPanel
          color="transparent"
          hasBorder={false}
          borderRadius="none"
          paddingSize={panelPadding}
          css={css`
            border-${isMobile ? 'block-start' : 'inline-start'}: ${euiTheme.border.thin};
          `}
        >
          <OnboardingSteps steps={steps} action={stepAction} />
        </EuiPanel>
      </EuiPanel>
    </EuiFlexGroup>
  );
}
