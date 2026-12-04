/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiCodeBlock, EuiSpacer, EuiTab, EuiTabs, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { buildAgentPrompt, buildSetupCommands } from '../sample_app_content';
import { EnvFilePanel } from './env_file_panel';
import { ThingsToTry } from './things_to_try';

type InstructionTab = 'manual' | 'agent';

export const SetupInstructions = ({
  directory,
  thingsToTry,
  repoUrl,
  elasticsearchUrl,
  envSnippet,
}: {
  directory: string;
  thingsToTry: readonly string[];
  repoUrl: string;
  elasticsearchUrl: string;
  envSnippet: string;
}) => {
  const [tab, setTab] = useState<InstructionTab>('manual');
  const setupCommands = buildSetupCommands(repoUrl, directory);
  const agentPrompt = buildAgentPrompt(repoUrl, directory, elasticsearchUrl);
  const copySetupCommandsAriaLabel = i18n.translate(
    'xpack.elasticsearchHome.sampleAppWizard.copySetupCommandsAriaLabel',
    { defaultMessage: 'Copy setup commands' }
  );
  const copyAgentPromptAriaLabel = i18n.translate(
    'xpack.elasticsearchHome.sampleAppWizard.copyAgentPromptAriaLabel',
    { defaultMessage: 'Copy coding agent prompt' }
  );
  const codeBlock =
    tab === 'manual'
      ? {
          language: 'bash' as const,
          whiteSpace: undefined,
          content: setupCommands,
          copyAriaLabel: copySetupCommandsAriaLabel,
          testSubj: 'elasticsearchHomeSampleAppSetupCommands',
        }
      : {
          language: 'text' as const,
          whiteSpace: 'pre-wrap' as const,
          content: agentPrompt,
          copyAriaLabel: copyAgentPromptAriaLabel,
          testSubj: 'elasticsearchHomeSampleAppAgentPrompt',
        };

  return (
    <>
      <EuiText size="s">
        <p>
          {i18n.translate('xpack.elasticsearchHome.sampleAppWizard.setupDescription', {
            defaultMessage:
              'Needs Node 22 or later. Setup downloads a 74 MB sample of the Met collection and loads it into your project. This is a one-time setup.',
          })}
        </p>
      </EuiText>
      <EuiSpacer size="m" />
      <EuiTabs size="s">
        <EuiTab
          isSelected={tab === 'manual'}
          onClick={() => setTab('manual')}
          data-test-subj="elasticsearchHomeSampleAppManualTab"
        >
          {i18n.translate('xpack.elasticsearchHome.sampleAppWizard.manualTabLabel', {
            defaultMessage: 'Manual',
          })}
        </EuiTab>
        <EuiTab
          isSelected={tab === 'agent'}
          onClick={() => setTab('agent')}
          data-test-subj="elasticsearchHomeSampleAppAgentTab"
        >
          {i18n.translate('xpack.elasticsearchHome.sampleAppWizard.agentTabLabel', {
            defaultMessage: 'With a coding agent',
          })}
        </EuiTab>
      </EuiTabs>
      <EuiSpacer size="m" />
      <EuiCodeBlock
        language={codeBlock.language}
        isCopyable
        fontSize="s"
        paddingSize="m"
        whiteSpace={codeBlock.whiteSpace}
        copyAriaLabel={codeBlock.copyAriaLabel}
        data-test-subj={codeBlock.testSubj}
      >
        {codeBlock.content}
      </EuiCodeBlock>
      <EuiSpacer size="m" />
      <EnvFilePanel envSnippet={envSnippet} />
      <EuiSpacer size="m" />
      <ThingsToTry items={thingsToTry} />
    </>
  );
};
