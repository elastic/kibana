/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup } from '@kbn/core-lifecycle-server';
import type { StaticToolRegistration } from '@kbn/agent-builder-server';
import { productDocumentationTool } from './product_documentation';
import { integrationKnowledgeTool } from './integration_knowledge';
import type {
  AgentBuilderPlatformPluginStart,
  PluginSetupDependencies,
  PluginStartDependencies,
} from '../types';
import { getDocumentByIdTool } from './get_document_by_id';
import { getIndexMappingsTool } from './get_index_mapping';
import { listIndicesTool } from './list_indices';
import { indexExplorerTool } from './index_explorer';
import { generateEsqlTool } from './generate_esql';
import { executeEsqlTool } from './execute_esql';
import { searchTool } from './search';
import { createElasticDocsClient, elasticDocsTools } from './elastic_docs';

export const registerTools = ({
  coreSetup,
  setupDeps,
  isServerless,
  elasticDocs,
}: {
  coreSetup: CoreSetup<PluginStartDependencies, AgentBuilderPlatformPluginStart>;
  setupDeps: PluginSetupDependencies;
  isServerless: boolean;
  elasticDocs: Parameters<typeof createElasticDocsClient>[0];
}) => {
  const { agentBuilder, cloud } = setupDeps;
  const elasticDocsClient = createElasticDocsClient(elasticDocs);

  const tools: Array<StaticToolRegistration<any>> = [
    searchTool({ coreSetup, topSnippetsDefaults: agentBuilder.topSnippets, isServerless }),
    getDocumentByIdTool(),
    executeEsqlTool({ isServerless }),
    generateEsqlTool({
      organizationId: cloud?.organizationId,
      isServerless,
    }),
    getIndexMappingsTool({ isServerless }),
    listIndicesTool(),
    indexExplorerTool({ isServerless }),
    productDocumentationTool(coreSetup, elasticDocsClient),
    ...elasticDocsTools(elasticDocsClient),
    integrationKnowledgeTool(coreSetup),
  ];

  tools.forEach((tool) => {
    agentBuilder.tools.register(tool);
  });
};
