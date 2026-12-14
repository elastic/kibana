/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';

import { EuiDraggable, type UseEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';

import type { ListConversationsResponseItem } from '../../../../../../../common/http_api/conversations';
import { useStreamingContext } from '../../../../../context/streaming/streaming_context';
import { useIsThreadsEnabled } from '../../../../../hooks/threads/use_is_threads_enabled';
import { ConversationListItemRow } from './conversation_list_item_row';
import { deriveDisplayStatus, deriveRolledUpDisplayStatus } from './derive_display_status';
import { ThreadListItemRow } from './thread_list_item_row';

const getActiveTargetId = ({
  hasThreads,
  hasActiveThread,
  isActive,
  routeConversationId,
  conversationId,
}: {
  hasThreads: boolean;
  hasActiveThread: boolean;
  isActive: boolean;
  routeConversationId: string | undefined;
  conversationId: string;
}): string | undefined => {
  if (!hasThreads) {
    return undefined;
  }
  if (hasActiveThread) {
    return routeConversationId;
  }
  if (isActive) {
    return conversationId;
  }
  return undefined;
};

const conversationGroupStyles = ({ euiTheme }: UseEuiTheme) => css`
  display: flex;
  flex-direction: column;
  gap: ${euiTheme.size.xs};
`;

const threadListStyles = ({ euiTheme }: UseEuiTheme) => css`
  display: flex;
  flex-direction: column;
  gap: ${euiTheme.size.xs};
`;

interface DraggableConversationItemProps {
  agentId: string;
  conversation: ListConversationsResponseItem;
  index: number;
  isActive: boolean;
  routeConversationId: string | undefined;
  onItemClick?: (conversationId: string) => void;
}

export const DraggableConversationItem: React.FC<DraggableConversationItemProps> = ({
  agentId,
  conversation,
  index,
  isActive,
  routeConversationId,
  onItemClick,
}) => {
  const { activeStreams } = useStreamingContext();
  const isThreadsEnabled = useIsThreadsEnabled();
  const isStreaming = activeStreams.has(conversation.id);
  const threads = isThreadsEnabled ? (conversation.threads?.results ?? []) : [];
  const hasThreads = threads.length > 0;
  const hasActiveThread = threads.some((thread) => thread.id === routeConversationId);
  const activeTargetId = getActiveTargetId({
    hasThreads,
    hasActiveThread,
    isActive,
    routeConversationId,
    conversationId: conversation.id,
  });

  const [isExpanded, setIsExpanded] = useState(activeTargetId !== undefined);
  const prevActiveTargetIdRef = useRef(activeTargetId);

  useEffect(() => {
    if (activeTargetId !== undefined && activeTargetId !== prevActiveTargetIdRef.current) {
      setIsExpanded(true);
    }
    prevActiveTargetIdRef.current = activeTargetId;
  }, [activeTargetId]);

  const toggleExpanded = useCallback(() => {
    setIsExpanded((expanded) => !expanded);
  }, []);

  const threadStatuses = threads.map((thread) =>
    deriveDisplayStatus(thread, activeStreams.has(thread.id), routeConversationId === thread.id)
  );
  const parentStatus = deriveDisplayStatus(conversation, isStreaming, isActive);
  const displayedParentStatus =
    hasThreads && !isExpanded
      ? deriveRolledUpDisplayStatus(parentStatus, threadStatuses)
      : parentStatus;

  return (
    <EuiDraggable
      draggableId={conversation.id}
      index={index}
      spacing="none"
      isDragDisabled={isStreaming}
      customDragHandle={true}
      hasInteractiveChildren={true}
    >
      {(provided) => (
        <div css={conversationGroupStyles}>
          <div
            {...provided.dragHandleProps}
            role={undefined}
            tabIndex={undefined}
            aria-describedby={undefined}
          >
            <ConversationListItemRow
              agentId={agentId}
              conversationId={conversation.id}
              title={conversation.title || conversation.id}
              isActive={isActive}
              routeConversationId={routeConversationId}
              showActionsMenu={!isStreaming}
              onItemClick={onItemClick ? () => onItemClick(conversation.id) : undefined}
              status={displayedParentStatus}
              read={conversation.read}
              isPinned={conversation.pinned}
              permissions={conversation.permissions}
              isThreadsExpanded={isExpanded}
              onToggleThreads={hasThreads ? toggleExpanded : undefined}
            />
          </div>
          {hasThreads && isExpanded && (
            <div
              css={threadListStyles}
              data-test-subj={`agentBuilderSidebarConversationThreads-${conversation.id}`}
            >
              {threads.map((thread, threadIndex) => {
                const isThreadActive = routeConversationId === thread.id;
                const isThreadStreaming = activeStreams.has(thread.id);

                return (
                  <ThreadListItemRow
                    key={thread.id}
                    agentId={agentId}
                    conversationId={thread.id}
                    title={thread.title}
                    isActive={isThreadActive}
                    routeConversationId={routeConversationId}
                    showActionsMenu={!isThreadStreaming}
                    onItemClick={onItemClick ? () => onItemClick(thread.id) : undefined}
                    status={threadStatuses[threadIndex]}
                    read={thread.read}
                    permissions={{
                      rename: conversation.permissions.rename,
                      delete: false,
                      update_access_control: false,
                      feedback: false,
                    }}
                    isLastThread={threadIndex === threads.length - 1}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}
    </EuiDraggable>
  );
};
