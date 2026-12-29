/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiHorizontalRule, EuiLink, EuiText, type UseEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { FormattedMessage } from '@kbn/i18n-react';
import type { ThreadStartedEvent } from '@kbn/agent-builder-common';
import { fallbackParentTitle, useThreadParent } from '../../../hooks/threads/use_thread';
import { formatDividerDate } from './conversation_date_divider';

interface ThreadStartedDividerProps {
  event: ThreadStartedEvent;
}

const ruleStyles = css`
  flex: 1;
`;

const dividerStyles = ({ euiTheme }: UseEuiTheme) => css`
  padding-block: ${euiTheme.size.xs};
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

export const ThreadStartedDivider = ({ event }: ThreadStartedDividerProps) => {
  const parent = useThreadParent();
  const parentTitle = parent?.title ?? fallbackParentTitle;

  return (
    <EuiFlexGroup
      alignItems="center"
      gutterSize="s"
      responsive={false}
      css={dividerStyles}
      data-test-subj="agentBuilderThreadStartedDivider"
    >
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
    </EuiFlexGroup>
  );
};
