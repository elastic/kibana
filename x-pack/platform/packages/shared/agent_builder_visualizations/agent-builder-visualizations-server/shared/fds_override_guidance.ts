/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Inline FDS detection pointer shared by dashboards and visualization-creation skills. */
export const fdsInlineDetection = `## ES|QL Data Federation (FDS) datasets

If \`list_indices\` returns **non-empty** \`datasets\` entries matching the chosen source, it is an ES|QL Data Federation dataset. Read the \`fds-dataset-discovery\` reference before doing anything else and follow it. Then read the skill-specific overrides reference (\`fds-dashboard-overrides\` or \`fds-visualization-overrides\`) and the \`fds-esql-recipes\` reference. Write the ES|QL yourself; do not call \`generate_esql\` or \`get_index_mapping\` on a dataset.`;
