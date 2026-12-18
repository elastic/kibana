/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const appPaths = {
  root: '/',

  // Agent-scoped routes (all under /agents/:agentId)
  agent: {
    root: ({ agentId }: { agentId: string }) => `/agents/${agentId}`,
    conversations: {
      new: ({ agentId }: { agentId: string }) => `/agents/${agentId}/conversations/new`,
      byId: ({ agentId, conversationId }: { agentId: string; conversationId: string }) =>
        `/agents/${agentId}/conversations/${conversationId}`,
    },
    skills: ({ agentId }: { agentId: string }) => `/agents/${agentId}/skills`,
    plugins: ({ agentId }: { agentId: string }) => `/agents/${agentId}/plugins`,
    tools: ({ agentId }: { agentId: string }) => `/agents/${agentId}/tools`,
    connectors: ({ agentId }: { agentId: string }) => `/agents/${agentId}/connectors`,
    overview: ({ agentId }: { agentId: string }) => `/agents/${agentId}/overview`,
  },

  // Manage routes (global CRUD, no agent context)
  manage: {
    agents: '/agents',
    agentsNew: '/agents/new',
    agentDetails: ({ agentId }: { agentId: string }) => `/agents/${agentId}`,
    tools: '/tools',
    toolsNew: '/tools/new',
    toolDetails: ({ toolId }: { toolId: string }) => `/tools/${toolId}`,
    toolsBulkImport: '/tools/bulk_import_mcp',
    skills: '/skills',
    skillsNew: '/skills/new',
    skillDetails: ({ skillId }: { skillId: string }) => `/skills/${skillId}`,
    plugins: '/plugins',
    pluginDetails: ({ pluginId }: { pluginId: string }) => `/plugins/${pluginId}`,
    connectors: '/connectors',
    mcpClients: '/tools/mcp_clients',
    mcpClientCreate: '/tools/mcp_clients/new',
    mcpClientEdit: ({ clientId }: { clientId: string }) => `/tools/mcp_clients/${clientId}`,
  },

  // Legacy paths - redirect to new structure via LegacyConversationRedirect
  legacy: {
    conversation: ({ conversationId }: { conversationId: string }) =>
      `/conversations/${conversationId}`,
  },

  // Backward compatibility aliases pointing to new routes
  // TODO: Migrate consumers to use appPaths.agent.* or appPaths.manage.* directly and remove these aliases
  agents: {
    list: '/agents',
    new: '/agents/new',
    edit: ({ agentId }: { agentId: string }) => `/agents/${agentId}`,
  },
  connectors: {
    list: '/connectors',
  },
  tools: {
    list: '/tools',
    new: '/tools/new',
    details: ({ toolId }: { toolId: string }) => `/tools/${toolId}`,
    bulkImportMcp: '/tools/bulk_import_mcp',
  },
  skills: {
    list: '/skills',
    new: '/skills/new',
    details: ({ skillId }: { skillId: string }) => `/skills/${skillId}`,
  },
  plugins: {
    list: '/plugins',
    details: ({ pluginId }: { pluginId: string }) => `/plugins/${pluginId}`,
  },
};
