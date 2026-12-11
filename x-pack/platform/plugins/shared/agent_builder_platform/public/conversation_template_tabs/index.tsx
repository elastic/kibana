/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import type { ConversationTemplateServiceStartContract } from '@kbn/agent-builder-browser';
import { ATTACHMENTS_TAB_ID, TIMELINE_TAB_ID } from '@kbn/agent-builder-browser';
import { AttachmentsTab, type AttachmentsTabServices } from './attachments_tab';
import { TimelineTab } from './timeline_tab';

/**
 * Registers the attachments and timeline tabs. The flyout appends them for a templated
 * conversation while templated-conversation management is enabled.
 */
export const registerConversationTemplateTabs = ({
  conversationTemplates,
  services,
}: {
  conversationTemplates: ConversationTemplateServiceStartContract;
  services: AttachmentsTabServices;
}): void => {
  conversationTemplates.registerTab(ATTACHMENTS_TAB_ID, () => ({
    label: i18n.translate(
      'xpack.agentBuilderPlatform.conversationTemplateTabs.attachmentsTabLabel',
      {
        defaultMessage: 'Attachments',
      }
    ),
    content: function AttachmentsTabContent(props) {
      return <AttachmentsTab {...props} services={services} />;
    },
  }));

  conversationTemplates.registerTab(TIMELINE_TAB_ID, () => ({
    label: i18n.translate('xpack.agentBuilderPlatform.conversationTemplateTabs.timelineTabLabel', {
      defaultMessage: 'Timeline',
    }),
    content: TimelineTab,
  }));
};
