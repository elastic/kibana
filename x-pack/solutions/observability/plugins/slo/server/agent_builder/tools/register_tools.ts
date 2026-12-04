/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import { createSloCreateTool } from './create/tool';
import { createSloDefinitionGetTool } from './definition_get/tool';
import { createSloDefinitionListTool } from './definition_list/tool';
import { createSloDeleteTool } from './delete/tool';
import type { SloToolDeps } from './types';
import { createSloUpdateTool } from './update/tool';

export const registerSloTools = ({
  agentBuilder,
  deps,
}: {
  agentBuilder: AgentBuilderPluginSetup;
  deps: SloToolDeps;
}): void => {
  agentBuilder.tools.register(createSloDefinitionListTool(deps));
  agentBuilder.tools.register(createSloDefinitionGetTool(deps));
  agentBuilder.tools.register(createSloCreateTool(deps));
  agentBuilder.tools.register(createSloUpdateTool(deps));
  agentBuilder.tools.register(createSloDeleteTool(deps));
};
