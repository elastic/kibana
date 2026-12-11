/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText, euiFontSize, useEuiTheme } from '@elastic/eui';
import { useBoolean } from '@kbn/react-hooks';
import { css } from '@emotion/react';
import { FormattedMessage } from '@kbn/i18n-react';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import type { ConversationRoundStep } from '@kbn/agent-builder-common/chat/conversation';
import type {
  VersionedAttachment,
  AttachmentVersionRef,
} from '@kbn/agent-builder-common/attachments';
import { StepLayout } from '../step_layout';
import { ModelReasoningText } from './model_reasoning_step';

/** How many lines of the reasoning stay in view; the newest ones, as the text grows. */
const VISIBLE_LINES = 5;

interface StreamingModelReasoningProps {
  /** The model reasoning received so far for the LLM response in progress. */
  reasoning: string;
  steps: ConversationRoundStep[];
  conversationAttachments?: VersionedAttachment[];
  attachmentRefs?: AttachmentVersionRef[];
  conversationId?: string;
}

/**
 * The model reasoning as it streams, open by default so the activity is visible, in a box that
 * keeps its height and follows the newest text. Replaced by the "Thought" row once the whole
 * reasoning arrives as a step.
 */
export const StreamingModelReasoning: React.FC<StreamingModelReasoningProps> = ({
  reasoning,
  steps,
  conversationAttachments,
  attachmentRefs,
  conversationId,
}) => {
  const euiThemeContext = useEuiTheme();
  const [isShown, { toggle }] = useBoolean(true);
  const { lineHeight } = euiFontSize(euiThemeContext, 's');

  // Laid out bottom-up, so what overflows is clipped at the top and the end of the text stays in
  // view without any scroll handling.
  const clampStyles = css`
    display: flex;
    flex-direction: column-reverse;
    overflow: hidden;
    max-block-size: calc(${VISIBLE_LINES} * ${lineHeight});
  `;

  return (
    <StepLayout
      label={
        <EuiText size="s" color="inherit">
          <p>
            <FormattedMessage
              id="xpack.agentBuilder.eventSteps.steps.modelReasoning.thinking"
              defaultMessage="Thinking…"
            />
          </p>
        </EuiText>
      }
      onClick={toggle}
      isExpanded={isShown}
      expansion={
        <div css={clampStyles}>
          <ModelReasoningText
            reasoning={reasoning}
            steps={steps}
            conversationAttachments={conversationAttachments}
            attachmentRefs={attachmentRefs}
            conversationId={conversationId}
            isStreaming
          />
        </div>
      }
      ebtAction={AGENT_BUILDER_UI_EBT.action.conversation.EXPAND_MODEL_REASONING}
      data-test-subj="agentBuilderStreamingModelReasoningStep"
    />
  );
};
