/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiText, EuiTimeline } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { ConversationTemplateDetailsFlyoutRenderProps } from '@kbn/agent-builder-browser';
import { toCaseTimelineItems } from './to_case_timeline_items';

const emptyMessage = i18n.translate(
  'xpack.agentBuilderPlatform.conversationTemplateTabs.timelineEmpty',
  { defaultMessage: 'No activity yet.' }
);

/** Activity for a templated conversation. Tool calls stay in the chat. */
export const TimelineTab: React.FC<ConversationTemplateDetailsFlyoutRenderProps> = ({
  conversation,
}) => {
  const items = useMemo(() => toCaseTimelineItems(conversation.events), [conversation.events]);

  if (items.length === 0) {
    return (
      <EuiText size="s" color="subdued">
        <p>{emptyMessage}</p>
      </EuiText>
    );
  }

  return (
    <EuiTimeline
      data-test-subj="templatedConversationTimeline"
      items={items.map((item) => ({
        key: item.id,
        icon: item.icon,
        children: (
          <>
            <EuiText size="s">{item.label}</EuiText>
            <EuiText size="xs" color="subdued">
              {item.time}
            </EuiText>
          </>
        ),
      }))}
    />
  );
};
