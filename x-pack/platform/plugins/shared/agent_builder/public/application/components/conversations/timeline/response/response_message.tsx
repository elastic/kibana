/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type {
  AssistantResponse,
  ConversationRoundStep,
  ExecutionTerminatedEvent,
} from '@kbn/agent-builder-common';
import type {
  VersionedAttachment,
  AttachmentVersionRef,
} from '@kbn/agent-builder-common/attachments';
import React from 'react';
import { StreamingText } from './streaming_text';
import { ChatMessageText } from './chat_message_text';
import { ResponseActions } from './response_actions';
import { JsonCodeBlock } from '../event_steps/json_code_block';

export interface ResponseMessageProps {
  response: AssistantResponse;
  steps: ConversationRoundStep[];
  isLoading: boolean;
  conversationAttachments?: VersionedAttachment[];
  attachmentRefs?: AttachmentVersionRef[];
  conversationId?: string;
  executionId?: string;
  executionTerminatedEvent?: ExecutionTerminatedEvent;
  /** Keeps the action icons visible; otherwise they show while `isActive`. */
  isLatest: boolean;
  /** True while the reply is hovered or has keyboard focus. */
  isActive: boolean;
  startedAt: string;
}

export const ResponseMessage: React.FC<ResponseMessageProps> = ({
  response,
  steps,
  isLoading,
  conversationAttachments,
  attachmentRefs,
  conversationId,
  executionId,
  executionTerminatedEvent,
  isLatest,
  isActive,
  startedAt,
}) => {
  const { euiTheme } = useEuiTheme();
  const hasMessage = Boolean(response.message);
  const hasContent = hasMessage || Boolean(response.structured_output);

  const showStreamingText = isLoading && hasMessage && !response.structured_output;
  const showCompletedAnswer = !isLoading || Boolean(response.structured_output);

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="xs"
      aria-label={i18n.translate('xpack.agentBuilder.response.assistantResponse', {
        defaultMessage: 'Assistant response',
      })}
      data-test-subj="agentBuilderResponseMessage"
      css={css`
        position: relative;
      `}
    >
      <EuiFlexItem>
        {showStreamingText ? (
          <StreamingText
            content={response.message}
            steps={steps}
            conversationAttachments={conversationAttachments}
            attachmentRefs={attachmentRefs}
            conversationId={conversationId}
          />
        ) : showCompletedAnswer ? (
          response.structured_output ? (
            <JsonCodeBlock data={response.structured_output} />
          ) : (
            <ChatMessageText
              content={response.message}
              steps={steps}
              conversationAttachments={conversationAttachments}
              attachmentRefs={attachmentRefs}
              conversationId={conversationId}
              codeBlockBackground="plain"
            />
          )
        ) : null}
      </EuiFlexItem>
      {!isLoading && hasContent && (
        <EuiFlexItem
          grow={false}
          css={css`
            margin-block-start: ${euiTheme.size.s};
            margin-inline-start: -${euiTheme.size.xs};
          `}
        >
          <ResponseActions
            content={
              response.structured_output
                ? JSON.stringify(response.structured_output, null, 2)
                : response.message
            }
            isVisible={isLatest || isActive}
            startedAt={startedAt}
            isTimeVisible={isActive}
            executionTerminatedEvent={executionTerminatedEvent}
            steps={steps}
            executionId={executionId}
          />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
