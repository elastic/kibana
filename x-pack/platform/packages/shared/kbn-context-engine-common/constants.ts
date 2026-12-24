/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const RECALL_AI_INDEX_PREFIX = 'ai_index:';
export const MAX_RECALL_QUERY_LENGTH = 4096;
export const MIN_RECALL_TOKEN_BUDGET = 1000;
export const DEFAULT_RECALL_TOKEN_BUDGET = 6000;
export const MAX_RECALL_TOKEN_BUDGET = 25000;
export const MAX_RECALL_SESSION_IDS = 100;

/** Max length of a session memory id and of a session id. */
export const MAX_MEMORY_ID_LENGTH = 256;
/** Max length of a Knowledge Indicator `content` field (bytes). */
export const MAX_KI_CONTENT_LENGTH = 65536;

/** The most unique memory ids one forget call takes, which keeps its search under the result window. */
export const MAX_SESSION_MEMORY_FORGET_IDS = 100;
export const MAX_SESSION_MEMORY_ATTRIBUTES = 50;
export const MAX_SESSION_MEMORY_ATTRIBUTE_KEY_LENGTH = 256;
export const MAX_SESSION_MEMORY_ATTRIBUTE_VALUE_LENGTH = 1024;
