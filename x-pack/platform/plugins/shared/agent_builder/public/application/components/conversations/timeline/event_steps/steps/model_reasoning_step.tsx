/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText, type UseEuiTheme } from '@elastic/eui';
import { useBoolean } from '@kbn/react-hooks';
import { css } from '@emotion/react';
import { FormattedMessage } from '@kbn/i18n-react';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import type {
  ConversationRoundStep,
  ModelReasoningStep as ModelReasoningStepData,
} from '@kbn/agent-builder-common/chat/conversation';
import type {
  VersionedAttachment,
  AttachmentVersionRef,
} from '@kbn/agent-builder-common/attachments';
import { StepLayout } from '../step_layout';
import { ChatMessageText } from '../../response/chat_message_text';

interface ModelReasoningTextProps {
  reasoning: string;
  steps: ConversationRoundStep[];
  conversationAttachments?: VersionedAttachment[];
  attachmentRefs?: AttachmentVersionRef[];
  conversationId?: string;
  isStreaming?: boolean;
}

const reasoningTextStyles = ({ euiTheme }: UseEuiTheme) => css`
  border-inline-start: ${euiTheme.border.thin};
  padding-inline-start: ${euiTheme.size.m};
`;

/** The provider's reasoning text, rendered as markdown the same way as the answer. */
export const ModelReasoningText: React.FC<ModelReasoningTextProps> = ({
  reasoning,
  steps,
  conversationAttachments,
  attachmentRefs,
  conversationId,
  isStreaming = false,
}) => (
  <EuiText
    size="s"
    color="subdued"
    css={reasoningTextStyles}
    data-test-subj="agentBuilderModelReasoning"
  >
    <ChatMessageText
      content={reasoning.trim()}
      steps={steps}
      conversationAttachments={conversationAttachments}
      attachmentRefs={attachmentRefs}
      conversationId={conversationId}
      isStreaming={isStreaming}
    />
  </EuiText>
);

interface ModelReasoningStepProps {
  step: ModelReasoningStepData;
  steps: ConversationRoundStep[];
  conversationAttachments?: VersionedAttachment[];
  attachmentRefs?: AttachmentVersionRef[];
  conversationId?: string;
}

/** The model reasoning of one LLM response: a collapsed "Thought" row where the "Thinking…" row was. */
export const ModelReasoningStep: React.FC<ModelReasoningStepProps> = ({
  step,
  steps,
  conversationAttachments,
  attachmentRefs,
  conversationId,
}) => {
  const [isModelReasoningShown, { toggle: toggleModelReasoning }] = useBoolean(false);

  return (
    <div data-test-subj="agentBuilderModelReasoningStep">
      <StepLayout
        label={
          <EuiText size="s" color="inherit">
            <p>
              <FormattedMessage
                id="xpack.agentBuilder.eventSteps.steps.modelReasoning.label"
                defaultMessage="Thought"
              />
            </p>
          </EuiText>
        }
        onClick={toggleModelReasoning}
        isExpanded={isModelReasoningShown}
        expansion={
          <ModelReasoningText
            reasoning={step.reasoning}
            steps={steps}
            conversationAttachments={conversationAttachments}
            attachmentRefs={attachmentRefs}
            conversationId={conversationId}
          />
        }
        ebtAction={AGENT_BUILDER_UI_EBT.action.conversation.EXPAND_MODEL_REASONING}
      />
    </div>
  );
};
