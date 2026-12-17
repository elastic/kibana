/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiHorizontalRule, EuiLink, EuiText, type UseEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { FormattedMessage } from '@kbn/i18n-react';
import type { ThreadStartedEvent } from '@kbn/agent-builder-common';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import { fallbackParentTitle, useThreadParent } from '../../../hooks/threads/use_thread';
import { formatDividerDate } from './conversation_date_divider';

interface ThreadStartedDividerProps {
  event: ThreadStartedEvent;
  /** The parent's message the thread was started at, shown above the line. */
  parentMessage?: React.ReactNode;
}

const ruleStyles = css`
  flex: 1;
`;

const containerStyles =
  (isEmbeddedContext: boolean) =>
  ({ euiTheme }: UseEuiTheme) =>
    css`
      display: flex;
      flex-direction: column;
      gap: ${euiTheme.size.l};
      padding: ${isEmbeddedContext ? euiTheme.size.xs : euiTheme.size.l} 0 ${euiTheme.size.xs};
    `;

const dividerStyles = ({ euiTheme }: UseEuiTheme) => css`
  display: flex;
  align-items: center;
  gap: ${euiTheme.size.s};
`;

const labelStyles = ({ euiTheme }: UseEuiTheme) => css`
  color: ${euiTheme.colors.textSubdued};
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const parentLinkStyles = ({ euiTheme }: UseEuiTheme) => css`
  font-weight: ${euiTheme.font.weight.semiBold};
`;

export const ThreadStartedDivider = ({ event, parentMessage }: ThreadStartedDividerProps) => {
  const { isEmbeddedContext } = useConversationContext();
  const parent = useThreadParent();
  const parentTitle = parent?.title ?? fallbackParentTitle;

  return (
    <div css={containerStyles(isEmbeddedContext)} data-test-subj="agentBuilderThreadStart">
      {parentMessage}
      <div css={dividerStyles} data-test-subj="agentBuilderThreadStartedDivider">
        <EuiHorizontalRule margin="none" aria-hidden={true} css={ruleStyles} />
        <EuiText size="xs" css={labelStyles}>
          <FormattedMessage
            id="xpack.agentBuilder.timeline.threadStartedDivider.label"
            defaultMessage="New thread started from {parentTitle} · {date}"
            values={{
              parentTitle: parent ? (
                <EuiLink
                  color="text"
                  href={parent.href}
                  onClick={parent.onClick}
                  css={parentLinkStyles}
                  data-test-subj="agentBuilderThreadStartedParentLink"
                >
                  {parentTitle}
                </EuiLink>
              ) : (
                <strong>{parentTitle}</strong>
              ),
              date: formatDividerDate(event.created_at),
            }}
          />
        </EuiText>
        <EuiHorizontalRule margin="none" aria-hidden={true} css={ruleStyles} />
      </div>
    </div>
  );
};
