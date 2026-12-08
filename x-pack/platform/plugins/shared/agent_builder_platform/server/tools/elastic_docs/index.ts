/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import type { StaticToolRegistration } from '@kbn/agent-builder-server';
import type { ElasticDocsConfig } from '../../config';
import type { AgentBuilderPlatformPluginStart, PluginStartDependencies } from '../../types';
import { productDocumentationTool } from '../product_documentation';
import { createElasticDocsClient } from './client';
import {
  elasticApiReferenceTool,
  elasticDocsGetDocumentTool,
  elasticDocsSearchTool,
} from './elastic_docs_tools';

export const elasticDocsTools = ({
  coreSetup,
  config,
  logger,
  kibanaVersion,
}: {
  coreSetup: CoreSetup<PluginStartDependencies, AgentBuilderPlatformPluginStart>;
  config: ElasticDocsConfig;
  logger: Logger;
  kibanaVersion: string;
}): Array<StaticToolRegistration<any>> => {
  const client = createElasticDocsClient({ config, logger, kibanaVersion });
  return [
    elasticDocsSearchTool({ client, fallbackTool: productDocumentationTool(coreSetup) }),
    elasticDocsGetDocumentTool({ client }),
    elasticApiReferenceTool({ client }),
  ];
};
