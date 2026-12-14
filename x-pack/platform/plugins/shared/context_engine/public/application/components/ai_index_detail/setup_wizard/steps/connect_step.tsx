/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../../../common/telemetry';
import { useChatAgents } from '../../../../hooks/use_chat_agents';
import { useKibanaUrl } from '../../../../hooks/use_kibana_url';
import { useMemoryEnabled } from '../../../../hooks/use_memory_enabled';
import { ConnectAgentPanel } from '../../connect_agent_panel';
import { buildAiIndexOnboardingPrompt } from '../../onboarding_prompt';
import { SetupWizardStepLayout } from '../setup_wizard_step_layout';
import type { SetupWizardStep, SetupWizardStepContentProps } from '../types';

const saveAndContinueLabel = i18n.translate(
  'xpack.contextEngine.setupWizard.connect.saveAndContinue',
  {
    defaultMessage: 'Save and continue',
  }
);

// Without Agent Builder there is no Chat tab, so the step doesn't offer agents to pick.
const descriptionWithoutChat = i18n.translate(
  'xpack.contextEngine.setupWizard.connect.description',
  {
    defaultMessage:
      'Your agent saves what it learns to this index and looks up what the index knows. Connect the agent you build, or a coding agent.',
  }
);

const saveAndFinishLabel = i18n.translate('xpack.contextEngine.setupWizard.connect.saveAndFinish', {
  defaultMessage: 'Save and finish setup',
});

const ConnectStepContent = ({ aiIndex, layout }: SetupWizardStepContentProps) => {
  const isMemoryEnabled = useMemoryEnabled();
  const { kibanaUrl } = useKibanaUrl();
  const prompt = useMemo(
    () =>
      buildAiIndexOnboardingPrompt({
        aiIndexId: aiIndex.id,
        aiIndexDest: aiIndex.dest.value,
        kibanaUrl,
        isMemoryEnabled,
      }),
    [aiIndex.id, aiIndex.dest.value, kibanaUrl, isMemoryEnabled]
  );
  const chatAgents = useChatAgents(aiIndex.id);
  const { isAvailable, hasChanges, hasConnectedAgent, save } = chatAgents;
  const [isSaveStarted, setIsSaveStarted] = useState(false);
  const saveLabel = layout.isLastStep ? saveAndFinishLabel : saveAndContinueLabel;

  const saveAgents = async (): Promise<boolean> => {
    setIsSaveStarted(true);
    const isSaved = await save();
    if (!isSaved) {
      setIsSaveStarted(false);
    }
    return isSaved;
  };

  return (
    <SetupWizardStepLayout
      {...layout}
      // A chat agent with this AI index is connected right away, before any memory.
      isDone={layout.isDone || hasConnectedAgent}
      // Without memory no agent shows up here, so the step can't tell when it is done.
      canBeDone={isMemoryEnabled}
      // Saving: stays a save, so the button doesn't flip to Skip while the AI index reloads.
      hasChanges={hasChanges || isSaveStarted}
      onSave={saveAgents}
      {...((hasChanges || isSaveStarted) && { continueLabel: saveLabel })}
      {...(!isAvailable && { description: descriptionWithoutChat })}
    >
      <ConnectAgentPanel
        prompt={prompt}
        hasMemory={layout.isDone}
        variant="embedded"
        ebtElement={CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageSetupWizard}
        chatAgents={chatAgents}
      />
    </SetupWizardStepLayout>
  );
};

export const connectStep: SetupWizardStep = {
  id: 'connect',
  texts: {
    stepTitle: i18n.translate('xpack.contextEngine.setupWizard.connect.stepTitle', {
      defaultMessage: 'Connect agent',
    }),
    title: i18n.translate('xpack.contextEngine.setupWizard.connect.title', {
      defaultMessage: 'Connect your agent',
    }),
    description: i18n.translate(
      'xpack.contextEngine.setupWizard.connect.descriptionWithChatAgents',
      {
        defaultMessage:
          'Your agent saves what it learns to this index and looks up what the index knows. Pick Chat agents, or connect the agent you build or a coding agent.',
      }
    ),
    docsLinkLabel: i18n.translate('xpack.contextEngine.setupWizard.connect.docsLink', {
      defaultMessage: 'Connect an agent',
    }),
  },
  getDocsLink: ({ overview }) => overview,
  // The first memory an agent saves shows it is connected. Without memory it can never be done.
  isDone: ({ hasSessionMemory }) => hasSessionMemory,
  isOptional: true,
  Content: ConnectStepContent,
};
