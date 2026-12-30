/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { ConversationRoundStep } from '@kbn/agent-builder-common/chat/conversation';
import {
  isBackgroundAgentCompleteStep,
  isDeliveredMessageStep,
  isToolCallStep,
} from '@kbn/agent-builder-common/chat/conversation';
import type {
  VersionedAttachment,
  AttachmentVersionRef,
} from '@kbn/agent-builder-common/attachments';
import { StepItem } from './step_item';
import { ToolCallGroup } from './steps/tool_call_group';
import { ToolCallStep } from './steps/tool_call_step';
import { StreamingModelReasoning } from './steps/streaming_model_reasoning';
import { groupSteps } from './group_steps';

interface EventStepsProps {
  steps: ConversationRoundStep[];
  /** The model reasoning of the LLM response in progress; shown as a last row while it streams. */
  modelReasoning?: string;
  conversationAttachments?: VersionedAttachment[];
  attachmentRefs?: AttachmentVersionRef[];
  conversationId?: string;
  isAborted?: boolean;
}

export const EventSteps: React.FC<EventStepsProps> = ({
  steps,
  modelReasoning,
  conversationAttachments,
  attachmentRefs,
  conversationId,
  isAborted = false,
}) => {
  const displayItems = groupSteps(steps);
  if (displayItems.length === 0 && !modelReasoning) return null;

  return (
    <EuiFlexGroup direction="column" data-test-subj="agentBuilderThinkingPanel">
      <EuiFlexItem grow={false}>
        <EuiFlexGroup gutterSize="m" direction="column">
          {displayItems.map((item) => {
            if (item.kind === 'group') {
              return (
                <EuiFlexItem grow={false} key={`group-${item.steps[0].tool_call_id}`}>
                  {item.steps.length === 1 ? (
                    <ToolCallStep step={item.steps[0]} isAborted={isAborted} />
                  ) : (
                    <ToolCallGroup steps={item.steps} isAborted={isAborted} />
                  )}
                </EuiFlexItem>
              );
            }
            return (
              <EuiFlexItem grow={false} key={getStepKey(item.step, item.index)}>
                <StepItem
                  step={item.step}
                  steps={steps}
                  conversationAttachments={conversationAttachments}
                  attachmentRefs={attachmentRefs}
                  conversationId={conversationId}
                />
              </EuiFlexItem>
            );
          })}
          {modelReasoning && (
            <EuiFlexItem grow={false} key="model-reasoning-streaming">
              <StreamingModelReasoning
                reasoning={modelReasoning}
                steps={steps}
                conversationAttachments={conversationAttachments}
                attachmentRefs={attachmentRefs}
                conversationId={conversationId}
              />
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

const getStepKey = (step: ConversationRoundStep, index: number): string => {
  if (isToolCallStep(step)) return `tool-${step.tool_call_id}`;
  if (isBackgroundAgentCompleteStep(step)) return `bg-${step.execution_id}`;
  if (isDeliveredMessageStep(step)) return `steer-${step.event_id}`;
  return `step-${index}-${step.type}`;
};
