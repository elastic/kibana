/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { agentBuilderViewIds } from './agent_builder_view_ids';
import type { RouteAccessConfig } from './route_config';
import {
  allRoutes,
  getAgentIdFromPath,
  getEnabledRoutes,
  getPathWithSwitchedAgent,
  getSidebarViewForRoute,
  getViewIdForPathname,
} from './route_config';

const allEnabled: RouteAccessConfig = {
  featureFlags: { experimental: true },
  capabilities: { isUIAMEnabled: true },
};
const enabledRoutesWithExperimental = getEnabledRoutes(allEnabled);

describe('route_config', () => {
  describe('getSidebarViewForRoute', () => {
    describe('agent routes', () => {
      it('returns "conversation" for agent root', () => {
        expect(getSidebarViewForRoute('/agents/elastic-ai-agent')).toBe('conversation');
        expect(getSidebarViewForRoute('/agents/my-custom-agent')).toBe('conversation');
      });

      it('returns "conversation" for conversation routes', () => {
        expect(getSidebarViewForRoute('/agents/elastic-ai-agent/conversations/123')).toBe(
          'conversation'
        );
        expect(getSidebarViewForRoute('/agents/my-agent/conversations/abc-def')).toBe(
          'conversation'
        );
      });

      it('returns "conversation" for overview route', () => {
        expect(getSidebarViewForRoute('/agents/elastic-ai-agent/overview')).toBe('conversation');
      });

      it('returns "conversation" for skills route', () => {
        expect(getSidebarViewForRoute('/agents/elastic-ai-agent/skills')).toBe('conversation');
      });

      it('returns "conversation" for tools route', () => {
        expect(getSidebarViewForRoute('/agents/elastic-ai-agent/tools')).toBe('conversation');
      });

      it('returns "conversation" for plugins route', () => {
        expect(getSidebarViewForRoute('/agents/elastic-ai-agent/plugins')).toBe('conversation');
      });
    });

    describe('manage routes', () => {
      it('returns "manage" for manage agents routes', () => {
        expect(getSidebarViewForRoute('/manage/agents')).toBe('manage');
        expect(getSidebarViewForRoute('/manage/agents/new')).toBe('manage');
      });

      it('returns "manage" for manage tools routes', () => {
        expect(getSidebarViewForRoute('/manage/tools')).toBe('manage');
        expect(getSidebarViewForRoute('/manage/tools/new')).toBe('manage');
        expect(getSidebarViewForRoute('/manage/tools/tool-123')).toBe('manage');
        expect(getSidebarViewForRoute('/manage/tools/bulk_import_mcp')).toBe('manage');
        expect(getSidebarViewForRoute('/manage/tools/mcp_clients')).toBe('manage');
      });

      it('returns "manage" for manage skills routes', () => {
        expect(getSidebarViewForRoute('/manage/skills')).toBe('manage');
        expect(getSidebarViewForRoute('/manage/skills/new')).toBe('manage');
        expect(getSidebarViewForRoute('/manage/skills/skill-123')).toBe('manage');
      });

      it('returns "manage" for manage plugins routes', () => {
        expect(getSidebarViewForRoute('/manage/plugins')).toBe('manage');
        expect(getSidebarViewForRoute('/manage/plugins/plugin-123')).toBe('manage');
      });

      it('returns "manage" for manage connectors route', () => {
        expect(getSidebarViewForRoute('/manage/connectors')).toBe('manage');
      });
    });

    describe('fallback behavior', () => {
      it('returns "conversation" for unknown routes', () => {
        expect(getSidebarViewForRoute('/unknown')).toBe('conversation');
        expect(getSidebarViewForRoute('/')).toBe('conversation');
        expect(getSidebarViewForRoute('/some/random/path')).toBe('conversation');
      });
    });
  });

  describe('getAgentIdFromPath', () => {
    it('extracts agent ID from agent routes', () => {
      expect(getAgentIdFromPath('/agents/elastic-ai-agent')).toBe('elastic-ai-agent');
      expect(getAgentIdFromPath('/agents/my-custom-agent')).toBe('my-custom-agent');
      expect(getAgentIdFromPath('/agents/elastic-ai-agent/skills')).toBe('elastic-ai-agent');
      expect(getAgentIdFromPath('/agents/elastic-ai-agent/conversations/123')).toBe(
        'elastic-ai-agent'
      );
    });

    it('returns undefined for non-agent routes', () => {
      expect(getAgentIdFromPath('/manage/agents')).toBeUndefined();
      expect(getAgentIdFromPath('/manage/tools')).toBeUndefined();
      expect(getAgentIdFromPath('/')).toBeUndefined();
      expect(getAgentIdFromPath('/unknown')).toBeUndefined();
    });
  });

  describe('getPathWithSwitchedAgent', () => {
    const next = 'other-agent';

    it('preserves overview, skills, tools, and plugins paths', () => {
      expect(getPathWithSwitchedAgent('/agents/agent-a/overview', next)).toBe(
        '/agents/other-agent/overview'
      );
      expect(getPathWithSwitchedAgent('/agents/agent-a/skills', next)).toBe(
        '/agents/other-agent/skills'
      );
      expect(getPathWithSwitchedAgent('/agents/agent-a/tools', next)).toBe(
        '/agents/other-agent/tools'
      );
      expect(getPathWithSwitchedAgent('/agents/agent-a/plugins', next)).toBe(
        '/agents/other-agent/plugins'
      );
    });

    it('preserves agent root', () => {
      expect(getPathWithSwitchedAgent('/agents/agent-a', next)).toBe('/agents/other-agent');
    });

    it('opens a new chat when switching from any conversation route', () => {
      expect(getPathWithSwitchedAgent('/agents/agent-a/conversations/new', next)).toBe(
        '/agents/other-agent/conversations/new'
      );
      expect(getPathWithSwitchedAgent('/agents/agent-a/conversations/conv-uuid', next)).toBe(
        '/agents/other-agent/conversations/new'
      );
    });

    it('falls back to agent root when not on an agent-scoped path', () => {
      expect(getPathWithSwitchedAgent('/', next)).toBe('/agents/other-agent');
      expect(getPathWithSwitchedAgent('/manage/tools', next)).toBe('/agents/other-agent');
    });
  });

  describe('getViewIdForPathname', () => {
    it('returns the TrackApplicationView viewId for agent tools', () => {
      expect(
        getViewIdForPathname('/agents/elastic-ai-agent/tools', enabledRoutesWithExperimental)
      ).toBe(agentBuilderViewIds.agentTools);
    });

    it('returns the viewId for conversation route', () => {
      expect(
        getViewIdForPathname(
          '/agents/elastic-ai-agent/conversations/conv-1',
          enabledRoutesWithExperimental
        )
      ).toBe(agentBuilderViewIds.agentConversation);
    });

    it('returns the viewId for a template conversation table', () => {
      expect(
        getViewIdForPathname(
          '/agents/elastic-ai-agent/templates/investigation',
          enabledRoutesWithExperimental
        )
      ).toBe(agentBuilderViewIds.agentTemplateConversations);
    });

    it('returns the viewId for manage tools list', () => {
      expect(getViewIdForPathname('/manage/tools', enabledRoutesWithExperimental)).toBe(
        agentBuilderViewIds.manageTools
      );
    });

    it('returns the MCP clients viewId for /manage/tools/mcp_clients (not the :toolId catch-all)', () => {
      expect(getViewIdForPathname('/manage/tools/mcp_clients', enabledRoutesWithExperimental)).toBe(
        agentBuilderViewIds.manageMcpClients
      );
    });

    it('returns undefined when no enabled route matches', () => {
      expect(getViewIdForPathname('/unknown', enabledRoutesWithExperimental)).toBeUndefined();
    });
  });

  describe('MCP clients route gating', () => {
    const mcpClientsPath = '/manage/tools/mcp_clients';
    const findMcpRoute = (routes: ReturnType<typeof getEnabledRoutes>) =>
      routes.find((r) => r.path === mcpClientsPath);

    const config = (isUIAMEnabled: boolean): RouteAccessConfig => ({
      featureFlags: { experimental: true },
      capabilities: { isUIAMEnabled },
    });

    it('includes MCP clients route when UIAM is enabled', () => {
      expect(findMcpRoute(getEnabledRoutes(config(true)))).toBeDefined();
    });

    it('excludes MCP clients route when UIAM is disabled', () => {
      expect(findMcpRoute(getEnabledRoutes(config(false)))).toBeUndefined();
    });
  });

  describe('connectors route gating', () => {
    const agentConnectorsPath = '/agents/:agentId/connectors';
    const manageConnectorsPath = '/manage/connectors';
    const findRoute = (routes: ReturnType<typeof getEnabledRoutes>, path: string) =>
      routes.find((r) => r.path === path);

    const config = (experimental: boolean): RouteAccessConfig => ({
      featureFlags: { experimental },
      capabilities: { isUIAMEnabled: true },
    });

    it('includes both connectors routes when experimental features are enabled', () => {
      const routes = getEnabledRoutes(config(true));
      expect(findRoute(routes, agentConnectorsPath)).toBeDefined();
      expect(findRoute(routes, manageConnectorsPath)).toBeDefined();
    });

    it('includes both connectors routes when experimental features are disabled', () => {
      const routes = getEnabledRoutes(config(false));
      expect(findRoute(routes, agentConnectorsPath)).toBeDefined();
      expect(findRoute(routes, manageConnectorsPath)).toBeDefined();
    });
  });

  describe('route view ids', () => {
    it('uses a stable prefixed viewId for every route', () => {
      allRoutes.forEach((route) => {
        expect(route.viewId).toBeTruthy();
        expect(route.viewId.startsWith('agent_builder_')).toBe(true);
      });
    });

    it('uses unique viewId values across all routes', () => {
      const viewIds = allRoutes.map((route) => route.viewId);
      const uniqueViewIds = new Set(viewIds);

      expect(uniqueViewIds.size).toBe(viewIds.length);
    });
  });
});
