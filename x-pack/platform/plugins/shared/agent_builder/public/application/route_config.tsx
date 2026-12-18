/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { matchPath } from 'react-router-dom';
import { i18n } from '@kbn/i18n';

import { AgentBuilderConnectorsPage } from './pages/connectors';
import { AgentBuilderConversationsPage } from './pages/conversations';
import { AgentBuilderAgentsPage } from './pages/agents';
import { AgentBuilderAgentsCreate } from './pages/agent_create';
import { AgentBuilderAgentsEdit } from './pages/agent_edit';
import { AgentBuilderToolsPage } from './pages/tools';
import { AgentBuilderToolCreatePage } from './pages/tool_create';
import { AgentBuilderToolDetailsPage } from './pages/tool_details';
import { AgentBuilderBulkImportMcpToolsPage } from './pages/bulk_import_mcp_tools';
import { AgentBuilderSkillsPage } from './pages/skills';
import { AgentBuilderSkillCreatePage } from './pages/skill_create';
import { AgentBuilderSkillDetailsPage } from './pages/skill_details';
import { AgentBuilderPluginsPage } from './pages/plugins';
import { AgentBuilderPluginDetailsPage } from './pages/plugin_details';
import { AgentBuilderMcpClientsPage } from './pages/mcp_clients';
import { AgentBuilderMcpClientCreatePage } from './pages/mcp_client_create';
import { AgentBuilderMcpClientEditPage } from './pages/mcp_client_edit';
import { agentBuilderViewIds } from './agent_builder_view_ids';
import { appPaths } from './utils/app_paths';

export type SidebarView = 'conversation' | 'manage';

export interface FeatureFlags {
  experimental: boolean;
}

export interface Capabilities {
  isUIAMEnabled: boolean;
}

export interface RouteAccessConfig {
  featureFlags: FeatureFlags;
  capabilities: Capabilities;
}

export interface RouteDefinition {
  path: string;
  viewId: string;
  element: React.ReactNode;
  sidebarView: SidebarView;
  isExperimental?: boolean;
  requiresUIAM?: boolean;
  navLabel?: string;
  navIcon?: string;
  /** Title shown in the header of a page below one of the list tabs. */
  headerTitle?: string;
  /** Fixed parent the header back arrow of a page below one of the list tabs returns to. */
  back?: RouteBackTarget;
}

export interface RouteBackTarget {
  path: string;
  label: string;
}

const navLabels = {
  skills: i18n.translate('xpack.agentBuilder.routeConfig.skills', {
    defaultMessage: 'Skills',
  }),
  tools: i18n.translate('xpack.agentBuilder.routeConfig.tools', {
    defaultMessage: 'Tools',
  }),
  plugins: i18n.translate('xpack.agentBuilder.routeConfig.plugins', {
    defaultMessage: 'Plugins',
  }),
  connectors: i18n.translate('xpack.agentBuilder.routeConfig.connectors', {
    defaultMessage: 'Connectors',
  }),
  agents: i18n.translate('xpack.agentBuilder.routeConfig.agents', {
    defaultMessage: 'Agents',
  }),
  mcpClients: i18n.translate('xpack.agentBuilder.routeConfig.mcpClients', {
    defaultMessage: 'MCP clients',
  }),
};

const headerTitles = {
  agent: i18n.translate('xpack.agentBuilder.routeConfig.header.agent', {
    defaultMessage: 'Agent',
  }),
  newAgent: i18n.translate('xpack.agentBuilder.routeConfig.header.newAgent', {
    defaultMessage: 'New agent',
  }),
  skill: i18n.translate('xpack.agentBuilder.routeConfig.header.skill', {
    defaultMessage: 'Skill',
  }),
  newSkill: i18n.translate('xpack.agentBuilder.routeConfig.header.newSkill', {
    defaultMessage: 'New skill',
  }),
  plugin: i18n.translate('xpack.agentBuilder.routeConfig.header.plugin', {
    defaultMessage: 'Plugin',
  }),
  tool: i18n.translate('xpack.agentBuilder.routeConfig.header.tool', {
    defaultMessage: 'Tool',
  }),
  newTool: i18n.translate('xpack.agentBuilder.routeConfig.header.newTool', {
    defaultMessage: 'New tool',
  }),
  bulkImportMcp: i18n.translate('xpack.agentBuilder.routeConfig.header.bulkImportMcp', {
    defaultMessage: 'Bulk import MCP tools',
  }),
  mcpClient: i18n.translate('xpack.agentBuilder.routeConfig.header.mcpClient', {
    defaultMessage: 'MCP client',
  }),
  newMcpClient: i18n.translate('xpack.agentBuilder.routeConfig.header.newMcpClient', {
    defaultMessage: 'New MCP client',
  }),
};

