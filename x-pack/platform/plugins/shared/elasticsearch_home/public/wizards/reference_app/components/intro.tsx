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
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useHomeServices, useTelemetryId } from '../../../context';
import { SAMPLE_APP_CLUSTER_DESCRIPTION, SAMPLE_APP_PROJECT_DESCRIPTION } from '../../translations';
import { ReferenceAppPromptModal } from './prompt_modal';
import { REFERENCE_APP_REPO_URL } from '../../constants';

const REPO_URL_ARIA_LABEL = i18n.translate(
  'xpack.elasticsearchHome.referenceAppWizard.repoUrlAriaLabel',
  { defaultMessage: 'Reference app repository URL' }
);
const COPY_REPO_ARIA_LABEL = i18n.translate(
  'xpack.elasticsearchHome.referenceAppWizard.copyRepoAriaLabel',
  { defaultMessage: 'Copy repository URL' }
);

const AGENT_PROMPT = i18n.translate('xpack.elasticsearchHome.referenceAppWizard.agentPrompt', {
  defaultMessage: `Checkout {repoUrl} repository. Install Elastic skills: \`npx skills add elastic/agent-skills\`. Identify my search app use case (or default to multimodal example) and help me through the repo's setup steps. Explore the demos and features in the search-reference repo that relate to my use case. The @elasticsearch-onboarding skill can then be used to continue building my own app.`,
  values: { repoUrl: REFERENCE_APP_REPO_URL },
});

const REFERENCE_APP_FEATURES = [
  i18n.translate('xpack.elasticsearchHome.referenceAppWizard.workingAppDescription', {
    defaultMessage: 'Working app running locally in minutes',
  }),
  i18n.translate('xpack.elasticsearchHome.referenceAppWizard.exampleQueriesDescription', {
    defaultMessage: 'Example queries for various search strategies and use cases',
  }),
  i18n.translate('xpack.elasticsearchHome.referenceAppWizard.swappableDataDescription', {
    defaultMessage: 'Swappable data to customize to your needs',
  }),
];

export const Intro = () => {
  const { cloud } = useHomeServices();
  const getTelemetryId = useTelemetryId();
  const [isPromptModalOpen, setIsPromptModalOpen] = useState(false);

  return (
    <>
      <EuiFlexGroup alignItems="stretch" gutterSize="xl">
        <EuiFlexItem>
          <EuiText color="subdued" grow={false}>
            <p>
              {cloud?.isServerlessEnabled
                ? SAMPLE_APP_PROJECT_DESCRIPTION
                : SAMPLE_APP_CLUSTER_DESCRIPTION}
            </p>
          </EuiText>
          <EuiSpacer size="m" />
          <EuiText size="s">
            <ul>
              {REFERENCE_APP_FEATURES.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
          </EuiText>
          <EuiSpacer size="m" />
          <EuiFlexGroup gutterSize="s">
            <EuiFlexItem>
              <EuiFieldText
                compressed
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
                size="s"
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
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiPanel
            color="subdued"
            hasShadow={false}
            paddingSize="m"
            data-test-subj="elasticsearchHomeReferenceAppScreenshot"
          >
            <EuiText size="s" color="subdued">
              <p>
                {i18n.translate(
                  'xpack.elasticsearchHome.referenceAppWizard.screenshotPlaceholder',
                  {
                    defaultMessage: 'Screenshot coming soon',
                  }
                )}
              </p>
            </EuiText>
          </EuiPanel>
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
