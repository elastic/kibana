/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  CUSTOM_CONTENT_EMBEDDABLE_TYPE,
  CUSTOM_CONTENT_MAX_PROMPT_LENGTH,
  CUSTOM_CONTENT_MAX_ESQL_QUERY_LENGTH,
  CUSTOM_CONTENT_MAX_ESQL_QUERIES,
  CUSTOM_CONTENT_MAX_ESQL_QUERIES_TOTAL_LENGTH,
  CUSTOM_CONTENT_MAX_TEMPLATE_BYTES,
  CUSTOM_CONTENT_MAX_TEMPLATE_SCHEMA_LENGTH,
  CUSTOM_CONTENT_SCRIPT_PATTERN,
  CUSTOM_CONTENT_DEFAULT_HEIGHT,
  CUSTOM_CONTENT_MIN_HEIGHT,
  CUSTOM_CONTENT_MAX_HEIGHT,
  CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE,
  CUSTOM_CONTENT_GENERATE_DASHBOARD_TOOL_ID,
} from './constants';

export {
  customContentStateSchema,
  customContentDataQueriesSchema,
  REMOVE_ALL_QUERIES_DESCRIPTION,
  rejectRemovedQueryFields,
  isAddedDataQuery,
} from './schema';
export type {
  CustomContentState,
  CustomContentDataQuery,
  CustomContentDataQueries,
  CustomContentQueryChanges,
} from './schema';
export { toEsqlQueryState } from './esql_query_state';
export { getCustomContentFingerprint } from './custom_content_fingerprint';
export {
  fitsEsqlQueriesTotalLength,
  ESQL_QUERIES_TOTAL_LENGTH_MESSAGE,
} from './esql_queries_total_length';

export { stripMarkdownFences } from './strip_markdown_fences';
export {
  CUSTOM_CONTENT_LIQUID_OPTIONS,
  CUSTOM_CONTENT_FORBIDDEN_FILTERS,
  CUSTOM_CONTENT_UNESCAPED_TAGS,
} from './liquid_options';
