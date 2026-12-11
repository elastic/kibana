/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const SEMANTIC_CATALOG_URL = '/internal/fields_metadata/semantic_catalog';

export interface SemanticUsage {
  kind: string;
  name: string;
  role: string;
  requirementLevel?: unknown;
}

export interface SemanticDefinition {
  registryId: string;
  registryVersion?: string;
  schemaUrl: string;
  name: string;
  kind: 'attribute' | 'metric';
  definition: Record<string, unknown>;
  usages: SemanticUsage[];
}

export interface SemanticCatalogResponse {
  definitions: SemanticDefinition[];
}
