/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiButton,
  EuiCodeBlock,
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLiveAnnouncer,
  EuiPanel,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnSuccessCallout } from '@kbn/ui-callout';
import React, { useState } from 'react';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../common/telemetry';

export type ConnectAgentTabId = 'ownAgent' | 'codingAgent';

export type ConnectAgentPrompts = Readonly<Record<ConnectAgentTabId, string>>;

interface ConnectAgentTab {
  id: ConnectAgentTabId;
  label: string;
  description: string;
}

const tabs: readonly ConnectAgentTab[] = [
  {
    id: 'ownAgent',
    label: i18n.translate('xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.ownAgentTab', {
      defaultMessage: 'Your own agent',
    }),
    description: i18n.translate(
      'xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.ownAgentDescription',
      {
        defaultMessage:
          'Paste this prompt into your coding agent. It connects the agent you are building to this AI index.',
      }
    ),
  },
  {
    id: 'codingAgent',
    label: i18n.translate(
      'xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.codingAgentTab',
      { defaultMessage: 'Coding agent' }
    ),
    description: i18n.translate(
      'xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.codingAgentDescription',
      {
        defaultMessage:
          'Paste this prompt into Claude Code, Cursor, Codex or another coding agent, so it uses this AI index while it works.',
      }
    ),
  },
];

const tabsLabel = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.tabsLabel',
  { defaultMessage: 'Kind of agent' }
);

const copyPromptCopiedMessage = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.copyPromptSuccessToast',
  { defaultMessage: 'Prompt copied to clipboard' }
);

const memoryReceivedTitle = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.memoryReceivedTitle',
  { defaultMessage: 'We received your first memory' }
);

const memoryReceivedText = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.memoryReceivedText',
  { defaultMessage: 'Memories become knowledge documents at the next dreaming run.' }
);

const connectedBadgeLabel = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.connectedBadge',
  { defaultMessage: 'Connected' }
);

const connectedAnnouncement = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.connectedAnnouncement',
  { defaultMessage: 'Your agent is connected' }
);

interface ConnectAgentPanelProps {
  prompts: ConnectAgentPrompts;
  /** Undefined while the memory check loads. */
  hasMemory: boolean | undefined;
  /** `standalone`: own bordered panel with a title. `embedded`: body only, for the setup wizard. */
  variant?: 'standalone' | 'embedded';
  /** EBT element of the place that shows the panel. */
  ebtElement?: string;
}

/** Ways to connect an agent to an AI index, one tab per kind of agent. */
export const ConnectAgentPanel = ({
  prompts,
  hasMemory,
  variant = 'standalone',
  ebtElement = CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageOnboardingPanel,
}: ConnectAgentPanelProps) => {
  const [selectedTabId, setSelectedTabId] = useState<ConnectAgentTabId>(tabs[0].id);
  const selectedTab = tabs.find(({ id }) => id === selectedTabId) ?? tabs[0];
  const prompt = prompts[selectedTab.id];
  const tabPanelId = useGeneratedHtmlId({ prefix: 'contextOnboardingAgentTabPanel' });
  // Announce only a memory that arrives while the panel is open.
  const [hasSeenNoMemory, setHasSeenNoMemory] = useState(hasMemory === false);
  if (!hasSeenNoMemory && hasMemory === false) {
    setHasSeenNoMemory(true);
  }

  const tabsBar = (
    <EuiTabs size="s" aria-label={tabsLabel} data-test-subj="contextOnboardingAgentTabs">
      {tabs.map(({ id, label }) => (
        <EuiTab
          key={id}
          id={`${tabPanelId}-${id}`}
          isSelected={id === selectedTabId}
          aria-controls={tabPanelId}
          onClick={() => setSelectedTabId(id)}
          data-test-subj={`contextOnboardingAgentTab-${id}`}
          {...getEbtProps({
            element: ebtElement,
            action: CONTEXT_ENGINE_UI_EBT.action.onboarding.SELECT_AGENT_TAB,
            detail: id,
          })}
        >
          {label}
        </EuiTab>
      ))}
    </EuiTabs>
  );

  const tabDescription = (
    <EuiText size="s" color="subdued">
      <p>{selectedTab.description}</p>
    </EuiText>
  );

  const copyButton = (
    <EuiCopy textToCopy={prompt} afterMessage={copyPromptCopiedMessage}>
      {(copy) => (
        <EuiButton
          size="s"
          // In the wizard the footer button is the main action.
          fill={variant === 'standalone'}
          color="primary"
          iconType="copy"
          onClick={copy}
          data-test-subj="contextOnboardingCopyPromptButton"
          {...getEbtProps({
            element: ebtElement,
            action: CONTEXT_ENGINE_UI_EBT.action.onboarding.COPY_PROMPT,
            detail: selectedTabId,
          })}
        >
          <FormattedMessage
            id="xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.copyPromptButton"
            defaultMessage="Copy prompt"
          />
        </EuiButton>
      )}
    </EuiCopy>
  );

  const promptBlock = (
    <EuiPanel color="subdued" paddingSize="none">
      <EuiCodeBlock
        language="markdown"
        overflowHeight={300}
        fontSize="s"
        paddingSize="m"
        lineNumbers
        data-test-subj="contextOnboardingPromptCodeBlock"
      >
        {prompt}
      </EuiCodeBlock>
    </EuiPanel>
  );

  // The setup wizard announces the first memory. Elsewhere a badge shows the agent is connected.
  const memoryReceived = hasMemory && (
    <>
      <EuiSpacer size="m" />
      <KbnSuccessCallout
        size="s"
        announceOnMount={hasSeenNoMemory}
        title={memoryReceivedTitle}
        text={<p>{memoryReceivedText}</p>}
        data-test-subj="contextOnboardingMemoryReceived"
      />
    </>
  );

  const tabPanelProps = {
    role: 'tabpanel',
    id: tabPanelId,
    'aria-labelledby': `${tabPanelId}-${selectedTabId}`,
  };

  if (variant === 'embedded') {
    return (
      <div data-test-subj="contextOnboardingConnectAgentPanel">
        {tabsBar}
        <EuiSpacer size="m" />
        <div {...tabPanelProps}>
          {tabDescription}
          <EuiSpacer size="s" />
          {promptBlock}
          <EuiSpacer size="m" />
          {copyButton}
        </div>
        {memoryReceived}
      </div>
    );
  }

  const isConnectedNow = hasSeenNoMemory && hasMemory === true;

  return (
    <EuiPanel hasBorder paddingSize="l" data-test-subj="contextOnboardingConnectAgentPanel">
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h2>
              <FormattedMessage
                id="xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.title"
                defaultMessage="Connect your agent"
              />
            </h2>
          </EuiTitle>
        </EuiFlexItem>
        {hasMemory && (
          <EuiFlexItem grow={false}>
            <EuiBadge
              color="success"
              iconType="check"
              data-test-subj="contextOnboardingAgentConnectedBadge"
            >
              {connectedBadgeLabel}
            </EuiBadge>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {isConnectedNow && <EuiLiveAnnouncer>{connectedAnnouncement}</EuiLiveAnnouncer>}
      <EuiSpacer size="s" />
      {tabsBar}
      <EuiSpacer size="m" />
      <EuiFlexGroup {...tabPanelProps} gutterSize="xl" responsive wrap alignItems="flexStart">
        <EuiFlexItem grow={3}>
          {tabDescription}
          <EuiSpacer size="m" />
          {copyButton}
        </EuiFlexItem>
        <EuiFlexItem grow={5}>{promptBlock}</EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
