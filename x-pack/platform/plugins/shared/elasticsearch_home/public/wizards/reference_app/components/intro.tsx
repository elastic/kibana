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
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { useHomeServices, useTelemetryId } from '../../../context';
import { SAMPLE_APP_CLUSTER_DESCRIPTION, SAMPLE_APP_PROJECT_DESCRIPTION } from '../../translations';
import { ReferenceAppPromptModal } from './prompt_modal';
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

const AGENT_PROMPT = i18n.translate('xpack.elasticsearchHome.referenceAppWizard.agentPrompt', {
  defaultMessage: `Checkout {repoUrl} repository. Install Elastic skills: \`npx skills add elastic/agent-skills\`. Identify my search app use case (or default to multimodal example) and help me through the repo's setup steps. Explore the demos and features in the search-reference repo that relate to my use case. The @elasticsearch-onboarding skill can then be used to continue building my own app.`,
  values: { repoUrl: REFERENCE_APP_REPO_URL },
});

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

export const Intro = () => {
  const { cloud } = useHomeServices();
  const getTelemetryId = useTelemetryId();
  const { colorMode } = useEuiTheme();
  const [isPromptModalOpen, setIsPromptModalOpen] = useState(false);

  return (
    <>
      <EuiFlexGroup alignItems="flexStart" gutterSize="xl">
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
            <EuiFlexItem>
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
                          // data-telemetry-id={getTelemetryId('referenceApp-copyRepoUrl')}
                        />
                      </EuiToolTip>
                    )}
                  </EuiCopy>
                }
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="m"
                fill
                iconType="sparkles"
                onClick={() => setIsPromptModalOpen(true)}
                data-test-subj="elasticsearchHomeReferenceAppPromptAgentButton"
                data-telemetry-id={getTelemetryId('referenceApp-promptAgent')}
              >
                {i18n.translate('xpack.elasticsearchHome.referenceAppWizard.promptAgent', {
                  defaultMessage: 'Prompt your agent',
                })}
              </EuiButton>
            </EuiFlexItem>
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
        <ReferenceAppPromptModal
          prompt={AGENT_PROMPT}
          onClose={() => setIsPromptModalOpen(false)}
        />
      )}
    </>
  );
};
