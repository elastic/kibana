/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiButtonIcon,
  EuiCopy,
  EuiDescriptionList,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  useIsWithinMaxBreakpoint,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { PromptModal } from '../../../components/prompt_modal';
import { useHomeServices } from '../../../context';
import { SAMPLE_APP_CLUSTER_DESCRIPTION, SAMPLE_APP_PROJECT_DESCRIPTION } from '../../translations';
import { REFERENCE_APP_REPO_URL } from '../../constants';
import referenceAppScreenshotDark from '../../../assets/reference_app_screenshot_dark.png';
import referenceAppScreenshotLight from '../../../assets/reference_app_screenshot_light.png';

const REPO_URL_ARIA_LABEL = i18n.translate(
  'xpack.elasticsearchHome.referenceAppWizard.repoUrlAriaLabel',
  { defaultMessage: 'Reference app repository URL' }
);
const COPY_REPO_ARIA_LABEL = i18n.translate(
  'xpack.elasticsearchHome.referenceAppWizard.copyRepoAriaLabel',
  { defaultMessage: 'Copy repository URL' }
);
const SCREENSHOT_ALT = i18n.translate('xpack.elasticsearchHome.referenceAppWizard.screenshotAlt', {
  defaultMessage:
    'The Met Collection sample app showing image similarity results, including Sunset at Sea',
});

const PROMPT_MODAL_DESCRIPTION = i18n.translate(
  'xpack.elasticsearchHome.referenceAppWizard.promptModalDescription',
  {
    defaultMessage:
      'Paste this prompt into any coding agent to clone the reference app and walk through setup.',
  }
);

const AGENT_PROMPT = [
  i18n.translate('xpack.elasticsearchHome.referenceAppWizard.agentPromptCheckoutDescription', {
    defaultMessage: 'Checkout {repoUrl} repository.',
    values: { repoUrl: REFERENCE_APP_REPO_URL },
  }),
  i18n.translate('xpack.elasticsearchHome.referenceAppWizard.agentPromptInstallSkillsDescription', {
    defaultMessage: 'Install Elastic skills: {installCommand}.',
    values: { installCommand: '`npx skills add elastic/agent-skills`' },
  }),
  i18n.translate('xpack.elasticsearchHome.referenceAppWizard.agentPromptUseCaseDescription', {
    defaultMessage:
      "Identify my search app use case (or default to multimodal example) and help me through the repo's setup steps.",
  }),
  i18n.translate('xpack.elasticsearchHome.referenceAppWizard.agentPromptExploreDescription', {
    defaultMessage:
      'Explore the demos and features in the {repoName} repo that relate to my use case.',
    values: { repoName: 'search-reference' },
  }),
  i18n.translate('xpack.elasticsearchHome.referenceAppWizard.agentPromptContinueDescription', {
    defaultMessage: 'The {skillName} skill can then be used to continue building my own app.',
    values: { skillName: '@elasticsearch-onboarding' },
  }),
].join('\n');

const REFERENCE_APP_FEATURES = [
  {
    title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.quickSetupTitle', {
      defaultMessage: 'Quick setup',
    }),
    description: i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.workingAppDescription',
      {
        defaultMessage: 'Clone the repository, add your credentials, and start a demo.',
      }
    ),
  },
  {
    title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.exampleQueriesTitle', {
      defaultMessage: 'Example queries',
    }),
    description: i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.exampleQueriesDescription',
      {
        defaultMessage: 'Try semantic, hybrid, multimodal, and retrieval-augmented queries.',
      }
    ),
  },
  {
    title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.customizableTitle', {
      defaultMessage: 'Customizable',
    }),
    description: i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.swappableDataDescription',
      {
        defaultMessage: 'Point the demos at your own data instead of the sample set.',
      }
    ),
  },
];

export const Intro = ({ telemetryPrefix }: { telemetryPrefix: string }) => {
  const { cloud } = useHomeServices();
  const { colorMode, euiTheme } = useEuiTheme();
  const [isPromptModalOpen, setIsPromptModalOpen] = useState(false);
  const isMobile = useIsWithinMaxBreakpoint('l');

  return (
    <>
      <EuiFlexGroup gutterSize="xl" direction={isMobile ? 'column' : 'row'}>
        <EuiFlexItem>
          <EuiText color="subdued" grow={false}>
            <p>
              {cloud?.isServerlessEnabled
                ? SAMPLE_APP_PROJECT_DESCRIPTION
                : SAMPLE_APP_CLUSTER_DESCRIPTION}
            </p>
          </EuiText>
          <EuiSpacer size="m" />
          <EuiFlexGroup gutterSize="s">
            <EuiFlexItem
              css={css`
                max-inline-size: ${euiTheme.components.forms.maxWidth};
              `}
            >
              <EuiFieldText
                readOnly
                value={REFERENCE_APP_REPO_URL}
                aria-label={REPO_URL_ARIA_LABEL}
                data-test-subj="elasticsearchHomeReferenceAppRepoUrl"
                append={
                  <EuiCopy textToCopy={REFERENCE_APP_REPO_URL}>
                    {(copy) => (
                      <EuiToolTip content={COPY_REPO_ARIA_LABEL} disableScreenReaderOutput>
                        <EuiButtonIcon
                          iconType="copy"
                          color="text"
                          onClick={copy}
                          aria-label={COPY_REPO_ARIA_LABEL}
                          data-test-subj="elasticsearchHomeReferenceAppRepoUrlCopy"
                          data-telemetry-id={`${telemetryPrefix}-copyRepoUrl`}
                        />
                      </EuiToolTip>
                    )}
                  </EuiCopy>
                }
              />
            </EuiFlexItem>
            <EuiButton
              size="m"
              fill
              iconType="sparkles"
              onClick={() => setIsPromptModalOpen(true)}
              data-test-subj="elasticsearchHomeReferenceAppPromptAgentButton"
              data-telemetry-id={`${telemetryPrefix}-promptAgent`}
            >
              {i18n.translate('xpack.elasticsearchHome.referenceAppWizard.promptAgent', {
                defaultMessage: 'Prompt your agent',
              })}
            </EuiButton>
          </EuiFlexGroup>
          <EuiSpacer size="m" />
          <EuiPanel color="transparent" paddingSize="m" hasBorder={false} hasShadow={false}>
            <EuiDescriptionList listItems={REFERENCE_APP_FEATURES} rowGutterSize="s" />
          </EuiPanel>
        </EuiFlexItem>
        <EuiFlexItem>
          <img
            src={colorMode === 'DARK' ? referenceAppScreenshotDark : referenceAppScreenshotLight}
            alt={SCREENSHOT_ALT}
            width={1024}
            height={colorMode === 'DARK' ? 583 : 534}
            data-test-subj="elasticsearchHomeReferenceAppScreenshot"
            css={css`
              display: block;
              inline-size: 100%;
              block-size: auto;
            `}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      {isPromptModalOpen && (
        <PromptModal
          prompt={AGENT_PROMPT}
          description={PROMPT_MODAL_DESCRIPTION}
          telemetryPrefix={telemetryPrefix}
          onClose={() => setIsPromptModalOpen(false)}
        />
      )}
    </>
  );
};
