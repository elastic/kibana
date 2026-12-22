/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { type UseEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';

import {
  ConversationListItemRow,
  type ConversationListItemRowProps,
} from './conversation_list_item_row';

const labels = {
  newThread: i18n.translate('xpack.agentBuilder.sidebar.conversationList.newThread', {
    defaultMessage: 'New thread',
  }),
};

const threadItemWrapperStyles =
  (isLastThread: boolean) =>
  ({ euiTheme }: UseEuiTheme) =>
    css`
      position: relative;
      padding-inline-start: ${euiTheme.size.l};

      &::before {
        content: '';
        position: absolute;
        inset-inline-start: ${euiTheme.size.m};
        top: -${euiTheme.size.xs};
        bottom: ${isLastThread ? '50%' : '0'};
        inline-size: 1px;
        background-color: ${euiTheme.colors.borderBaseSubdued};
        pointer-events: none;
      }

      &::after {
        content: '';
        position: absolute;
        inset-inline-start: ${euiTheme.size.m};
        top: 50%;
        inline-size: ${euiTheme.size.xs};
        block-size: 1px;
        background-color: ${euiTheme.colors.borderBaseSubdued};
        pointer-events: none;
      }
    `;

export interface ThreadListItemRowProps extends Omit<
  ConversationListItemRowProps,
  'isPinned' | 'canPin' | 'untitledLabel' | 'isThreadsExpanded' | 'onToggleThreads'
> {
  isLastThread: boolean;
}

export const ThreadListItemRow = ({ isLastThread, ...rowProps }: ThreadListItemRowProps) => (
  <div css={threadItemWrapperStyles(isLastThread)}>
    <ConversationListItemRow {...rowProps} canPin={false} untitledLabel={labels.newThread} />
  </div>
);
