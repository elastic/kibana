/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiToolTip,
  type UseEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import copy from 'copy-to-clipboard';
import React, { useCallback, useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import type { ConversationRoundStep, ExecutionTerminatedEvent } from '@kbn/agent-builder-common';
import { getEbtProps } from '@kbn/ebt-click';
import { useToasts } from '../../../../hooks/use_toasts';
import { useTracingEnabled } from '../../../../hooks/use_tracing_enabled';
import { useAgentId } from '../../../../hooks/use_conversation';
import { useConversationId } from '../../../../context/conversation/use_conversation_id';
import { useOpenThread, type ThreadCut } from '../../../../context/open_thread/open_thread_context';
import { ExecutionMetadataPopover } from './execution_metadata_popover';
import { TraceButton } from './trace_button';
import { FeedbackActions } from './feedback_actions';
import { OpenThreadButton } from './open_thread_button';

const copyLabels = {
  response: {
    action: i18n.translate('xpack.agentBuilder.responseActions.copy', {
      defaultMessage: 'Copy response',
    }),
    success: i18n.translate('xpack.agentBuilder.responseActions.copySuccess', {
      defaultMessage: 'Response copied to clipboard',
    }),
  },
  prompt: {
    action: i18n.translate('xpack.agentBuilder.responseActions.copyPrompt', {
      defaultMessage: 'Copy prompt',
    }),
    success: i18n.translate('xpack.agentBuilder.responseActions.copyPromptSuccess', {
      defaultMessage: 'Prompt copied to clipboard',
    }),
  },
} as const;

const actionsStyles =
  (isVisible: boolean) =>
  ({ euiTheme }: UseEuiTheme) =>
    css`
      opacity: ${isVisible ? 1 : 0};
      transition: opacity 0.2s ease;
      .euiButtonIcon,
      .euiButtonEmpty {
        color: ${euiTheme.colors.textDisabled};
      }
    `;

interface ResponseActionsProps {
  content: string;
  isVisible: boolean;
  /** Present for a completed execution; enables the trace button and the metadata popover. */
  executionTerminatedEvent?: ExecutionTerminatedEvent;
  steps?: ConversationRoundStep[];
  /** Which side of the exchange `content` comes from, so the copy wording matches it. */
  copyTarget?: keyof typeof copyLabels;
  /** When set, renders the thumbs up/down feedback buttons. */
  executionId?: string;
  /** When set, renders the open-thread button for this cut. */
  threadCut?: ThreadCut;
}

export const ResponseActions: React.FC<ResponseActionsProps> = ({
  content,
  isVisible,
  executionTerminatedEvent,
  steps,
  copyTarget = 'response',
  executionId,
  threadCut,
}) => {
  const { addSuccessToast } = useToasts();
  const isTracingEnabled = useTracingEnabled();
  const conversationId = useConversationId();
  const agentId = useAgentId();
  const openThreadState = useOpenThread();

  const { action: copyLabel, success: copySuccessLabel } = copyLabels[copyTarget];

  const handleCopy = useCallback(() => {
    const isSuccess = copy(content);
    if (isSuccess) {
      addSuccessToast(copySuccessLabel);
    }
  }, [content, addSuccessToast, copySuccessLabel]);

  // Normalise trace_id — backend models it as `string | string[]` to keep the
  // door open for multi-trace executions; only the first id is meaningful today.
  const traceId = useMemo(() => {
    const id = executionTerminatedEvent?.data.trace_id;
    if (!id) return undefined;
    return Array.isArray(id) ? id[0] : id;
  }, [executionTerminatedEvent?.data.trace_id]);

  const showTraceButton = isTracingEnabled && Boolean(traceId);
  const isOpeningThreadHere =
    threadCut !== undefined && openThreadState?.pendingCutEventId === threadCut.cutEventId;

  return (
    <EuiFlexGroup
      direction="row"
      justifyContent="flexStart"
      gutterSize="xs"
      alignItems="center"
      responsive={false}
      css={actionsStyles(isVisible || isOpeningThreadHere)}
    >
      <EuiFlexItem grow={false}>
        <EuiToolTip content={copyLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="copy"
            aria-label={copyLabel}
            onClick={handleCopy}
            color="text"
            data-test-subj="responseCopyButton"
            {...getEbtProps({
              element: AGENT_BUILDER_UI_EBT.element.pageContent,
              action: AGENT_BUILDER_UI_EBT.action.conversation.COPY_RESPONSE,
              detail: 'conversation',
            })}
          />
        </EuiToolTip>
      </EuiFlexItem>
      {showTraceButton && traceId && (
        <EuiFlexItem grow={false}>
          <TraceButton traceId={traceId} />
        </EuiFlexItem>
      )}
      {executionTerminatedEvent && (
        <EuiFlexItem grow={false}>
          <ExecutionMetadataPopover
            executionTerminatedEvent={executionTerminatedEvent}
            steps={steps}
            conversationId={conversationId}
            agentId={agentId}
          />
        </EuiFlexItem>
      )}
      {threadCut && openThreadState?.canStartThreadAt(threadCut.cutEventId) && (
        <EuiFlexItem grow={false}>
          <OpenThreadButton cut={threadCut} openThreadState={openThreadState} />
        </EuiFlexItem>
      )}
      {executionId && (
        <EuiFlexItem grow={false}>
          <FeedbackActions executionId={executionId} />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
