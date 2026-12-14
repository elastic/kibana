/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart, Plugin } from '@kbn/core/public';
import { CONVERSATION_FILES_FILE_KIND } from '@kbn/agent-builder-common';
import type {
  AgentBuilderPlatformPluginSetup,
  AgentBuilderPlatformPluginStart,
  PluginSetupDependencies,
  PluginStartDependencies,
} from './types';
import { registerAttachmentUiDefinitions } from './attachment_types';
import { registerConversationTemplateTabs } from './conversation_template_tabs';
import { registerConversationEventUiDefinitions } from './conversation_events';

export class AgentBuilderPlatformPlugin implements Plugin<
  AgentBuilderPlatformPluginSetup,
  AgentBuilderPlatformPluginStart,
  PluginSetupDependencies,
  PluginStartDependencies
> {
  setup(
    coreSetup: CoreSetup<PluginStartDependencies, AgentBuilderPlatformPluginStart>,
    setupDeps: PluginSetupDependencies
  ): AgentBuilderPlatformPluginSetup {
    return {};
  }

  start(coreStart: CoreStart, startDeps: PluginStartDependencies): AgentBuilderPlatformPluginStart {
    const { agentBuilder, share, triggersActionsUi } = startDeps;

    registerAttachmentUiDefinitions({
      attachments: agentBuilder.attachments,
      agents: agentBuilder.agents,
      locators: share.url.locators,
      core: coreStart,
      triggersActionsUi,
    });

    registerConversationTemplateTabs({
      conversationTemplates: agentBuilder.conversationTemplates,
      services: {
        http: coreStart.http,
        notifications: coreStart.notifications,
        files: startDeps.files.filesClientFactory.asScoped(CONVERSATION_FILES_FILE_KIND),
      },
    });

    registerConversationEventUiDefinitions({
      conversationEvents: agentBuilder.conversationEvents,
    });

    return {};
  }

  stop() {}
}