const backTargets = {
  agents: { path: appPaths.manage.agents, label: navLabels.agents },
  skills: { path: appPaths.manage.skills, label: navLabels.skills },
  plugins: { path: appPaths.manage.plugins, label: navLabels.plugins },
  tools: { path: appPaths.manage.tools, label: navLabels.tools },
  mcpClients: { path: appPaths.manage.mcpClients, label: navLabels.mcpClients },
} satisfies Record<string, RouteBackTarget>;

// Routes ordered from most specific to least specific for correct matching
export const agentRoutes: RouteDefinition[] = [
  {
    path: '/agents/:agentId/conversations/:conversationId',
    viewId: agentBuilderViewIds.agentConversation,
    sidebarView: 'conversation',
    element: <AgentBuilderConversationsPage />,
  },
];

export const manageRoutes: RouteDefinition[] = [
  {
    path: '/agents',
    viewId: agentBuilderViewIds.manageAgents,
    sidebarView: 'manage',
    navLabel: navLabels.agents,
    element: <AgentBuilderAgentsPage />,
  },
  {
    path: '/agents/new',
    viewId: agentBuilderViewIds.manageAgentCreate,
    sidebarView: 'manage',
    headerTitle: headerTitles.newAgent,
    back: backTargets.agents,
    element: <AgentBuilderAgentsCreate />,
  },
  {
    path: '/agents/:agentId',
    viewId: agentBuilderViewIds.manageAgentEdit,
    sidebarView: 'manage',
    headerTitle: headerTitles.agent,
    back: backTargets.agents,
    element: <AgentBuilderAgentsEdit />,
  },
  {
    path: '/skills',
    viewId: agentBuilderViewIds.manageSkills,
    sidebarView: 'manage',
    navLabel: navLabels.skills,
    element: <AgentBuilderSkillsPage />,
  },
  {
    path: '/skills/new',
    viewId: agentBuilderViewIds.manageSkillCreate,
    sidebarView: 'manage',
    headerTitle: headerTitles.newSkill,
    back: backTargets.skills,
    element: <AgentBuilderSkillCreatePage />,
  },
  {
    path: '/skills/:skillId',
    viewId: agentBuilderViewIds.manageSkillDetails,
    sidebarView: 'manage',
    headerTitle: headerTitles.skill,
    back: backTargets.skills,
    element: <AgentBuilderSkillDetailsPage />,
  },
  {
    path: '/plugins',
    viewId: agentBuilderViewIds.managePlugins,
    sidebarView: 'manage',
    isExperimental: true,
    navLabel: navLabels.plugins,
    element: <AgentBuilderPluginsPage />,
  },
  {
    path: '/plugins/:pluginId',
    viewId: agentBuilderViewIds.managePluginDetails,
    sidebarView: 'manage',
    isExperimental: true,
    headerTitle: headerTitles.plugin,
    back: backTargets.plugins,
    element: <AgentBuilderPluginDetailsPage />,
  },
  {
    path: '/connectors',
    viewId: agentBuilderViewIds.manageConnectors,
    sidebarView: 'manage',
    navLabel: navLabels.connectors,
    element: <AgentBuilderConnectorsPage />,
  },
  {
    path: '/tools',
    viewId: agentBuilderViewIds.manageTools,
    sidebarView: 'manage',
    navLabel: navLabels.tools,
    element: <AgentBuilderToolsPage />,
  },
  {
    path: '/tools/new',
    viewId: agentBuilderViewIds.manageToolCreate,
    sidebarView: 'manage',
    headerTitle: headerTitles.newTool,
    back: backTargets.tools,
    element: <AgentBuilderToolCreatePage />,
  },
  {
    path: '/tools/bulk_import_mcp',
    viewId: agentBuilderViewIds.manageToolBulkImportMcp,
    sidebarView: 'manage',
    headerTitle: headerTitles.bulkImportMcp,
    back: backTargets.tools,
    element: <AgentBuilderBulkImportMcpToolsPage />,
  },
  {
    path: '/tools/mcp_clients/new',
    viewId: agentBuilderViewIds.manageMcpClientCreate,
    sidebarView: 'manage',
    requiresUIAM: true,
    headerTitle: headerTitles.newMcpClient,
    back: backTargets.mcpClients,
    element: <AgentBuilderMcpClientCreatePage />,
  },
  {
    path: '/tools/mcp_clients/:clientId',
    viewId: agentBuilderViewIds.manageMcpClientEdit,
    sidebarView: 'manage',
    requiresUIAM: true,
    headerTitle: headerTitles.mcpClient,
    back: backTargets.mcpClients,
    element: <AgentBuilderMcpClientEditPage />,
  },
  {
    path: '/tools/mcp_clients',
    viewId: agentBuilderViewIds.manageMcpClients,
    sidebarView: 'manage',
    requiresUIAM: true,
    headerTitle: navLabels.mcpClients,
    back: backTargets.tools,
    element: <AgentBuilderMcpClientsPage />,
  },
  {
    path: '/tools/:toolId',
    viewId: agentBuilderViewIds.manageToolDetails,
    sidebarView: 'manage',
    headerTitle: headerTitles.tool,
    back: backTargets.tools,
    element: <AgentBuilderToolDetailsPage />,
  },
];

