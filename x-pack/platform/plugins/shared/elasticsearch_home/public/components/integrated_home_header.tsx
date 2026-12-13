/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';

import { anthropicIcon, cursorIcon, openaiIcon } from '@kbn/custom-icons';
import { i18n } from '@kbn/i18n';
import { useHomeConfig, useHomeServices, useTelemetryId } from '../context';
import { AgentIllustration } from './agent_illustration';
import { brandIcon } from './chat_with_data_section_styles';
import { IntegratedConnectionDetails } from './integrated_connection_details';
import {
  headerCard,
  headerContainer,
  headerDotField,
  headerIllustration,
} from './integrated_home_header_styles';
import { PromptModal } from './prompt_modal';

const PROMPT_AGENT_ICONS = [
  {
    icon: anthropicIcon,
    testSubj: 'elasticsearchHomeHeaderAnthropicIcon',
    title: i18n.translate('xpack.elasticsearchHome.integratedHome.header.anthropicIconAriaLabel', {
      defaultMessage: 'Anthropic Claude logo',
    }),
  },
  {
    icon: cursorIcon,
    testSubj: 'elasticsearchHomeHeaderCursorIcon',
    title: i18n.translate('xpack.elasticsearchHome.integratedHome.header.cursorIconAriaLabel', {
      defaultMessage: 'Cursor logo',
    }),
  },
  {
    icon: openaiIcon,
    testSubj: 'elasticsearchHomeHeaderOpenAIIcon',
    title: i18n.translate('xpack.elasticsearchHome.integratedHome.header.openAIIconAriaLabel', {
      defaultMessage: 'OpenAI logo',
    }),
  },
];

export const IntegratedHomeHeader = () => {
  const { cloud, docLinks } = useHomeServices();
  const { ideSetup } = useHomeConfig();
  const getTelemetryId = useTelemetryId();
  const [isPromptModalOpen, setIsPromptModalOpen] = useState(false);
  const isServerless = cloud?.isServerlessEnabled === true;
  const theme = useEuiTheme();

  return (
    <div css={headerContainer}>
      <div
        aria-hidden
        css={headerDotField(theme)}
        data-test-subj="elasticsearchHomeHeaderBackground"
      />
      <EuiPanel
        css={headerCard}
        paddingSize="none"
        data-test-subj="elasticsearchHomeHeader"
        hasShadow={true}
        hasBorder={false}
      >
        <EuiFlexGroup alignItems="center" gutterSize="xl" responsive={false}>
          <EuiFlexItem grow={2}>
            <EuiPanel
              color="transparent"
              hasBorder={false}
              paddingSize="l"
              css={css`
                margin-inline-start: ${theme.euiTheme.size.l};
              `}
            >
              <EuiTitle size="m">
                <h1>
                  {isServerless
                    ? i18n.translate('xpack.elasticsearchHome.integratedHome.header.projectTitle', {
                        defaultMessage: 'Your project is ready for data.',
                      })
                    : i18n.translate('xpack.elasticsearchHome.integratedHome.header.clusterTitle', {
                        defaultMessage: 'Your cluster is ready for data.',
                      })}
                </h1>
              </EuiTitle>
              <EuiSpacer size="m" />
              <IntegratedConnectionDetails />
              <EuiSpacer size="m" />
              <EuiText size="m">
                <p>
                  {i18n.translate('xpack.elasticsearchHome.integratedHome.header.description', {
                    defaultMessage:
                      'Start by connecting your application to add data and build your search experience.',
                  })}
                </p>
              </EuiText>
              <EuiSpacer size="m" />
              <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
                <EuiFlexItem grow={false}>
                  <EuiButton
                    fill
                    iconType="sparkles"
                    onClick={() => setIsPromptModalOpen(true)}
                    data-test-subj="elasticsearchHomeHeaderPromptAgentButton"
                    data-telemetry-id={getTelemetryId('header-promptAgent')}
                  >
                    {i18n.translate('xpack.elasticsearchHome.integratedHome.header.promptAgent', {
                      defaultMessage: 'Prompt your agent',
                    })}
                  </EuiButton>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    color="primary"
                    href={docLinks.links.agentBuilder.mcpServer}
                    target="_blank"
                    data-test-subj="elasticsearchHomeHeaderInstallMcpButton"
                    data-telemetry-id={getTelemetryId('header-installMcp')}
                  >
                    {i18n.translate('xpack.elasticsearchHome.integratedHome.header.installMcp', {
                      defaultMessage: 'Install the MCP',
                    })}
                  </EuiButtonEmpty>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                    {PROMPT_AGENT_ICONS.map(({ icon, testSubj, title }) => (
                      <EuiFlexItem grow={false} key={testSubj}>
                        <span
                          role="img"
                          aria-label={title}
                          data-test-subj={testSubj}
                          css={brandIcon(icon, 'textSubdued')}
                        />
                      </EuiFlexItem>
                    ))}
                  </EuiFlexGroup>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiPanel>
          </EuiFlexItem>
          <EuiFlexItem grow={1} css={headerIllustration(theme)}>
            <AgentIllustration />
          </EuiFlexItem>
        </EuiFlexGroup>
        {isPromptModalOpen && (
          <PromptModal prompt={ideSetup.prompt} onClose={() => setIsPromptModalOpen(false)} />
        )}
      </EuiPanel>
    </div>
  );
};
