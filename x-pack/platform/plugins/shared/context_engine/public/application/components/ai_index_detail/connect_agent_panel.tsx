/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiCodeBlock,
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { KbnSuccessCallout } from '@kbn/ui-callout';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useEffect, useRef, useState } from 'react';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../common/telemetry';
import type { AgentConnectionStatus } from '../../hooks/use_agent_connection';
import { useCopiedPrompt } from '../../hooks/use_copied_prompt';

interface ConnectAgentPanelProps {
  /** The copy is remembered per AI index, so every panel of the index shows the wait. */
  aiIndexId: string;
  prompt: string;
  /** `off`: the panel can't tell when an agent connects, so it never waits for one. */
  connection: AgentConnectionStatus;
  /** `standalone`: own bordered panel with a title. `embedded`: body only, for the setup wizard. */
  variant?: 'standalone' | 'embedded';
  /** EBT element of the place that shows the panel. */
  ebtElement?: string;
}

const copyPromptCopiedMessage = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.copyPromptSuccessToast',
  { defaultMessage: 'Prompt copied to clipboard' }
);

const waitingText = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.waiting',
  { defaultMessage: 'Waiting for your agent to save its first memory' }
);

const connectedTitle = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.connectedTitle',
  { defaultMessage: 'Coding agent is connected' }
);

const connectedDescription = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.connectedDescription',
  { defaultMessage: 'First memory saved.' }
);

/** Paste-in prompt for a coding agent, and whether the agent has connected yet. */
export const ConnectAgentPanel = ({
  aiIndexId,
  prompt,
  connection,
  variant = 'standalone',
  ebtElement = CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageOnboardingPanel,
}: ConnectAgentPanelProps) => {
  const { hasCopied, markCopied } = useCopiedPrompt(aiIndexId);
  const isConnected = connection === 'connected';
  // After the copy the user has nothing more to do here, so the panel says what it waits for.
  const isWaiting = connection !== 'off' && !isConnected && hasCopied;
  const connectedRef = useRef<HTMLDivElement>(null);
  // Read out only when the agent connects while the panel is open, not on every visit.
  const [hasSeenNotConnected, setHasSeenNotConnected] = useState(false);
  if (!hasSeenNotConnected && (connection === 'not_connected' || connection === 'unknown')) {
    setHasSeenNotConnected(true);
  }

  // The copy button the keyboard user was on is gone now, so focus moves to the news.
  useEffect(() => {
    if (isConnected && hasCopied && document.activeElement === document.body) {
      // No scroll: a mouse user who scrolled away while waiting stays where they are.
      connectedRef.current?.focus({ preventScroll: true });
    }
  }, [isConnected, hasCopied]);

  const copyButton = (
    <EuiCopy textToCopy={prompt} afterMessage={copyPromptCopiedMessage}>
      {(copy) => (
        <EuiButton
          size="s"
          // In the wizard the footer button is the main action.
          fill={variant === 'standalone' && !isWaiting}
          color="primary"
          iconType="copy"
          onClick={() => {
            markCopied();
            copy();
          }}
          data-test-subj="contextOnboardingCopyPromptButton"
          {...getEbtProps({
            element: ebtElement,
            action: CONTEXT_ENGINE_UI_EBT.action.onboarding.COPY_PROMPT,
          })}
        >
          {isWaiting ? (
            <FormattedMessage
              id="xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.copyAgainButton"
              defaultMessage="Copy again"
            />
          ) : (
            <FormattedMessage
              id="xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.copyPromptButton"
              defaultMessage="Copy prompt"
            />
          )}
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

  // The live region is always rendered, so screen readers hear when the wait starts. The callout
  // announces itself.
  const connectionStatus = (
    <>
      <div aria-live="polite">
        {isWaiting && (
          <>
            <EuiSpacer size="m" />
            <EuiFlexGroup
              gutterSize="s"
              alignItems="center"
              responsive={false}
              data-test-subj="contextOnboardingWaitingForAgent"
            >
              <EuiFlexItem grow={false}>
                <EuiLoadingSpinner size="m" />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="s" color="subdued">
                  <p>{waitingText}</p>
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </>
        )}
      </div>
      {isConnected && (
        <div ref={connectedRef} tabIndex={-1}>
          <KbnSuccessCallout
            announceOnMount={hasSeenNotConnected}
            title={connectedTitle}
            text={<p>{connectedDescription}</p>}
            data-test-subj="contextOnboardingAgentConnected"
          />
        </div>
      )}
    </>
  );

  if (variant === 'embedded') {
    return (
      <div data-test-subj="contextOnboardingConnectAgentPanel">
        {!isConnected && (
          <>
            {promptBlock}
            <EuiSpacer size="m" />
            {copyButton}
          </>
        )}
        {connectionStatus}
      </div>
    );
  }

  return (
    <EuiPanel hasBorder paddingSize="l" data-test-subj="contextOnboardingConnectAgentPanel">
      <EuiFlexGroup gutterSize="xl" responsive wrap alignItems="center">
        <EuiFlexItem grow={3}>
          <EuiTitle size="xs">
            <h2>
              <FormattedMessage
                id="xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.title"
                defaultMessage="Connect your coding agent"
              />
            </h2>
          </EuiTitle>
          <EuiSpacer size="s" />
          {!isConnected && (
            <>
              <EuiText size="s" color="subdued">
                <p>
                  {connection === 'off' ? (
                    <FormattedMessage
                      id="xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.description"
                      defaultMessage="Paste this prompt into Claude Code, Cursor, Codex, or another coding agent. It explains this AI index, the APIs your agent can call, and how to start storing memories and knowledge documents."
                    />
                  ) : (
                    <FormattedMessage
                      id="xpack.contextEngine.aiIndexDetail.onboarding.connectAgent.descriptionWithFirstMemory"
                      defaultMessage="Paste this prompt into Claude Code, Cursor, Codex, or another coding agent. It explains this AI index and its APIs, and asks you one thing about this project to save as its first memory. The agent shows as connected when its first memory arrives."
                    />
                  )}
                </p>
              </EuiText>
              <EuiSpacer size="m" />
              {copyButton}
            </>
          )}
          {connectionStatus}
        </EuiFlexItem>
        {!isConnected && <EuiFlexItem grow={5}>{promptBlock}</EuiFlexItem>}
      </EuiFlexGroup>
    </EuiPanel>
  );
};
