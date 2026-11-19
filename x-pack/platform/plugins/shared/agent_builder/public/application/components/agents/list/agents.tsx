/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import { AppHeader, type AppHeaderMenu } from '@kbn/app-header';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { useAgentBuilderServices } from '../../../hooks/use_agent_builder_service';
import { AgentsList } from './agents_list';
import { useNavigation } from '../../../hooks/use_navigation';
import { appPaths } from '../../../utils/app_paths';
import { DeleteAgentProvider } from '../../../context/delete_agent_context';
import { useUiPrivileges } from '../../../hooks/use_ui_privileges';

const agentsTitle = i18n.translate('xpack.agentBuilder.agents.title', {
  defaultMessage: 'Agents',
});

const agentsDescription = i18n.translate('xpack.agentBuilder.agents.pageDescription', {
  defaultMessage:
    'Define agents with custom instructions and assign them tools to answer questions about your data and take actions on your behalf.',
});

export const AgentBuilderAgents = () => {
  const { manageAgents } = useUiPrivileges();
  const { docLinksService } = useAgentBuilderServices();
  const { createAgentBuilderUrl } = useNavigation();

  const menu: AppHeaderMenu | undefined = manageAgents
    ? {
        primaryActionItem: {
          id: 'newAgent',
          label: i18n.translate('xpack.agentBuilder.agents.newAgentButton', {
            defaultMessage: 'New agent',
          }),
          iconType: 'plus',
          href: createAgentBuilderUrl(appPaths.agents.new),
          testId: 'agentBuilderNewAgentButton',
          ebt: {
            action: AGENT_BUILDER_UI_EBT.action.agentList.AGENT_CREATE,
            detail: AGENT_BUILDER_UI_EBT.entity.AGENT,
          },
        },
      }
    : undefined;

  return (
    <DeleteAgentProvider>
      <KibanaPageTemplate
        mainProps={{
          'aria-label': i18n.translate('xpack.agentBuilder.agents.mainAriaLabel', {
            defaultMessage: 'Agent Builder agents list',
          }),
        }}
      >
        <AppHeader
          title={agentsTitle}
          description={{
            text: agentsDescription,
            learnMoreUrl: docLinksService.agentBuilderAgents,
          }}
          menu={menu}
        />
        <KibanaPageTemplate.Section data-test-subj="agentBuilderAgentsListContent">
          <AgentsList />
        </KibanaPageTemplate.Section>
      </KibanaPageTemplate>
    </DeleteAgentProvider>
  );
};