export const allRoutes: RouteDefinition[] = [...agentRoutes, ...manageRoutes];

export const getSidebarViewForRoute = (pathname: string): SidebarView => {
  for (const route of allRoutes) {
    if (matchPath(pathname, { path: route.path, exact: false })) {
      return route.sidebarView;
    }
  }
  return 'conversation';
};

export const getRouteForPathname = (
  pathname: string,
  enabledRoutes: RouteDefinition[]
): RouteDefinition | undefined =>
  enabledRoutes.find((route) => matchPath(pathname, { path: route.path, exact: true }));

export const getViewIdForPathname = (
  pathname: string,
  enabledRoutes: RouteDefinition[]
): string | undefined => getRouteForPathname(pathname, enabledRoutes)?.viewId;

const RESERVED_AGENT_PATH_SEGMENT = 'new';

export const getAgentIdFromPath = (pathname: string): string | undefined => {
  const match = pathname.match(/^\/agents\/([^/]+)/);
  return match && match[1] !== RESERVED_AGENT_PATH_SEGMENT ? match[1] : undefined;
};

export const getConversationIdFromPath = (pathname: string): string | undefined => {
  const match = pathname.match(/^\/agents\/[^/]+\/conversations\/([^/]+)/);
  return match ? match[1] : undefined;
};

/** The agent of a chat path. An Agents page can hold an agent id too, and that is not the chat agent. */
export const getChatAgentIdFromPath = (pathname: string): string | undefined =>
  getConversationIdFromPath(pathname) ? getAgentIdFromPath(pathname) : undefined;

export const getPathWithSwitchedAgent = (newAgentId: string): string =>
  appPaths.agent.conversations.new({ agentId: newAgentId });

export interface SidebarNavItem {
  label: string;
  path: string;
  icon?: string;
}

const isRouteEnabled = (route: RouteDefinition, config: RouteAccessConfig): boolean => {
  const { isExperimental, requiresUIAM } = route;
  const { featureFlags, capabilities } = config;
  if (isExperimental && !featureFlags.experimental) return false;
  if (requiresUIAM && !capabilities.isUIAMEnabled) return false;
  return true;
};

export const getEnabledRoutes = (config: RouteAccessConfig): RouteDefinition[] => {
  return allRoutes.filter((route) => isRouteEnabled(route, config));
};

export const getManageNavItems = (config: RouteAccessConfig): SidebarNavItem[] => {
  return manageRoutes
    .filter((route) => route.navLabel && isRouteEnabled(route, config))
    .map((route) => ({
      label: route.navLabel!,
      path: route.path,
      icon: route.navIcon,
    }));
};
