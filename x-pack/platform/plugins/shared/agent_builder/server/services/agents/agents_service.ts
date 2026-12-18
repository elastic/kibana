/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type {
  SecurityServiceStart,
  ElasticsearchServiceStart,
  KibanaRequest,
  UiSettingsServiceStart,
  SavedObjectsServiceStart,
} from '@kbn/core/server';
import { isAllowedBuiltinAgent } from '@kbn/agent-builder-server/allow_lists';
import type {
  AgentAvailabilityConfig,
  AgentTypeRegistry,
  AiIndexResolver,
} from '@kbn/agent-builder-server/agents';
import { agentBuilderDefaultAgentId, chatAgentTypeId } from '@kbn/agent-builder-common';
import { createConfigurationResolver } from './resolve_configuration';
import { getCurrentSpaceId } from '../../utils/spaces';
import type {
  AgentsServiceSetup,
  AgentsServiceStart,
  PluginRefsParams,
  SkillRefsParams,
  ToolRefsParams,
} from './types';
import type { AgentsUsingSkillsResult, AgentsUsingToolsResult } from './persisted/types';
import type { ToolsServiceStart } from '../tools';
import { AvailabilityCache } from '../common/availability_cache';
import type { PrincipalKeyResolver } from '../common/principal_key';
import {
  createBuiltinAgentRegistry,
  createBuiltinProviderFn,
  type BuiltinAgentRegistry,
} from './builtin';
import { createPersistedProviderFn } from './persisted';
import { createAgentRegistry } from './agent_registry';
import { createAgentTypeRegistry } from './types/registry';
import { createClient, createSystemClient } from './persisted/client';

export interface AgentsServiceSetupDeps {
  logger: Logger;
}

export interface AgentsServiceStartDeps {
  security: SecurityServiceStart;
  elasticsearch: ElasticsearchServiceStart;
  uiSettings: UiSettingsServiceStart;
  savedObjects: SavedObjectsServiceStart;
  toolsService: ToolsServiceStart;
  /** Identifies the caller for availability results cached per principal. */
  getPrincipalKey: PrincipalKeyResolver;
}

export class AgentsService {
  private builtinRegistry: BuiltinAgentRegistry;
  private typeRegistry: AgentTypeRegistry;
  /** In-memory availability for persisted agents, keyed by agent id. Filled by `ensure`. */
  private readonly availabilityByAgentId = new Map<string, AgentAvailabilityConfig>();
  /** In-memory UI visibility overrides for persisted agents, keyed by agent id. Filled by `ensure`. */
  private readonly hiddenByAgentId = new Map<string, boolean>();
  private aiIndexResolver?: AiIndexResolver;
  /** Agents other plugins offer to the default agent as sub-agents. */
  private readonly defaultAgentSubagentIds = new Set<string>();

  private setupDeps?: AgentsServiceSetupDeps;

  constructor() {
    this.builtinRegistry = createBuiltinAgentRegistry();
    this.typeRegistry = createAgentTypeRegistry();
  }

  setup(setupDeps: AgentsServiceSetupDeps): AgentsServiceSetup {
    this.setupDeps = setupDeps;

    this.typeRegistry.register({ id: chatAgentTypeId, baseConfiguration: {} });

    return {
      register: (agent) => {
        if (!isAllowedBuiltinAgent(agent.id)) {
          throw new Error(`Built-in agent with id "${agent.id}" is not in the list of allowed built-in agents.
             Please add it to the list of allowed built-in agents in the "@kbn/agent-builder-server/allow_lists.ts" file.`);
        }
        this.builtinRegistry.register(agent);
      },
      registerType: (type) => {
        this.typeRegistry.register(type);
      },
      registerAiIndexResolver: (resolver) => {
        if (this.aiIndexResolver) {
          throw new Error('An AI index resolver is already registered');
        }
        this.aiIndexResolver = resolver;
      },
      registerDefaultAgentSubagent: (agentId) => {
        if (agentId === agentBuilderDefaultAgentId) {
          throw new Error('The default agent cannot be registered as its own sub-agent');
        }
        this.defaultAgentSubagentIds.add(agentId);
      },
    };
  }

  private validateAgentTypes() {
    for (const agent of this.builtinRegistry.list()) {
      if (agent.type !== undefined && !this.typeRegistry.has(agent.type)) {
        throw new Error(
          `Built-in agent with id "${agent.id}" references unknown agent type "${agent.type}". Register the type via agents.registerType().`
        );
      }
    }
  }

