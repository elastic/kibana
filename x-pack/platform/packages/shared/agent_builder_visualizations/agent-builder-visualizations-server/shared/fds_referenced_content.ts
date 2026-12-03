/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReferencedContent } from '@kbn/agent-builder-server/skills/type_definition';
import fdsDatasetDiscovery from './fds_dataset_discovery.md.text';
import fdsEsqlRecipes from './fds_esql_recipes.md.text';

/**
 * FDS dataset discovery workflow — shared between the dashboards and
 * visualization-creation skills. The agent loads it via `read_file`
 * when `list_indices` returns `datasets` entries instead of indices.
 */
export const fdsDatasetDiscoveryReference: ReferencedContent = {
  relativePath: './fds',
  name: 'fds-dataset-discovery',
  content: fdsDatasetDiscovery,
};

/**
 * ES|QL query recipes for FDS datasets. The agent copies a recipe into
 * `target.esql` or the dashboard panel `esql` field.
 */
export const fdsEsqlRecipesReference: ReferencedContent = {
  relativePath: './fds',
  name: 'fds-esql-recipes',
  content: fdsEsqlRecipes,
};

/**
 * All FDS referenced content entries, for spreading into a skill's `referencedContent`.
 *
 * Format-specific guidance (file formats, schema inference, CSV null handling)
 * is retrieved at runtime via `platform.core.product_documentation` rather than
 * bundled as static content.
 */
export const fdsReferencedContent: ReferencedContent[] = [
  fdsDatasetDiscoveryReference,
  fdsEsqlRecipesReference,
];
