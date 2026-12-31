/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout';

export const COMMON_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'x-elastic-internal-origin': 'kibana',
  'Content-Type': 'application/json;charset=UTF-8',
};

export const API_HEADERS = {
  ...COMMON_HEADERS,
  'elastic-api-version': '2023-10-31',
};

export const INTERNAL_API_HEADERS = {
  ...COMMON_HEADERS,
  'elastic-api-version': '1',
};

export const AI_INDEX_COLLECTION_PATH = 'api/context_engine/ai_index';
export const AI_INDEX_QUERY_PATH = `${AI_INDEX_COLLECTION_PATH}/_query`;
export const RECALL_PATH = 'api/context_engine/_recall';
export const SESSION_EVENTS_SAVE_PATH = 'api/context_engine/memory/_save_event';
export const SESSION_MEMORY_FORGET_PATH = 'api/context_engine/memory/_forget';
export const SESSION_MEMORY_LIST_PATH = 'api/context_engine/memory';
export const SESSION_MEMORY_REMEMBER_PATH = 'api/context_engine/memory/_remember';

export const kiListPath = (aiIndexId: string) =>
  `internal/context_engine/ai_index/${aiIndexId}/kis`;

export const kiByIdPath = (aiIndexId: string, kiId: string) => `${kiListPath(aiIndexId)}/${kiId}`;

export const kiRestorePath = (aiIndexId: string, kiId: string) =>
  `${kiByIdPath(aiIndexId, kiId)}/_restore`;
/** The internal (not public) API that lists Knowledge Indicators for one AI Index. */
export const AI_INDEX_INTERNAL_PATH = 'internal/context_engine/ai_index';

export const aiIndexDreamingPath = (aiIndexId: string) =>
  `${AI_INDEX_INTERNAL_PATH}/${aiIndexId}/dreaming`;

export const aiIndexRunSettingsPath = (aiIndexId: string) =>
  `${AI_INDEX_INTERNAL_PATH}/${aiIndexId}/run_settings`;

/** The internal API that returns one AI Index, whole, as a gzip file. */
export const aiIndexExportPath = (aiIndexId: string) =>
  `${AI_INDEX_INTERNAL_PATH}/${aiIndexId}/_export`;

/** Kibana grant for the Context Engine `read` privilege in every space. */
export const CONTEXT_ENGINE_READ: KibanaRole['kibana'][number] = {
  base: [],
  feature: { contextEngine: ['read'] },
  spaces: ['*'],
};

/** Kibana grant for Context Engine read and write in every space. */
export const CONTEXT_ENGINE_ALL: KibanaRole['kibana'][number] = {
  base: [],
  feature: { contextEngine: ['all'] },
  spaces: ['*'],
};
