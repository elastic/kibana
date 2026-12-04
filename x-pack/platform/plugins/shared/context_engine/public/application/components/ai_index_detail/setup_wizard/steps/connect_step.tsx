/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../../../common/telemetry';
import { useKibanaUrl } from '../../../../hooks/use_kibana_url';
import { useMemoryEnabled } from '../../../../hooks/use_memory_enabled';
import { ConnectAgentPanel } from '../../connect_agent_panel';
import { buildAiIndexOnboardingPrompt } from '../../onboarding_prompt';
import { SetupWizardStepLayout } from '../setup_wizard_step_layout';
import type { SetupWizardStep, SetupWizardStepContentProps } from '../types';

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

  return (
    // Without memory no agent shows up here, so the step can't tell when it is done.
    <SetupWizardStepLayout {...layout} canBeDone={isMemoryEnabled}>
      <ConnectAgentPanel
        prompt={prompt}
        hasMemory={layout.isDone}
        variant="embedded"
        ebtElement={CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageSetupWizard}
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
    description: i18n.translate('xpack.contextEngine.setupWizard.connect.description', {
      defaultMessage:
        'Your agent saves what it learns to this index and looks up what the index knows. Connect the agent you build, or a coding agent.',
    }),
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
