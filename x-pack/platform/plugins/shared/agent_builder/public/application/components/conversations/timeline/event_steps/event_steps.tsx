/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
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
import { groupSteps } from './group_steps';

interface EventStepsProps {
  steps: ConversationRoundStep[];
  conversationAttachments?: VersionedAttachment[];
  attachmentRefs?: AttachmentVersionRef[];
  conversationId?: string;
  isAborted?: boolean;
}

export const EventSteps: React.FC<EventStepsProps> = ({
  steps,
  conversationAttachments,
  attachmentRefs,
  conversationId,
  isAborted = false,
}) => {
  const { euiTheme } = useEuiTheme();
  const displayItems = groupSteps(steps);
  if (displayItems.length === 0) return null;

  // The steps sit size.base apart. A steer gets size.xl above it and nothing below, where its own
  // footer row is the space, like a person's message before an agent reply.
  const steerItemStyles = css`
    margin-block-start: calc(${euiTheme.size.xl} - ${euiTheme.size.base});
    margin-block-end: calc(-1 * ${euiTheme.size.base});
  `;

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
              <EuiFlexItem
                grow={false}
                key={getStepKey(item.step, item.index)}
                css={isDeliveredMessageStep(item.step) ? steerItemStyles : undefined}
              >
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
