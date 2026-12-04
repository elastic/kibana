/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import type { CoreSetup, Logger } from '@kbn/core/server';
import type { SecurityPluginSetup } from '@kbn/security-plugin/server';
import type { SloClientFactory } from '../client/create_slo_client_factory';
import type { SLOPluginStartDependencies } from '../types';
import { sloManagementSkill } from './skills/slo_management';
import { createSloCreateTool } from './tools/create/tool';
import { createSloDefinitionGetTool } from './tools/definition_get/tool';
import { createSloDefinitionListTool } from './tools/definition_list/tool';
import { createSloDeleteTool } from './tools/delete/tool';
import type { SloToolDeps } from './tools/types';
import { createSloUpdateTool } from './tools/update/tool';

export const registerSloAgentBuilder = ({
  agentBuilder,
  core,
  getSloClient,
  authz,
  logger,
}: {
  agentBuilder: AgentBuilderPluginSetup;
  core: CoreSetup<SLOPluginStartDependencies>;
  getSloClient: SloClientFactory;
  authz?: SecurityPluginSetup['authz'];
  logger: Logger;
}): void => {
  const deps: SloToolDeps = {
    getSloClient,
    getLicensing: async () => {
      const [, pluginsStart] = await core.getStartServices();
      return pluginsStart.licensing;
    },
    authz,
    logger,
  };

  agentBuilder.tools.register(createSloDefinitionListTool(deps));
  agentBuilder.tools.register(createSloDefinitionGetTool(deps));
  agentBuilder.tools.register(createSloCreateTool(deps));
  agentBuilder.tools.register(createSloUpdateTool(deps));
  agentBuilder.tools.register(createSloDeleteTool(deps));
  agentBuilder.skills.register(sloManagementSkill);
};
