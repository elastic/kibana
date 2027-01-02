/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StaticToolRegistration } from '@kbn/agent-builder-server';
import type { ElasticDocsClient } from './client';
import { elasticApiReferenceTool, elasticDocsGetDocumentTool } from './elastic_docs_tools';

export { createElasticDocsClient } from './client';
export type { ElasticDocsClient } from './client';

/**
 * The tools that only exist for the public docs. Searching them is `product_documentation`,
 * which falls back to the locally installed documentation.
 */
export const elasticDocsTools = (client: ElasticDocsClient): Array<StaticToolRegistration<any>> => [
  elasticDocsGetDocumentTool({ client }),
  elasticApiReferenceTool({ client }),
];
