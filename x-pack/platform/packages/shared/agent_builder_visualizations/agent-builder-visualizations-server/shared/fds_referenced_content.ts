/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReferencedContent } from '@kbn/agent-builder-server/skills/type_definition';
import fdsDatasetDiscovery from './fds_dataset_discovery.md.text';
import fdsEsqlRecipes from './fds_esql_recipes.md.text';
import fdsDashboardOverrides from './fds_dashboard_overrides.md.text';
import fdsVisualizationOverrides from './fds_visualization_overrides.md.text';

/**
 * External dataset discovery workflow — shared between the dashboards and
 * visualization-creation skills. The agent loads it via `read_file`
 * when `list_indices` returns non-empty `datasets` entries.
 */
export const fdsDatasetDiscoveryReference: ReferencedContent = {
  relativePath: './fds',
  name: 'fds-dataset-discovery',
  content: fdsDatasetDiscovery,
};

/**
 * ES|QL query recipes for external datasets. The agent copies a recipe into
 * `target.esql` or the dashboard panel `esql` field.
 */
export const fdsEsqlRecipesReference: ReferencedContent = {
  relativePath: './fds',
  name: 'fds-esql-recipes',
  content: fdsEsqlRecipes,
};

/**
 * External dataset overrides specific to the dashboards skill (generate_dashboard path).
 */
export const fdsDashboardOverridesReference: ReferencedContent = {
  relativePath: './fds',
  name: 'fds-dashboard-overrides',
  content: fdsDashboardOverrides,
};

/**
 * External dataset overrides specific to the visualization-creation skill (create_visualization path).
 */
export const fdsVisualizationOverridesReference: ReferencedContent = {
  relativePath: './fds',
  name: 'fds-visualization-overrides',
  content: fdsVisualizationOverrides,
};

/** External dataset referenced content for the dashboards skill. */
export const fdsDashboardReferencedContent: ReferencedContent[] = [
  fdsDatasetDiscoveryReference,
  fdsEsqlRecipesReference,
  fdsDashboardOverridesReference,
];

/** External dataset referenced content for the visualization-creation skill. */
export const fdsVisualizationReferencedContent: ReferencedContent[] = [
  fdsDatasetDiscoveryReference,
  fdsEsqlRecipesReference,
  fdsVisualizationOverridesReference,
];
