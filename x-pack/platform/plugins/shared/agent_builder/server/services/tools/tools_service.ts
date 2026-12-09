/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ElasticsearchServiceStart,
  Logger,
  UiSettingsServiceStart,
  SavedObjectsServiceStart,
  SecurityServiceStart,
} from '@kbn/core/server';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { Runner } from '@kbn/agent-builder-server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import { isAllowedBuiltinTool } from '@kbn/agent-builder-server/allow_lists';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import { AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/management-settings-ids';
import { getCurrentSpaceId } from '../../utils/spaces';
import {
  createBuiltinToolRegistry,
  createBuiltinProviderFn,
  type BuiltinToolRegistry,
} from './builtin';
import type { ToolsServiceSetup, ToolsServiceStart } from './types';
import { getToolTypeDefinitions } from './tool_types';
import { isEnabledDefinition } from './tool_types/definitions';
import { createPersistedProviderFn } from './persisted';
import { createToolRegistry } from './tool_registry';
import { createToolHealthClient } from './health';
import type { AgentBuilderConfig } from '../../config';
import { AvailabilityCache } from '../common/availability_cache';
import type { PrincipalKeyResolver } from '../common/principal_key';

export interface ToolsServiceSetupDeps {
  logger: Logger;
  workflowsManagement?: WorkflowsServerPluginSetup;
  config: AgentBuilderConfig;
}

export interface ToolsServiceStartDeps {
  getRunner: () => Runner;
  elasticsearch: ElasticsearchServiceStart;
  spaces?: SpacesPluginStart;
  uiSettings: UiSettingsServiceStart;
  savedObjects: SavedObjectsServiceStart;
  actions: ActionsPluginStart;
  security: SecurityServiceStart;
  securityPlugin: SecurityPluginStart | undefined;
  /** Identifies the caller for availability results cached per principal. */
  getPrincipalKey: PrincipalKeyResolver;
}

export class ToolsService {
  private setupDeps?: ToolsServiceSetupDeps;
  private builtinRegistry: BuiltinToolRegistry;

  constructor() {
    this.builtinRegistry = createBuiltinToolRegistry();
  }

  setup(deps: ToolsServiceSetupDeps): ToolsServiceSetup {
    this.setupDeps = deps;

    return {
      register: (reg) => {
        if (!isAllowedBuiltinTool(reg.id)) {
          throw new Error(
            `Built-in tool with id "${reg.id}" is not in the list of allowed built-in tools.
             Please add it to the list of allowed built-in tools in the "@kbn/agent-builder-server/allow_lists.ts" file.`
          );
        }
        return this.builtinRegistry.register(reg);
      },
    };
  }

  start({
    getRunner,
    elasticsearch,
    spaces,
    uiSettings,
    savedObjects,
    actions,
    security,
    securityPlugin,
    getPrincipalKey,
  }: ToolsServiceStartDeps): ToolsServiceStart {
    const { logger, workflowsManagement, config } = this.setupDeps!;

    const toolTypes = getToolTypeDefinitions({
      workflowsManagement,
      security: securityPlugin,
      coreSecurity: security,
      actions,
      indexSearchDeps: {
        uiSettings,
        savedObjects,
        topSnippetsDefaults: config.topSnippets,
      },
      logger,
    });

    // Compute the set of tool types that have health tracking enabled
    const healthTrackedToolTypes = new Set(
      toolTypes
        .filter(isEnabledDefinition)
        .filter((def) => def.trackHealth === true)
        .map((def) => def.toolType)
    );

    // Created once per service start, so that availability results are reused across requests.
    const availabilityCache = new AvailabilityCache({ getPrincipalKey });

    const builtinProviderFn = createBuiltinProviderFn({
      registry: this.builtinRegistry,
      toolTypes,
      uiSettings,
      savedObjects,
      availabilityCache,
    });
    const persistedProviderFn = createPersistedProviderFn({
      logger,
      esClient: elasticsearch.client.asInternalUser,
      toolTypes,
    });

    const getRegistry: ToolsServiceStart['getRegistry'] = async ({ request }) => {
      const space = getCurrentSpaceId({ request, spaces });
      const builtinProvider = await builtinProviderFn({ request, space });
      const persistedProvider = await persistedProviderFn({ request, space });
      const healthClient = createToolHealthClient({
        space,
        logger,
        esClient: elasticsearch.client.asInternalUser,
      });
      const soClient = savedObjects.getScopedClient(request);
      const experimentalFeaturesEnabled = await uiSettings
        .asScopedToClient(soClient)
        .get<boolean>(AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID);

      return createToolRegistry({
        getRunner,
        space,
        request,
        builtinProvider,
        persistedProvider,
        uiSettings,
        savedObjects,
        healthClient,
        logger,
        healthTrackedToolTypes,
        experimentalFeaturesEnabled,
      });
    };

    const getHealthClient: ToolsServiceStart['getHealthClient'] = ({ request }) => {
      const space = getCurrentSpaceId({ request, spaces });
      return createToolHealthClient({
        space,
        logger,
        esClient: elasticsearch.client.asInternalUser,
      });
    };

    return {
      getRegistry,
      getToolDefinitions: () => toolTypes,
      getHealthClient,
    };
  }
}
