/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import type { CoreSetup, Logger } from '@kbn/core/server';
import type { SecurityPluginSetup } from '@kbn/security-plugin/server';
import type { SLOPluginStartDependencies, SLOServerStart } from '../types';
import { sloManagementSkill } from './skills/slo_management';
import { registerSloTools } from './tools/register_tools';

export const registerSloAgentBuilder = ({
  agentBuilder,
  core,
  authz,
  logger,
}: {
  agentBuilder: AgentBuilderPluginSetup;
  core: CoreSetup<SLOPluginStartDependencies, SLOServerStart>;
  authz?: SecurityPluginSetup['authz'];
  logger: Logger;
}): void => {
  registerSloTools({
    agentBuilder,
    deps: {
      getSloClient: async (request) => {
        const [, , sloStart] = await core.getStartServices();
        return sloStart.getSloClientWithRequest(request);
      },
      getLicensing: async () => {
        const [, pluginsStart] = await core.getStartServices();
        return pluginsStart.licensing;
      },
      authz,
      logger,
    },
  });
  agentBuilder.skills.register(sloManagementSkill);
};
