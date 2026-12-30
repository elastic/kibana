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
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';

import { useReportUiClick } from '../../../../../hooks/use_report_ui_click';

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
  | 'isPinned'
  | 'canPin'
  | 'untitledLabel'
  | 'isThreadsExpanded'
  | 'onToggleThreads'
  | 'openEbtAction'
> {
  isLastThread: boolean;
}

export const ThreadListItemRow = ({
  isLastThread,
  onItemClick,
  ...rowProps
}: ThreadListItemRowProps) => {
  const reportUiClick = useReportUiClick();
  const { THREAD_SIDEBAR_OPEN } = AGENT_BUILDER_UI_EBT.action.threads;

  return (
    <div css={threadItemWrapperStyles(isLastThread)}>
      <ConversationListItemRow
        {...rowProps}
        canPin={false}
        untitledLabel={labels.newThread}
        openEbtAction={THREAD_SIDEBAR_OPEN}
        onItemClick={() => {
          reportUiClick({
            ebt_element: AGENT_BUILDER_UI_EBT.element.sidebar,
            ebt_action: THREAD_SIDEBAR_OPEN,
            element_kind: 'link',
          });
          onItemClick?.();
        }}
      />
    </div>
  );
};
