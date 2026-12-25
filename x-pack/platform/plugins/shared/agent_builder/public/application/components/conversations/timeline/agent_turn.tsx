/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiLoadingElastic, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { AgentDefinition } from '@kbn/agent-builder-common';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import { AgentAvatar } from '../../common/agent_avatar';
import { AuthorHeader } from './author_header';
import { useConversationId } from '../../../context/conversation/use_conversation_id';
import { EventSteps } from './event_steps/event_steps';
import { groupSteps } from './event_steps/group_steps';
import { AgentResponse } from './agent_response';
import { executionTerminatedToResponse } from './items/execution_terminated_event';
import { ExecutionFailedEvent } from './items/execution_failed_event';
import { ExecutionAbortedEvent } from './items/execution_aborted_event';
import { PendingPrompts } from './items/pending_prompts';
import type { AgentTurnItem } from './types';
import { useHoverOrFocus } from './use_hover_or_focus';
import { useHasOtherAuthors } from './use_has_other_authors';
import { turnAvatarColumnWidth, turnColumnGap } from './turn_content_inset';
import {
  isCompletedTurn,
  isFailedTurn,
  isAbortedTurn,
  isAwaitingPromptTurn,
} from './timeline_item_utils';

const loadingLabel = i18n.translate('xpack.agentBuilder.timeline.agentLoading', {
  defaultMessage: 'Agent is generating a response',
});

interface AgentTurnProps {
  item: AgentTurnItem;
  agent?: AgentDefinition | null;
  conversationAttachments?: VersionedAttachment[];
  /** True while an answered prompt's resume is in flight but its first event has not arrived yet. */
  isResuming?: boolean;
  /** The newest reply keeps its action icons visible; older ones show them on hover or focus. */
  isLatest?: boolean;
}

interface TurnInteractionState {
  isLatest: boolean;
  isActive: boolean;
  startedAt: string;
}

// One `AgentResponse` at the same position for running, awaiting-prompt and completed turns, so
// its subtree (expanded steps, streamed text) survives every state change and the swap to the
// saved item. An answered pause has no response of its own; its steps carry the question and
// answers.
const renderContent = (
  item: AgentTurnItem,
  conversationId: string | undefined,
  conversationAttachments: VersionedAttachment[] | undefined,
  { isLatest, isActive, startedAt }: TurnInteractionState
): React.ReactNode => {
  const { executionId } = item;
  if (isFailedTurn(item) || isAbortedTurn(item)) {
    return (
      <EuiFlexGroup direction="column" gutterSize="m">
        {groupSteps(item.steps).length > 0 && (
          <EuiFlexItem grow={false}>
            <EventSteps
              steps={item.steps}
              conversationAttachments={conversationAttachments}
              attachmentRefs={item.attachmentRefs}
              conversationId={conversationId}
              isAborted
            />
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          {isFailedTurn(item) ? (
            <ExecutionFailedEvent event={item.terminal} />
          ) : (
            <ExecutionAbortedEvent event={item.terminal} />
          )}
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }

  const completedTerminal = isCompletedTurn(item) ? item.terminal : undefined;
  const completed = completedTerminal
    ? executionTerminatedToResponse(completedTerminal, item.steps)
    : undefined;
  const steps = completed?.steps ?? item.steps;
  const response = completed?.response ?? { message: item.response?.message ?? '' };
  const isAwaiting = isAwaitingPromptTurn(item);
  const modelReasoning = item.status === 'running' ? item.modelReasoning : undefined;
  const hasContent =
    steps.length > 0 ||
    response.message !== '' ||
    modelReasoning !== undefined ||
    Boolean(completed?.response?.structured_output);

  if (!isAwaiting && !hasContent) {
    return null;
  }

  const promptRequestedEventId = item.terminal?.id;

  return (
    <>
      {hasContent && (
        <AgentResponse
          steps={steps}
          response={response}
          isLoading={item.status === 'running'}
          modelReasoning={modelReasoning}
          executionTerminatedEvent={completed ? completedTerminal : undefined}
          conversationAttachments={conversationAttachments}
          attachmentRefs={item.attachmentRefs}
          triggerAttachmentRefs={completed ? item.triggerAttachmentRefs : undefined}
          executionId={executionId}
          isLatest={isLatest}
          isActive={isActive}
          startedAt={startedAt}
        />
      )}
      {isAwaiting && promptRequestedEventId && (
        <PendingPrompts
          prompts={item.pendingPrompts}
          promptRequestedEventId={promptRequestedEventId}
        />
      )}
    </>
  );
};

const AgentTurnComponent: React.FC<AgentTurnProps> = ({
  item,
  agent,
  conversationAttachments,
  isResuming = false,
  isLatest = true,
}) => {
  const { euiTheme } = useEuiTheme();
  const { isActive, handlers } = useHoverOrFocus();
  const isMultiUser = useHasOtherAuthors();
  const conversationId = useConversationId();
  const { status, startedAt, origin } = item;
  const isLoading = status === 'running' || isResuming;
  const showAvatar = isMultiUser || isLatest;
  const avatar = isLoading ? (
    <EuiLoadingElastic size="l" aria-label={loadingLabel} />
  ) : (
    agent && <AgentAvatar agent={agent} size="s" iconSize="l" />
  );

  const rowStyles = css`
    column-gap: ${turnColumnGap(euiTheme)};
  `;

  const avatarColumnStyles = css`
    min-inline-size: ${turnAvatarColumnWidth(euiTheme)};
  `;

  const contentColumnStyles = css`
    min-inline-size: 0;
  `;

  const content = renderContent(item, conversationId, conversationAttachments, {
    isLatest,
    isActive,
    startedAt,
  });

  return (
    <EuiFlexGroup
      gutterSize="none"
      css={rowStyles}
      alignItems="flexStart"
      responsive={false}
      {...handlers}
    >
      {/* The column keeps its width while the agent definition is still loading. */}
      <EuiFlexItem
        grow={false}
        css={avatarColumnStyles}
        data-test-subj="agentBuilderTimelineAvatar"
      >
        {showAvatar && avatar}
      </EuiFlexItem>
      <EuiFlexItem grow={true} css={contentColumnStyles}>
        <EuiFlexGroup direction="column" gutterSize="xs">
          {isMultiUser && agent && (
            <EuiFlexItem grow={false}>
              <AuthorHeader name={agent.name} origin={origin} isActive={isActive} />
            </EuiFlexItem>
          )}
          {content && <EuiFlexItem grow={false}>{content}</EuiFlexItem>}
        </EuiFlexGroup>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

export const AgentTurn = React.memo(AgentTurnComponent);
AgentTurn.displayName = 'AgentTurn';
