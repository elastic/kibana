/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiSkeletonText, type UseEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import { useThreadParentConversation } from '../../../hooks/threads/use_thread';
import { ChatMessageText } from './response/chat_message_text';
import { resolveParentReference } from './parent_reference';

interface ThreadParentMessageProps {
  parentConversationId: string;
  threadId: string;
}

const ariaLabel = i18n.translate('xpack.agentBuilder.timeline.threadParentMessage.ariaLabel', {
  defaultMessage: 'Message this thread was started from',
});

/** Top of the thread, with the same space before the line below in the page and in the sidebar. */
const containerStyles =
  (isEmbeddedContext: boolean) =>
  ({ euiTheme }: UseEuiTheme) =>
    css`
      padding-block: ${
        isEmbeddedContext
          ? `${euiTheme.size.xs} calc(${euiTheme.size.l} - ${euiTheme.size.xs})`
          : `${euiTheme.size.l} 0`
      };
    `;

/** The parent's response a thread was started at, read-only. */
export const ThreadParentMessage: React.FC<ThreadParentMessageProps> = ({
  parentConversationId,
  threadId,
}) => {
  const { isEmbeddedContext } = useConversationContext();
  const { data: parent, isInitialLoading } = useThreadParentConversation(parentConversationId);
  const parentEvents = parent?.events;

  const reference = useMemo(
    () => resolveParentReference(parentEvents, threadId),
    [parentEvents, threadId]
  );

  if (isInitialLoading) {
    return (
      <div
        css={containerStyles(isEmbeddedContext)}
        data-test-subj="agentBuilderThreadParentMessageLoading"
      >
        <EuiSkeletonText lines={3} />
      </div>
    );
  }

  const message = reference?.turn.response?.message;

  if (!parent || !reference || !message) {
    return null;
  }

  const { turn, previousSteps } = reference;

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      css={containerStyles(isEmbeddedContext)}
      data-test-subj="agentBuilderThreadParentMessage"
    >
      <ChatMessageText
        content={message}
        steps={turn.steps}
        conversationAttachments={parent.attachments}
        attachmentRefs={turn.attachmentRefs}
        conversationId={parentConversationId}
        stepsFromPreviousTurns={previousSteps}
        readOnly
      />
    </div>
  );
};
