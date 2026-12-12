/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Inline detection pointer for external datasets, shared by dashboards and visualization-creation skills. */
export const fdsInlineDetection = `## ES|QL Data Federation — external datasets

If \`list_indices\` returns **non-empty** \`datasets\` entries matching the chosen source, it is an external dataset. Read the \`fds-dataset-discovery\` reference before doing anything else and follow it. Then read the skill-specific overrides reference (\`fds-dashboard-overrides\` or \`fds-visualization-overrides\`) and the \`fds-esql-recipes\` reference. Do not call \`get_index_mapping\` or \`search\` on a dataset — they look up an index and fail. \`generate_esql\` resolves datasets and can be used normally.`;
