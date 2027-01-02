/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * A single AI index entry rendered in the system prompt's AI INDICES catalog.
 */
export interface AiIndexCatalogEntry {
  /** Context Engine id of the AI index. */
  id: string;
  /**
   * May be a concrete index name, a pattern, or a comma-separated list. Absent when the id
   * could not be resolved; such entries are omitted from the prompt.
   */
  esqlTarget?: string;
  description?: string;
  /** Whether the caller can write memories to this resolved AI Index. */
  canWriteMemories?: boolean;
}

export interface ResolvedConfiguration {
  instructions: string;
  /** Context Engine ids (not Elasticsearch index names) of the AI indices this agent may use. */
  aiIndices: string[];
  /** Rendered AI index catalog, in config order. Absent when the AI indices feature is off. */
  aiIndexCatalog?: AiIndexCatalogEntry[];
  /** Built-in features this agent has on, with the "missing means on" default applied. */
  capabilities: ResolvedCapabilities;
}

/**
 * The resolved state of each `AgentCapabilities` key, as plain booleans.
 */
export interface ResolvedCapabilities {
  /** The generic attachment tools and their system-prompt instructions. */
  attachmentTools: boolean;
  /** The API tools (`discover_apis`, `describe_api`, `describe_api_type`, `execute_api`). */
  apiTools: boolean;
  /** The virtual filesystem `bash` tool (still needs the `bash` experimental feature). */
  bashTool: boolean;
}
