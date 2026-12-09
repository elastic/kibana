/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RouteDependencies } from './types';
import { registerToolsRoutes } from './tools';
import { registerInternalToolsRoutes } from './internal/tools';
import { registerInternalConnectorRoutes } from './internal/connectors';
import { registerInternalSkillsRoutes } from './internal/skills';
import { registerInternalAgentRoutes } from './internal/agents';
import { registerInternalConversationRoutes } from './internal/conversations';
import { registerConsumptionRoutes } from './consumption';
import { registerInternalSmlRoutes } from './internal/sml';
import { registerInternalInferenceEndpointsRoute } from './internal/inference_endpoints';
import { registerAgentRoutes } from './agents';
import { registerChatRoutes } from './chat';
import { registerChatApiRoutes } from './chat_api';
import { registerConversationRoutes } from './conversations';
import { registerAttachmentRoutes } from './attachments';
import { registerMCPRoutes } from './mcp';
import { registerA2ARoutes } from './a2a';
import { registerSkillsRoutes } from './skills';
import { registerPluginsRoutes } from './plugins';
import { registerInternalExecutionRoutes } from './internal/executions';
import { registerAccessPrincipalsRoutes } from './internal/access_principals';
import { registerWorkspaceFileRoutes } from './internal/workspace_files';
import { registerSpaceSettingsRoutes } from './internal/space_settings';
import { registerEvalBaselineRoutes } from './internal/eval_baselines';
import { registerTemplatedConversationRoutes } from './internal/templated_conversations';

export const registerRoutes = (dependencies: RouteDependencies) => {
  registerToolsRoutes(dependencies);
  registerInternalToolsRoutes(dependencies);
  registerInternalConnectorRoutes(dependencies);
  registerInternalSkillsRoutes(dependencies);
  registerInternalAgentRoutes(dependencies);
  registerInternalConversationRoutes(dependencies);
  registerConsumptionRoutes(dependencies);
  registerInternalSmlRoutes(dependencies);
  registerInternalInferenceEndpointsRoute(dependencies);
  registerAgentRoutes(dependencies);
  registerChatRoutes(dependencies);
  registerChatApiRoutes(dependencies);
  registerConversationRoutes(dependencies);
  registerAttachmentRoutes(dependencies);
  registerMCPRoutes(dependencies);
  registerA2ARoutes(dependencies);
  registerSkillsRoutes(dependencies);
  registerPluginsRoutes(dependencies);
  registerInternalExecutionRoutes(dependencies);
  registerAccessPrincipalsRoutes(dependencies);
  registerWorkspaceFileRoutes(dependencies);
  registerSpaceSettingsRoutes(dependencies);
  registerEvalBaselineRoutes(dependencies);
  registerTemplatedConversationRoutes(dependencies);
};
