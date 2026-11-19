/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import { AppHeader, type AppHeaderMenu } from '@kbn/app-header';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import { MANAGEMENT_APP_ID } from '@kbn/management-plugin/public';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { McpClientsTable } from './mcp_clients_table';
import { labels } from '../../utils/i18n';
import { useMcpClientsActions } from '../../context/mcp_clients_provider';
import { useKibana } from '../../hooks/use_kibana';
import type { LocationState } from '../../hooks/use_navigation';

export const AgentBuilderMcpClients = () => {
  const { createMcpClient, viewClientDetails } = useMcpClientsActions();
  const {
    services: { application },
  } = useKibana();
  const location = useLocation<LocationState>();
  const history = useHistory<LocationState>();

  const applicationConnectionsUrl = useMemo(
    () => application.getUrlForApp(MANAGEMENT_APP_ID, { deepLinkId: 'application_connections' }),
    [application]
  );

  // Consumes the value once and immediately strips it from `window.history.state`
  // so the secret does not linger in the browser's history
  useEffect(() => {
    const createdClient = location.state?.mcpClientCreated;
    if (!createdClient) return;

    viewClientDetails(createdClient, 'modal');

    const { mcpClientCreated, ...remainingState } = location.state;
    const hasOtherState = Object.keys(remainingState).length > 0;
    history.replace({ ...location, state: hasOtherState ? remainingState : undefined });
  }, [location, history, viewClientDetails]);

  const menu: AppHeaderMenu = {
    items: [
      {
        id: 'manageApplicationConnections',
        label: labels.tools.mcpClients.manageApplicationConnectionsButtonLabel,
        iconType: 'link',
        href: applicationConnectionsUrl,
        testId: 'mcpClientsManageApplicationConnectionsButton',
        ebt: {
          action: AGENT_BUILDER_UI_EBT.action.globalManagement.MANAGE_APPLICATION_CONNECTIONS_LINK,
          detail: AGENT_BUILDER_UI_EBT.entity.MCP_CLIENT,
        },
      },
    ],
    primaryActionItem: {
      id: 'addMcpClient',
      label: labels.tools.mcpClients.addMcpClientButtonLabel,
      iconType: 'plusCircle',
      testId: 'mcpClientsAddButton',
      ebt: {
        action: AGENT_BUILDER_UI_EBT.action.globalManagement.MCP_CLIENT_CREATE_OPEN,
        detail: AGENT_BUILDER_UI_EBT.entity.MCP_CLIENT,
      },
      run: () => createMcpClient(),
    },
  };

  return (
    <KibanaPageTemplate data-test-subj="agentBuilderMcpClientsListPage">
      <AppHeader
        title={labels.tools.mcpClients.title}
        description={labels.tools.mcpClients.description}
        menu={menu}
      />
      <KibanaPageTemplate.Section>
        <McpClientsTable />
      </KibanaPageTemplate.Section>
    </KibanaPageTemplate>
  );
};
