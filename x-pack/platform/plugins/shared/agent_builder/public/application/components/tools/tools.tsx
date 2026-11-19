/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { copyToClipboard } from '@elastic/eui';
import { AppHeader, type AppHeaderMenu } from '@kbn/app-header';
import { ToolType, AGENT_BUILDER_UI_EBT, MCP_SERVER_PATH } from '@kbn/agent-builder-common';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import React from 'react';
import { i18n } from '@kbn/i18n';
import { useAgentBuilderServices } from '../../hooks/use_agent_builder_service';
import { useToolsActions } from '../../context/tools_provider';
import { useNavigation } from '../../hooks/use_navigation';
import { useIsUIAMEnabled } from '../../hooks/use_is_uiam_enabled';
import { useKibanaUrl } from '../../hooks/use_kibana_url';
import { useToasts } from '../../hooks/use_toasts';
import { appPaths } from '../../utils/app_paths';
import { labels } from '../../utils/i18n';
import { AgentBuilderToolsTable } from './table/tools_table';
import { useUiPrivileges } from '../../hooks/use_ui_privileges';

const manageAgentsLabel = i18n.translate('xpack.agentBuilder.tools.manageAgentsLabel', {
  defaultMessage: 'Manage agents',
});

const toolsDescription = i18n.translate('xpack.agentBuilder.tools.toolsPageDescription', {
  defaultMessage:
    'Tools are modular, reusable Elasticsearch operations. Agents use them to search, retrieve, and analyze your data. Use our built-in tools for common operations, and create your own for custom use cases.',
});

const mcpServerUrlCopiedToast = i18n.translate('xpack.agentBuilder.tools.mcpServerUrlCopiedToast', {
  defaultMessage: 'MCP Server URL copied',
});

const ebt = (action: string) => ({ action, detail: AGENT_BUILDER_UI_EBT.entity.TOOL });

export const AgentBuilderTools = () => {
  const { createTool } = useToolsActions();
  const { createAgentBuilderUrl } = useNavigation();
  const { docLinksService } = useAgentBuilderServices();
  const { kibanaUrl } = useKibanaUrl();
  const isUIAMEnabled = useIsUIAMEnabled();
  const { addSuccessToast } = useToasts();
  const { manageTools } = useUiPrivileges();
  const { globalManagement } = AGENT_BUILDER_UI_EBT.action;

  const menu: AppHeaderMenu = {
    items: [
      {
        id: 'manageAgents',
        label: manageAgentsLabel,
        iconType: 'productAgent',
        href: createAgentBuilderUrl(appPaths.agents.list),
        ebt: ebt(globalManagement.MANAGE_AGENTS_LINK),
      },
      {
        id: 'manageMcp',
        label: labels.tools.mcpServerConnectionButton,
        iconType: 'plugs',
        testId: 'agentBuilderManageMcpButton',
        ebt: ebt(globalManagement.MANAGE_MCP),
        items: [
          {
            id: 'copyMcpServerUrl',
            label: labels.tools.copyMcpServerUrlButton,
            iconType: 'copy',
            ebt: ebt(globalManagement.COPY_MCP_URL),
            run: () => {
              copyToClipboard(`${kibanaUrl}${MCP_SERVER_PATH}`);
              addSuccessToast({ title: mcpServerUrlCopiedToast });
            },
          },
          {
            id: 'bulkImportMcpTools',
            label: labels.tools.bulkImportMcpToolsButton,
            iconType: 'plus',
            href: createAgentBuilderUrl(appPaths.tools.bulkImportMcp),
            testId: 'agentBuilderBulkImportMcpMenuItem',
            ebt: ebt(globalManagement.BULK_IMPORT_MCP),
          },
          ...(isUIAMEnabled
            ? [
                {
                  id: 'manageMcpClients',
                  label: labels.tools.manageMcpClientsButton,
                  iconType: 'gear',
                  href: createAgentBuilderUrl(appPaths.manage.mcpClients),
                  testId: 'agentBuilderManageMcpClientsMenuItem',
                  ebt: ebt(globalManagement.MANAGE_MCP_CLIENTS),
                },
              ]
            : []),
          {
            id: 'mcpServerDocumentation',
            label: labels.tools.aboutMcpServerDocumentationButton,
            iconType: 'documentation',
            href: docLinksService.mcpServer,
            target: '_blank',
            ebt: ebt(globalManagement.MCP_DOCS),
          },
        ],
      },
    ],
    ...(manageTools
      ? {
          primaryActionItem: {
            id: 'newTool',
            label: labels.tools.newToolButton,
            iconType: 'plus',
            ebt: ebt(globalManagement.NEW_TOOL),
            run: () => createTool(ToolType.esql),
          },
        }
      : {}),
  };

  return (
    <KibanaPageTemplate data-test-subj="agentBuilderToolsPage">
      <AppHeader
        title={labels.tools.libraryTitle}
        description={{ text: toolsDescription, learnMoreUrl: docLinksService.agentBuilderTools }}
        menu={menu}
      />
      <KibanaPageTemplate.Section>
        <AgentBuilderToolsTable />
      </KibanaPageTemplate.Section>
    </KibanaPageTemplate>
  );
};