  start(startDeps: AgentsServiceStartDeps): AgentsServiceStart {
    if (!this.setupDeps) {
      throw new Error('#start called before #setup');
    }

    const { logger } = this.setupDeps;
    const { security, elasticsearch, toolsService, uiSettings, savedObjects, getPrincipalKey } =
      startDeps;

    this.validateAgentTypes();

    const configurationResolver = createConfigurationResolver({
      typeRegistry: this.typeRegistry,
      logger,
    });

    // Created once per service start, so that availability results are reused across requests.
    // Both providers share it: `ensure` rejects a persisted agent that uses a built-in agent's id.
    const availabilityCache = new AvailabilityCache({ getPrincipalKey });

    const builtinProviderFn = createBuiltinProviderFn({
      registry: this.builtinRegistry,
      availabilityCache,
    });
    const persistedProviderFn = createPersistedProviderFn({
      elasticsearch,
      security,
      toolsService,
      logger,
      availabilityByAgentId: this.availabilityByAgentId,
      hiddenByAgentId: this.hiddenByAgentId,
      availabilityCache,
    });

    const getAgentClient = async ({ request }: { request: KibanaRequest }) => {
      const space = getCurrentSpaceId({ request });
      return createClient({
        elasticsearch,
        logger,
        request,
        security,
        space,
        toolsService,
      });
    };

    const getRegistry = async ({ request }: { request: KibanaRequest }) => {
      const space = getCurrentSpaceId({ request });
      return createAgentRegistry({
        request,
        spaceId: space,
        uiSettings,
        savedObjects,
        typeRegistry: this.typeRegistry,
        builtinProvider: await builtinProviderFn({ request, space }),
        persistedProvider: await persistedProviderFn({ request, space }),
      });
    };

    const ensure: AgentsServiceStart['ensure'] = async ({
      spaceId,
      agent,
      availability,
      hidden,
    }) => {
      if (this.builtinRegistry.has(agent.id)) {
        throw new Error(
          `Cannot ensure persisted agent "${agent.id}": a built-in agent uses this id`
        );
      }
      if (agent.type !== undefined && !this.typeRegistry.has(agent.type)) {
        throw new Error(`Cannot ensure agent "${agent.id}": unknown agent type "${agent.type}"`);
      }

      if (availability) {
        this.availabilityByAgentId.set(agent.id, availability);
      }
      if (hidden !== undefined) {
        this.hiddenByAgentId.set(agent.id, hidden);
      }

      const systemClient = createSystemClient({ space: spaceId, elasticsearch, logger });
      await systemClient.ensureAgent(agent);
    };

    const resolveAgentConfiguration: AgentsServiceStart['resolveAgentConfiguration'] = async ({
      agent,
      request,
    }) => {
      const spaceId = getCurrentSpaceId({ request });
      const configuration = await configurationResolver.resolveConfig({
        agentType: agent.type,
        configuration: agent.configuration,
        ctx: { request, spaceId },
      });
      if (agent.id !== agentBuilderDefaultAgentId || this.defaultAgentSubagentIds.size === 0) {
        return configuration;
      }
      // Registered sub-agents are unioned in; the run drops the ones the user cannot use.
      return {
        ...configuration,
        subagent_ids: [
          ...new Set([...(configuration.subagent_ids ?? []), ...this.defaultAgentSubagentIds]),
        ],
      };
    };

    const resolveAgentBaseConfiguration: AgentsServiceStart['resolveAgentBaseConfiguration'] = ({
      agentType,
      request,
    }) => {
      const spaceId = getCurrentSpaceId({ request });
      return configurationResolver.resolveBase(agentType, { request, spaceId });
    };

    const removeToolRefsFromAgents = async ({
      request,
      toolIds,
    }: ToolRefsParams): Promise<AgentsUsingToolsResult> => {
      const client = await getAgentClient({ request });
      return client.removeToolRefsFromAgents({ toolIds });
    };

    const getAgentsUsingTools = async ({
      request,
      toolIds,
    }: ToolRefsParams): Promise<AgentsUsingToolsResult> => {
      const client = await getAgentClient({ request });
      return client.getAgentsUsingTools({ toolIds });
    };

    const removePluginRefsFromAgents = async ({
      request,
      pluginIds,
    }: PluginRefsParams): Promise<AgentsUsingToolsResult> => {
      const client = await getAgentClient({ request });
      return client.removePluginRefsFromAgents({ pluginIds });
    };

    const getAgentsUsingPlugins = async ({
      request,
      pluginIds,
    }: PluginRefsParams): Promise<AgentsUsingToolsResult> => {
      const client = await getAgentClient({ request });
      return client.getAgentsUsingPlugins({ pluginIds });
    };

    const removeSkillRefsFromAgents = async ({
      request,
      skillIds,
    }: SkillRefsParams): Promise<AgentsUsingSkillsResult> => {
      const client = await getAgentClient({ request });
      return client.removeSkillRefsFromAgents({ skillIds });
    };

    const getAgentsUsingSkills = async ({
      request,
      skillIds,
    }: SkillRefsParams): Promise<AgentsUsingSkillsResult> => {
      const client = await getAgentClient({ request });
      return client.getAgentsUsingSkills({ skillIds });
    };

    return {
      getRegistry,
      ensure,
      resolveAgentConfiguration,
      resolveAgentBaseConfiguration,
      removeToolRefsFromAgents,
      getAgentsUsingTools,
      removePluginRefsFromAgents,
      getAgentsUsingPlugins,
      removeSkillRefsFromAgents,
      getAgentsUsingSkills,
      getAiIndexResolver: () => this.aiIndexResolver,
      getAgentTypeSubagentMode: (agentType) => this.typeRegistry.get(agentType)?.subagentMode,
    };
  }
}
