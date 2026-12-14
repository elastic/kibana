/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonIcon, EuiFlexGroup, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { AttachButton } from './attach_button';
import { ConversationActionButton } from './conversation_action_button';
import { ConnectorSelector } from './connector_selector';
import { TriggerModeSelector } from './trigger_mode_selector';
import { ChatTriggerMode } from '../../../../../../common/http_api/chat';

const mentionButtonLabel = i18n.translate(
  'xpack.agentBuilder.conversationInput.inputActions.mentionButtonLabel',
  { defaultMessage: 'Mention a user or the agent' }
);

const connectorFlexItemStyles = css`
  flex-shrink: 1;
  min-width: 0;
  overflow: hidden;
`;

interface InputActionsProps {
  onSubmit: () => void;
  isSubmitDisabled: boolean;
  isSubmitting: boolean;
  showSubmitWhileRunning?: boolean;
  showTriggerModeSelector: boolean;
  triggerMode: ChatTriggerMode;
  onTriggerModeChange: (mode: ChatTriggerMode) => void;
  onMentionClick?: () => void;
  isMentionDisabled?: boolean;
  onAttachFiles?: (files: File[]) => void;
  attachAccept?: string;
  isAttachDisabled?: boolean;
}

export const InputActions: React.FC<InputActionsProps> = ({
  onSubmit,
  isSubmitDisabled,
  isSubmitting,
  showSubmitWhileRunning = false,
  showTriggerModeSelector,
  triggerMode,
  onTriggerModeChange,
  onMentionClick,
  isMentionDisabled = false,
  onAttachFiles,
  attachAccept = '',
  isAttachDisabled = false,
}) => {
  const showConnectorSelector = triggerMode !== ChatTriggerMode.Never;
  const showStartActions =
    showConnectorSelector || Boolean(onMentionClick) || Boolean(onAttachFiles);

  return (
    <EuiFlexItem grow={false}>
      <EuiFlexGroup
        gutterSize="s"
        responsive={false}
        alignItems="center"
        justifyContent={showStartActions ? 'spaceBetween' : 'flexEnd'}
      >
        {showStartActions && (
          <EuiFlexItem grow={false} css={connectorFlexItemStyles}>
            <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
              {onAttachFiles && (
                <EuiFlexItem grow={false}>
                  <AttachButton
                    accept={attachAccept}
                    isDisabled={isAttachDisabled}
                    onFilesSelected={onAttachFiles}
                  />
                </EuiFlexItem>
              )}
              {onMentionClick && (
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={mentionButtonLabel} disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType="at"
                      color="text"
                      size="s"
                      aria-label={mentionButtonLabel}
                      data-test-subj="agentBuilderConversationInputMentionButton"
                      // Keeps the focus in the editor, so the menu opens under the caret
                      onMouseDown={(event: React.MouseEvent) => event.preventDefault()}
                      isDisabled={isMentionDisabled}
                      onClick={onMentionClick}
                    />
                  </EuiToolTip>
                </EuiFlexItem>
              )}
              {showConnectorSelector && (
                <EuiFlexItem grow={false} css={connectorFlexItemStyles}>
                  <ConnectorSelector />
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
            {showTriggerModeSelector && (
              <EuiFlexItem grow={false}>
                <TriggerModeSelector
                  triggerMode={triggerMode}
                  onTriggerModeChange={onTriggerModeChange}
                />
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false}>
              <ConversationActionButton
                onSubmit={onSubmit}
                isSubmitDisabled={isSubmitDisabled}
                isSubmitting={isSubmitting}
                showSubmitWhileRunning={showSubmitWhileRunning}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiFlexItem>
  );
};
