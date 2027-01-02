/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ConversationRoundStep } from '@kbn/agent-builder-common/chat/conversation';
import {
  isReasoningStep,
  isToolCallStep,
  isCompactionStep,
  isBackgroundAgentCompleteStep,
  isAskUserQuestionStep,
  isDeliveredMessageStep,
  isInterimAnswerStep,
} from '@kbn/agent-builder-common/chat/conversation';
import type {
  VersionedAttachment,
  AttachmentVersionRef,
} from '@kbn/agent-builder-common/attachments';
import type { CodeBlockBackground } from '../response/markdown_plugins';
import { ReasoningStep } from './steps/reasoning_step';
import { ToolCallStep } from './steps/tool_call_step';
import { CompactionStep } from './steps/compaction_step';
import { BackgroundAgentStep } from './steps/background_agent_step';
import { AskUserQuestionStepEvent } from './steps/ask_user_question_step';
import { DeliveredMessageStep } from './steps/delivered_message_step';
import { InterimAnswerStep } from './steps/interim_answer_step';

interface StepItemProps {
  step: ConversationRoundStep;
  steps: ConversationRoundStep[];
  conversationAttachments?: VersionedAttachment[];
  attachmentRefs?: AttachmentVersionRef[];
  conversationId?: string;
  codeBlockBackground?: CodeBlockBackground;
}

export const StepItem: React.FC<StepItemProps> = ({
  step,
  steps,
  conversationAttachments,
  attachmentRefs,
  conversationId,
  codeBlockBackground,
}) => {
  if (isReasoningStep(step)) {
    if (step.transient) return null;
    return (
      <ReasoningStep
        step={step}
        steps={steps}
        conversationAttachments={conversationAttachments}
        attachmentRefs={attachmentRefs}
        conversationId={conversationId}
      />
    );
  }
  if (isToolCallStep(step)) {
    return <ToolCallStep step={step} />;
  }
  if (isCompactionStep(step)) {
    return <CompactionStep step={step} />;
  }
  if (isBackgroundAgentCompleteStep(step)) {
    return <BackgroundAgentStep step={step} />;
  }
  if (isAskUserQuestionStep(step)) {
    return <AskUserQuestionStepEvent step={step} />;
  }
  if (isDeliveredMessageStep(step)) {
    return <DeliveredMessageStep step={step} />;
  }
  if (isInterimAnswerStep(step)) {
    return (
      <InterimAnswerStep
        step={step}
        steps={steps}
        conversationAttachments={conversationAttachments}
        attachmentRefs={attachmentRefs}
        conversationId={conversationId}
        codeBlockBackground={codeBlockBackground}
      />
    );
  }
  return null;
};
