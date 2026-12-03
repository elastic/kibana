/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButtonIcon,
  EuiCard,
  EuiCodeBlock,
  EuiCopy,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiListGroup,
  EuiPanel,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { CreateApiKeyButton } from '../components/create_api_key_button';
import { useHomeServices, useTelemetryId } from '../context';
import { API_KEY_PLACEHOLDER } from './constants';
import {
  DEMO_ORDER,
  SAMPLE_APP_DOCUMENTATION,
  SAMPLE_APP_HOME_CARD,
  SAMPLE_DEMOS,
  buildAgentPrompt,
  buildEnvSnippet,
  buildSetupCommands,
  type DemoId,
} from './sample_app_content';
import type { WizardStep } from './types';
import { useSnippetElasticsearchUrl } from './use_snippet_elasticsearch_url';
import { WizardPage } from './wizard_page';

type InstructionTab = 'manual' | 'agent';

const SampleAppIntro = ({ repoUrl }: { repoUrl: string }) => {
  const getTelemetryId = useTelemetryId();
  const repoUrlAriaLabel = i18n.translate(
    'xpack.elasticsearchHome.sampleAppWizard.repoUrlAriaLabel',
    { defaultMessage: 'Sample app repository URL' }
  );
  const copyRepoAriaLabel = i18n.translate(
    'xpack.elasticsearchHome.sampleAppWizard.copyRepoUrlAriaLabel',
    { defaultMessage: 'Copy repository URL' }
  );
  const introBullets = [
    i18n.translate('xpack.elasticsearchHome.sampleAppWizard.workingAppDescription', {
      defaultMessage: 'Working app running locally in minutes',
    }),
    i18n.translate('xpack.elasticsearchHome.sampleAppWizard.exampleQueriesDescription', {
      defaultMessage: 'Example queries for various search strategies and use cases',
    }),
    i18n.translate('xpack.elasticsearchHome.sampleAppWizard.swappableDataDescription', {
      defaultMessage: 'Swappable data to customize to your needs',
    }),
  ];

  return (
    <>
      <EuiFieldText
        compressed
        fullWidth
        readOnly
        value={repoUrl}
        aria-label={repoUrlAriaLabel}
        data-test-subj="elasticsearchHomeSampleAppRepoUrl"
        append={
          <EuiCopy textToCopy={repoUrl}>
            {(copy) => (
              <EuiToolTip content={copyRepoAriaLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="copy"
                  color="text"
                  onClick={copy}
                  aria-label={copyRepoAriaLabel}
                  data-test-subj="elasticsearchHomeSampleAppRepoUrlCopy"
                  data-telemetry-id={getTelemetryId('sampleApp-copyRepoUrl')}
                />
              </EuiToolTip>
            )}
          </EuiCopy>
        }
      />
      <EuiSpacer size="m" />
      <EuiText size="s">
        <ul>
          {introBullets.map((bullet) => (
            <li key={bullet}>{bullet}</li>
          ))}
        </ul>
      </EuiText>
    </>
  );
};

const DemoCards = ({
  selectedId,
  onSelect,
}: {
  selectedId: DemoId;
  onSelect: (id: DemoId) => void;
}) => {
  const getTelemetryId = useTelemetryId();

  return (
    <EuiFlexGroup gutterSize="m" alignItems="stretch">
      {DEMO_ORDER.map((id) => {
        const demo = SAMPLE_DEMOS[id];
        return (
          <EuiFlexItem key={demo.id}>
            <EuiCard
              title={demo.title}
              titleElement="h3"
              titleSize="xs"
              description={demo.description}
              textAlign="left"
              display="subdued"
              data-telemetry-id={getTelemetryId(`sampleApp-demo-${demo.id}`)}
              selectable={{
                onClick: () => onSelect(demo.id),
                isSelected: demo.id === selectedId,
                'data-test-subj': `elasticsearchHomeSampleAppDemo-${demo.id}`,
              }}
            >
              <EuiListGroup
                maxWidth={false}
                wrapText
                color="text"
                listItems={demo.features.map((label) => ({ label, iconType: 'check' }))}
              />
            </EuiCard>
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  );
};

const EnvFilePanel = ({ envSnippet }: { envSnippet: string }) => {
  const getTelemetryId = useTelemetryId();

  return (
    <EuiPanel color="subdued" paddingSize="m" data-test-subj="elasticsearchHomeSampleAppEnv">
      <EuiText size="s">
        <p>
          {i18n.translate('xpack.elasticsearchHome.sampleAppWizard.addEnvLinesDescription', {
            defaultMessage: 'Add these two lines to your .env file',
          })}
        </p>
      </EuiText>
      <EuiSpacer size="s" />
      <EuiCodeBlock
        language="bash"
        isCopyable
        fontSize="s"
        paddingSize="m"
        copyAriaLabel={i18n.translate('xpack.elasticsearchHome.sampleAppWizard.copyEnvAriaLabel', {
          defaultMessage: 'Copy environment variables',
        })}
      >
        {envSnippet}
      </EuiCodeBlock>
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <CreateApiKeyButton
            size="s"
            data-test-subj="elasticsearchHomeSampleAppCreateApiKeyButton"
            telemetryId={getTelemetryId('sampleApp-createApiKey')}
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="s" color="subdued">
            <p>
              {i18n.translate('xpack.elasticsearchHome.sampleAppWizard.apiKeyNoteDescription', {
                defaultMessage:
                  'Replace {apiKey} with your own key. It is shown once, so copy it when you create it.',
                values: { apiKey: API_KEY_PLACEHOLDER },
              })}
            </p>
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};

const ThingsToTry = ({ items }: { items: readonly string[] }) => (
  <EuiPanel color="subdued" paddingSize="m">
    <EuiTitle size="xxs">
      <h3>
        {i18n.translate('xpack.elasticsearchHome.sampleAppWizard.thingsToTryTitle', {
          defaultMessage: 'Things to try',
        })}
      </h3>
    </EuiTitle>
    <EuiSpacer size="s" />
    <EuiText size="s">
      <p>
        {i18n.translate('xpack.elasticsearchHome.sampleAppWizard.thingsToTryDescription', {
          defaultMessage: 'Open your browser to the app and try the following:',
        })}
      </p>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </EuiText>
  </EuiPanel>
);

const SetupInstructions = ({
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

const MakeItYours = ({ directory }: { directory: string }) => {
  const bullets = [
    i18n.translate('xpack.elasticsearchHome.sampleAppWizard.swapIndexDescription', {
      defaultMessage: 'Open {directory} and swap in your own index name.',
      values: { directory },
    }),
    i18n.translate('xpack.elasticsearchHome.sampleAppWizard.specDescription', {
      defaultMessage: "Read the demo's SPEC.md for the reasoning behind its application decisions.",
    }),
    i18n.translate('xpack.elasticsearchHome.sampleAppWizard.checkDataDescription', {
      defaultMessage: 'Check the data the demo loaded in Index or Discover.',
    }),
    i18n.translate('xpack.elasticsearchHome.sampleAppWizard.onboardingSkillDescription', {
      defaultMessage: 'Continue building with the Elasticsearch onboarding skill.',
    }),
  ];

  return (
    <EuiText size="s">
      <p>
        {i18n.translate('xpack.elasticsearchHome.sampleAppWizard.makeItYoursDescription', {
          defaultMessage: 'Point the demo at your own data.',
        })}
      </p>
      <ul>
        {bullets.map((bullet) => (
          <li key={bullet}>{bullet}</li>
        ))}
      </ul>
    </EuiText>
  );
};

export const SampleAppWizard = () => {
  const { docLinks } = useHomeServices();
  const elasticsearchUrl = useSnippetElasticsearchUrl();
  const [selectedDemoId, setSelectedDemoId] = useState<DemoId>('multimodal');
  const { enterpriseSearch } = docLinks.links;
  const repoUrl = enterpriseSearch.searchLabsRepo.replace(/\/$/, '');
  const selectedDemo = SAMPLE_DEMOS[selectedDemoId];
  const envSnippet = buildEnvSnippet(elasticsearchUrl);

  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.pickDemoTitle', {
        defaultMessage: 'Pick a demo',
      }),
      children: (
        <>
          <EuiText size="s">
            <p>
              {i18n.translate('xpack.elasticsearchHome.sampleAppWizard.pickDemoDescription', {
                defaultMessage:
                  'Each has its own demo folder in elasticsearch-labs. The commands below follow your pick.',
              })}
            </p>
          </EuiText>
          <EuiSpacer size="m" />
          <DemoCards selectedId={selectedDemo.id} onSelect={setSelectedDemoId} />
        </>
      ),
    },
    {
      title: selectedDemo.runStepTitle,
      children: (
        <SetupInstructions
          directory={selectedDemo.directory}
          thingsToTry={selectedDemo.thingsToTry}
          repoUrl={repoUrl}
          elasticsearchUrl={elasticsearchUrl}
          envSnippet={envSnippet}
        />
      ),
    },
    {
      title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.makeItYoursTitle', {
        defaultMessage: 'Make it yours',
      }),
      children: <MakeItYours directory={selectedDemo.directory} />,
    },
  ];

  return (
    <WizardPage
      card={SAMPLE_APP_HOME_CARD}
      pageTitle={i18n.translate('xpack.elasticsearchHome.sampleAppWizard.pageTitle', {
        defaultMessage: 'The Met Collection + Elasticsearch',
      })}
      description={i18n.translate('xpack.elasticsearchHome.sampleAppWizard.pageDescription', {
        defaultMessage:
          'An example search application that uses the Met Museum Collection and Elasticsearch strategies for AI-powered search.',
      })}
      intro={<SampleAppIntro repoUrl={repoUrl} />}
      introAside={
        <EuiPanel color="subdued" paddingSize="m">
          <p>Image placeholder</p>
        </EuiPanel>
      }
      documentation={SAMPLE_APP_DOCUMENTATION}
      steps={steps}
    />
  );
};
