/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { indexExplorer, type IndexExplorerResponse } from './index_explorer';
export {
  generateEsql,
  type GenerateEsqlResponse,
  GenerateEsqlNoDataError,
  GenerateEsqlError,
  type GenerateEsqlStage,
  type GenerateEsqlPipelineDiagnostics,
  generateEsqlCompletion,
  type GenerateEsqlCompletionResponse,
  setDefaultEsqlCacheKey,
  extractQueryTarget,
  type ExtractedQueryTarget,
} from './generate_esql';
export { relevanceSearch, type RelevanceSearchResponse } from './relevance_search';
export { naturalLanguageSearch, type NaturalLanguageSearchResponse } from './nl_search';
export { runSearchTool } from './search';
export type { TopSnippetsConfig } from './steps';
