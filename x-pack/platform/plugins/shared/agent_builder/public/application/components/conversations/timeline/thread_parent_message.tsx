/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiSkeletonText, type UseEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import type { AgentDefinition } from '@kbn/agent-builder-common';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import { useThreadParentConversation } from '../../../hooks/threads/use_thread';
import { AgentAvatar } from '../../common/agent_avatar';
import { AuthorHeader } from './author_header';
import { JsonCodeBlock } from './event_steps/json_code_block';
import { ExecutionFailedEvent } from './items/execution_failed_event';
import { executionTerminatedToResponse } from './items/execution_terminated_event';
import { resolveParentReference } from './parent_reference';
import { ChatMessageText } from './response/chat_message_text';
import { isCompletedTurn, isFailedTurn } from './timeline_item_utils';
import { turnAvatarColumnWidth, turnColumnGap } from './turn_content_inset';
import type { AgentTurnItem } from './types';
import { useHoverOrFocus } from './use_hover_or_focus';

interface ThreadParentMessageProps {
  parentConversationId: string;
  cutEventId: string;
  agent?: AgentDefinition | null;
}

const rowStyles = ({ euiTheme }: UseEuiTheme) => css`
  column-gap: ${turnColumnGap(euiTheme)};
`;

const avatarColumnStyles = ({ euiTheme }: UseEuiTheme) => css`
  min-inline-size: ${turnAvatarColumnWidth(euiTheme)};
`;

const contentColumnStyles = css`
  min-inline-size: 0;
`;

const renderParentTurnBody = (
  parentTurn: AgentTurnItem,
  parentConversationId: string,
  conversationAttachments: VersionedAttachment[] | undefined
): React.ReactNode => {
  if (isFailedTurn(parentTurn)) {
    return <ExecutionFailedEvent event={parentTurn.terminal} />;
  }

  if (!isCompletedTurn(parentTurn)) {
    return null;
  }

  const completed = executionTerminatedToResponse(parentTurn.terminal, parentTurn.steps);
  if (!completed) {
    return null;
  }

  if (completed.response.structured_output) {
    return <JsonCodeBlock data={completed.response.structured_output} />;
  }

  if (!completed.response.message) {
    return null;
  }

  return (
    <ChatMessageText
      content={completed.response.message}
      steps={completed.steps}
      conversationAttachments={conversationAttachments}
      attachmentRefs={parentTurn.attachmentRefs}
      conversationId={parentConversationId}
      readOnly
      codeBlockBackground="plain"
    />
  );
};

const ThreadParentMessageComponent = ({
  parentConversationId,
  cutEventId,
  agent,
}: ThreadParentMessageProps) => {
  const { isActive, handlers } = useHoverOrFocus();
  const {
    data: parentConversation,
    isFetching,
    refetch,
  } = useThreadParentConversation(parentConversationId);

  const parentTurn = useMemo(
    () => resolveParentReference(parentConversation?.events, cutEventId),
    [parentConversation?.events, cutEventId]
  );

  const checkedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = `${parentConversationId}:${cutEventId}`;
    if (checkedKeyRef.current === key) {
      return;
    }
    checkedKeyRef.current = key;

    // Refresh once if the cached parent predates this cut turn.
    if (parentConversation && !parentTurn && !isFetching) {
      refetch();
    }
  }, [parentConversation, parentTurn, isFetching, parentConversationId, cutEventId, refetch]);

  if (!parentTurn && isFetching) {
    return (
      <div data-test-subj="agentBuilderThreadParentMessageLoading">
        <EuiSkeletonText lines={3} />
      </div>
    );
  }

  if (!parentTurn) {
    return null;
  }

  const body = renderParentTurnBody(
    parentTurn,
    parentConversationId,
    parentConversation?.attachments
  );
  if (!body) {
    return null;
  }

  return (
    <div data-test-subj="agentBuilderThreadParentMessage">
      <EuiFlexGroup
        gutterSize="none"
        css={rowStyles}
        alignItems="flexStart"
        responsive={false}
        {...handlers}
      >
        <EuiFlexItem
          grow={false}
          css={avatarColumnStyles}
          data-test-subj="agentBuilderTimelineAvatar"
        >
          {agent && <AgentAvatar agent={agent} size="s" iconSize="l" />}
        </EuiFlexItem>
        <EuiFlexItem grow={true} css={contentColumnStyles}>
          <EuiFlexGroup direction="column" gutterSize="xs">
            {agent && (
              <AuthorHeader name={agent.name} origin={parentTurn.origin} isActive={isActive} />
            )}
            {body}
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
    </div>
  );
};

export const ThreadParentMessage = React.memo(ThreadParentMessageComponent);
ThreadParentMessage.displayName = 'ThreadParentMessage';
