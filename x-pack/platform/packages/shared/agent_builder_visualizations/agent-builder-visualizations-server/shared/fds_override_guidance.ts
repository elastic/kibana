/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The relative path used for all FDS referenced content entries. */
const FDS_RELATIVE_PATH = './fds';

/**
 * Builds the agent-visible (absolute VFS) path for an FDS referenced content
 * file, given the consuming skill's `basePath` and `name`.
 *
 * Formula mirrors `getSkillReferencedContentAbsolutePath` from the skills
 * volume utilities — `/skills/<basePath minus "skills/" prefix>/<skillName>/<relativePath>/<name>.md`.
 */
const fdsRefPath = (basePath: string, skillName: string, refName: string): string => {
  const stripped = basePath.startsWith('skills/') ? basePath.slice('skills/'.length) : basePath;
  const relDir = FDS_RELATIVE_PATH.replace(/^\.\//, '');
  return `/skills/${stripped}/${skillName}/${relDir}/${refName}.md`;
};

interface FdsGuidanceOpts {
  /** The skill's `basePath`, e.g. `'skills/platform/dashboard'`. */
  basePath: string;
  /** The skill's `name` (also its directory name), e.g. `'dashboards'`. */
  skillName: string;
}

/**
 * Inline FDS detection and override guidance shared by dashboards and
 * visualization-creation skills. Always present in the skill body so the
 * agent sees it on every request; the instructions are dormant unless the
 * agent detects FDS datasets from `list_indices`.
 *
 * Returns a string because the VFS paths for `read_file` depend on the
 * consuming skill's `basePath` and `name`.
 */
export const getFdsDetectionGuidance = ({ basePath, skillName }: FdsGuidanceOpts): string => {
  const discoveryPath = fdsRefPath(basePath, skillName, 'fds-dataset-discovery');
  const recipesPath = fdsRefPath(basePath, skillName, 'fds-esql-recipes');

  return `## ES|QL Data Federation (FDS) datasets

When \`platform.core.list_indices\` returns \`datasets\` entries (not just indices), those are **FDS datasets** backed by files in object storage (Parquet, NDJSON, CSV, or TSV). FDS datasets use \`FROM <dataset>\`, not an Elasticsearch index.

**How to detect FDS:** the \`datasets\` array in the \`list_indices\` result contains entries with a \`name\` and a \`resource\` (a glob pattern pointing at files). If the user names a dataset or you see \`datasets\` entries, follow the FDS workflow.

**When FDS is detected:**

1. Call \`platform.core.product_documentation\` with query \`"ES|QL data federation file formats schema inference"\` to retrieve format-specific guidance (type casting, CSV null handling, schema resolution). If product docs are not installed, the discovery reference below covers the essentials.
2. Read \`${discoveryPath}\` with \`read_file\` and follow that workflow for dataset definition, sampling, column profiling, and input confirmation.
3. Read \`${recipesPath}\` with \`read_file\` before writing any ES|QL.
4. Write all ES|QL yourself. Do not call \`platform.core.generate_esql\` — it looks up an index and fails on FDS.
5. Do not call \`platform.core.get_index_mapping\` or \`platform.core.search\` on a dataset.
6. Always pass an absolute \`time_range\` based on the sample window that returned rows.
`;
};

/**
 * FDS overrides specific to the dashboards skill (generate_dashboard path).
 */
export const fdsDashboardOverrides = `### FDS overrides for dashboards

When the data is an FDS dataset, these rules override the default dashboard guidance:

- **Pass \`esql\` on every data panel.** Omitting it makes the generator look up an index and return "No resource found".
- **Do not add controls.** Controls read an index mapping; FDS has none.
- **Do not use \`renderer: "custom_content"\`.** Its resolver samples the query and times out on FDS.
- **Do not add a trendline on a single metric.** A KPI panel is one number (\`chartType: "metric"\`). In the panel \`query\`, say "metric only, no trendline". A trendline is a second time-series query against the files and runs on every dashboard open. Put the trend in its own \`xy\` time-series panel.
- **Set \`collapsed: true\` on detail sections** so their panels do not query object storage on dashboard open.
- **\`BUCKET()\` works on this path.** Time series are \`xy\` charts grouped with \`BUCKET(@timestamp, 100, ?_tstart, ?_tend)\`. Do not substitute \`DATE_TRUNC\`.
`;

/**
 * FDS overrides specific to the visualization-creation skill (create_visualization path).
 */
export const fdsVisualizationOverrides = `### FDS overrides for standalone charts

When the data is an FDS dataset, these rules override the default visualization guidance:

- **Still run the discovery workflow.** FDS has no index mapping. You must get the dataset definition, probe for data, run a \`LIMIT 20\` sample, and profile columns (steps 1-3 of the discovery reference) before writing ES|QL — even for a single chart. Skip step 5 (Plan panels); that applies only to dashboards. For a focused single-chart request, you may skip user confirmation (step 4) when the needed columns are obvious from the sample.
- **Always pass** \`index\` (the dataset name), \`target.esql\`, \`target.type: "vis"\`, \`target.chartType\`, and an absolute \`time_range\`.
- **Write \`target.esql\` yourself.** Do not omit it so the tool generates ES|QL — generation discovers an index and fails with "No resource found".
- **Do not use \`custom_content\`.** Its template resolver times out on FDS.
- **\`BUCKET()\` fails in \`create_visualization\`** — the column probe cannot resolve it. Use \`DATE_TRUNC(<interval>, @timestamp)\` with \`data_table\` for time series. Pick the interval from the window width (1 minute for 1h, 5 minutes for multi-hour, 1 hour for a day). Add \`LIMIT 1000\`.
- **Column probe uses \`?_tstart\`/\`?_tend\` bound to now-24h.** If no files exist in that window, the probe fails even when \`time_range\` points at real data. Always use \`?_tstart\`/\`?_tend\` first. If the call fails with "No resource found", retry once with \`TO_DATETIME\` literals.
`;
