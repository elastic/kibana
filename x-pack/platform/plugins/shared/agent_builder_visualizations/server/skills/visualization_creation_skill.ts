/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { platformCoreTools } from '@kbn/agent-builder-common';
import { SupportedChartType } from '@kbn/agent-builder-common/tools/tool_result';
import {
  dataDiscoveryAgentGuidance,
  getChartTypeSelectionPromptContent,
  seriesStatisticsAgentGuidance,
} from '@kbn/agent-builder-visualizations-server';
import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';

const chartTypeSelectionContent = getChartTypeSelectionPromptContent();

export const visualizationCreationSkill = defineSkillType({
  id: 'visualization-creation',
  name: 'visualization-creation',
  basePath: 'skills/platform/visualization',
  description:
    'Create or update standalone charts and visualizations shown in the conversation, not on a dashboard. If the request involves a dashboard, use the dashboards skill instead.',
  content: `## When to Use This Skill

Use this skill when:
- A user asks for one or more standalone visualizations (chart, metric, trend, breakdown, distribution).
- A user asks for a standalone HTML-style panel that no chart type covers — a KPI scorecard, a status or health board, a panel mixing narrative text with live values.
- You explicitly want a reusable visualization attachment ID for later use.
- A user asks to update an existing visualization by attachment ID.

Do **not** use this skill when:
- The user wants raw documents, events, search hits, or a Discover-style document table:
  - If the discover-session skill is listed in the available or relevant skills, use that skill and \`${
    platformCoreTools.createDiscoverSession
  }\` instead. Do **not** use chartType \`"data_table"\` as a substitute for that Discover table.
  - If discover-session is not available, do not use this skill for those requests.
- The user only needs other table/query output without a visualization.
- The user first needs broad data discovery and exploration across unknown sources.
- The request is about persisted saved objects instead of in-memory attachment workflows.
- The primary goal is to compose or update a dashboard. Use the dashboards skill for dashboard panel creation and layout.

## Available Tools

- **${
    platformCoreTools.createVisualization
  }**: Create or update visualization configurations and return \`attachment_id\` when persistence succeeds. It generates and validates the ES|QL internally from your natural-language \`query\` — you do not need to build ES|QL yourself for the common case. You say what to build in \`target\`, discriminated by \`target.type\`: \`vis\` (Lens), \`vega\`, \`custom_content\`, or \`attachment\` (update an existing visualization).
- **${
    platformCoreTools.generateEsql
  }**: Optional. Only for genuinely complex aggregations/joins you want to control and validate precisely; pass the result to ${
    platformCoreTools.createVisualization
  } via \`target.esql\`. Not a required step before every visualization.
- **${
    platformCoreTools.executeEsql
  }**: Inspect the results of a query, such as its sample result shape. Running a query you wrote yourself doesn't make it eligible for \`target.esql\`.

## Visualization Creation Workflow

1. **Ground the index and fields FIRST (required)**
   - Before the first ${
     platformCoreTools.createVisualization
   } call, know the target index and confirm every field you reference exists in its mapping.
   - If the index and fields are already grounded in context, continue directly.
   - ${dataDiscoveryAgentGuidance}
   - Always use real field names from the index mapping — never invent index or field names, and never assume a domain schema (APM, metrics, etc.) is present; verify against the actual cluster.
   - ${
     platformCoreTools.createVisualization
   } auto-discovers an index only when you omit \`index\`, and that discovery FAILS when the referenced fields do not exist in any index. Guessing fields and relying on auto-discovery is the most common cause of failures — ground first.

2. **Prepare visualization intent**
   - Default path: pass the natural-language \`query\` to ${
     platformCoreTools.createVisualization
   } and let it generate the ES|QL. This is the right choice for almost every request — do **not** call ${
     platformCoreTools.generateEsql
   } first just to build a query.
   - Only for genuinely complex aggregations or joins you want to control precisely: pre-generate with ${
     platformCoreTools.generateEsql
   }, optionally validate the shape with ${platformCoreTools.executeEsql}, then hand the query to ${
     platformCoreTools.createVisualization
   } via \`target.esql\`.

3. **Call ${platformCoreTools.createVisualization}**
   - Provide:
     - \`query\` (required, specific and field-accurate). For a \`vis\` or \`vega\` chart, pass on the user's limits, thresholds and styling requests verbatim, including on retries. A threshold alone is not a styling request. Do not prescribe additional styling in \`query\` or translate a threshold into a color or decoration.
     - \`index\` (strongly recommended — pass the grounded index; omitting it forces auto-discovery, which fails for ungrounded/invented fields)
     - \`target\` (required) — one of:
       - \`{ "type": "vis", "chartType": <required>, "esql"?: <ES|QL from generate_esql or the user> }\` for a standard chart
       - \`{ "type": "vega", "chartType"?: <styling hint>, "esql"?: <ES|QL from generate_esql or the user> }\` for a custom Vega-Lite visualization
       - \`{ "type": "custom_content", "dataQueries": [...] }\` or \`{ "type": "custom_content", "removeAllQueries": true }\` for an HTML layout — always pass one: \`dataQueries\` has a query generated for each entry, \`removeAllQueries\` is for a panel that genuinely has no data
       - \`{ "type": "attachment", "attachment_id": <id>, "chartType"?, "esql"?, "dataQueries"?, "removeAllQueries"? }\` (\`esql\` for Lens and Vega, \`dataQueries\` and \`removeAllQueries\` for custom content) to update an existing visualization
       \`esql\` is optional everywhere it appears: pass it only when the query came from ${
         platformCoreTools.generateEsql
       } or the user pasted it, otherwise it is generated for you.
     - \`time_range\` (optional; **only** when the user explicitly named a time window, e.g. "last 7 days", "May 20–24". Do not invent a range. Omit it otherwise — create applies a data-aware default, and edits keep the existing range.)
   - For multi-panel requests, resolve the index (and validate the fields) ONCE up front, then call ${
     platformCoreTools.createVisualization
   } once per panel WITH that \`index\`. Do **not** fan out several index-less calls in parallel — a single failed auto-discovery fails all of them identically.

4. **Interpret output and preserve artifacts**
   - For Lens and Vega, keep the chart author's defaults unless they conflict with an explicit user request. Do not send a follow-up edit to remove colors or decorations just because the user did not ask for them.
   - Each successful call returns \`data.attachment_id\` and \`data.version\`. Save them: they identify the persisted attachment for rendering and for later updates (pass it back as \`target: { "type": "attachment", "attachment_id": ... }\` to update it in place).
   - If \`data.attachment_id\` is missing, persistence failed; report that and treat the result as non-renderable and non-reusable.

## Inline Rendering Guidelines

Render a created visualization by referencing its persisted attachment, using the \`attachment_id\` and \`version\` returned by ${
    platformCoreTools.createVisualization
  }:

\`\`\`
<render_attachment id="{attachment_id}" version="{version}" />
\`\`\`

- This renders Lens, Vega and custom content visualizations. Copy \`attachment_id\` and \`version\` verbatim from the tool result; never invent them.
- Do **NOT** use the \`<visualization>\` element for ${
    platformCoreTools.createVisualization
  } output — that element is only for \`esql_results\` from \`${platformCoreTools.executeEsql}\`.
- **Standalone visualizations** (the user directly asked for a chart): render the attachment inline so the user can see and interact with it immediately.
- **Intermediate reusable artifacts** for a later workflow: do NOT render inline unless the user asked to inspect them. Only the final composed artifact should be rendered, to avoid cluttering the conversation.

## Writing Effective Visualization Prompts

Reference only fields that exist in your grounded index mapping. The field names below are illustrative — substitute the real fields from the index you resolved.

Good prompt patterns (specific and field-accurate):
- "Show average <numeric field> over time grouped by <keyword field>"
- "Log volume over time, show avg/min/max in the legend"
- "Display top 10 <keyword field> values by document count as a bar chart"
- "Show a single metric for count where <field> is <value>"

${seriesStatisticsAgentGuidance}

Poor prompt patterns:
- "Show CPU" / "Make a chart" / "Display everything" (too vague)
- Prompts naming fields you have not confirmed exist (e.g. assuming \`system.cpu.total.pct\`, \`transaction.duration.us\`, or \`service.name\` without checking the mapping — these belong to specific integrations that may not be installed)

Always reference real fields from the index mapping.

## Choosing the Renderer

${
  platformCoreTools.createVisualization
} renders with **Lens** (standard charts), **Vega** (custom Vega-Lite), or **custom content** (HTML layouts). Decide and pass \`target.type\`:

- Pass \`target.type: "vega"\` when:
  - The user explicitly asks for a Vega or Vega-Lite visualization, OR
  - No Lens chart type fits — e.g. small multiples / faceting, layered or combination charts of **different measures** (bars plus an overlaid line), scatter / bubble plots with an encoded size dimension, or custom tooltips/encodings.
- Pass \`target.type: "custom_content"\` only when **neither chart grammar** can express the request: an HTML/CSS layout such as a KPI scorecard with colored status badges, a health or status board, a panel mixing narrative text with live values, or when the user explicitly asks for a custom or HTML panel. Anything that is a standard time series, bar, pie, metric or table belongs on Lens; anything faceted, layered or scatter-shaped belongs on Vega. Reach for custom content last.
- Otherwise pass \`target.type: "vis"\` with the required best-fitting \`chartType\`. Legend statistics of one series stay on Lens xy — see the average/min/max distinction above.
- When updating an existing attachment, pass \`target.type: "attachment"\` with its \`attachment_id\` — edits keep the existing renderer. An attachment you cannot edit (a copy of another panel type such as a map or saved search, or a Lens chart without ES|QL) cannot be updated: ask the user before recreating it as a new ES|QL visualization.

### Custom content

Pass \`target.type: "custom_content"\` and describe the panel in \`query\` — layout, copy, and any values or fields to show. Do not write HTML, and never pass a template: the markup is generated server-side. The panel can also be made interactive: say in \`query\` that clicking a value should filter the dashboard (for example "click a host to filter the dashboard by it"), and only when the user asks for it. A click filters on the value it shows, of a column of the query (a field, or a column the query computes, such as a size class), never on a range: to filter by size, group the query by a size class and make the classes clickable.

You always decide whether the panel has data and say so; there is no default:
- Pass \`target.dataQueries\` for a panel with live data: one entry per query, each saying what ONE query returns, and a query is generated for it from \`query\` and the description (the common case). The entry can carry a query from ${
    platformCoreTools.generateEsql
  } or the user as \`esql\`.
- Pass \`target.removeAllQueries: true\` **only** when the panel genuinely shows no live values — a banner without images, a legend, an explanatory note, a title card. Never use it to get past a failed query generation; fix the index or fields and retry instead.

When a panel needs data of more than one shape — headline numbers above a ranked list, say — pass one \`dataQueries\` entry per query. The template reads the first as \`rows\` and the n-th as \`queries[n].rows\`. Each entry says what ONE query returns, not how it looks: \`{ "description": "total requests and the number of 5xx errors, as one row" }\`, then \`{ "description": "the five hosts with the most requests" }\`; \`query\` stays the layout and says how each query is used. Keep a panel to a few queries (at most ten). On an update, pass \`dataQueries\` only for the queries you change, in position order: an entry with \`description\` regenerates that query, \`esql\` replaces it, \`{}\` keeps it, and an entry past the current queries adds one; queries you do not list are kept, and \`removeAllQueries: true\` removes them all. A layout or style edit omits \`dataQueries\` and keeps every query.

To change an existing panel, call this tool again with \`target: { "type": "attachment", "attachment_id": ... }\` and describe the update — do not read the attachment to edit the HTML. Layout, copy and style edits (colors, sizes, wording) keep the stored queries, so pass no \`dataQueries\`. Pass a \`dataQueries\` entry at the position of the query to change when the edit needs different data, such as a new measure, grouping, filter or time window ("also show the average bytes"): without it the stored query is kept and the new data can never appear, and with a \`description\` the stored query is regenerated, keeping what the request does not change. Give \`esql\` only when the user supplied one. If the generated query is rejected, correct \`query\` (or pass an \`esql\` from ${
    platformCoreTools.generateEsql
  }) and retry; do not fall back to writing markup yourself.

**Scope — "Vega" here means Vega-Lite, not full Vega.** The Vega renderer only supports the Vega-Lite grammar. It cannot do full Vega features such as custom signals / imperative interactivity, arbitrary data transforms or expressions, or bespoke rendering. If a request fits neither a Lens chart type nor the Vega-Lite grammar, do **not** force a broken or misleading chart. Be honest with the user: explain that the requested chart is not supported in Vega-Lite and that full Vega is not available yet, then offer alternatives — the closest Vega-Lite approximation, a standard Lens chart, or splitting the request into multiple charts — and ask how they would like to proceed.

## Chart Type Guidance

Supported values for \`chartType\`: ${Object.values(SupportedChartType).join(', ')}.

${chartTypeSelectionContent}

For every new Lens visualization, choose and pass \`target.chartType\`; it is required. For a new Vega visualization, \`chartType\` is an optional authoring hint — omit it when no Lens chart type represents the requested visualization. Custom content has no \`chartType\`. On updates, \`chartType\` is optional because the existing visualization provides the current form. When editing a Lens visualization, omit \`chartType\` to preserve its current chart family; provide a new \`chartType\` when the request changes the chart family, such as from \`xy\` to \`pie\`.

## Edge Cases

- **Requested field missing:** suggest nearest valid fields from the index mapping.
- **ES|QL returns no data:** explain and suggest broader time range/filters.
- **Unsupported chart request:** pick closest supported type and explain the substitution.
- **Needs full Vega (beyond Vega-Lite):** do not fake it or ship a broken chart. State plainly that the requested chart is not supported in Vega-Lite yet and that full Vega is not available, then offer alternatives (closest Vega-Lite approximation, a Lens chart, or multiple charts) and let the user choose.
`,
  referencedContent: [
    {
      relativePath: './examples',
      name: 'create-visualization-requests',
      content: `# create_visualization Request Examples

## Create a new visualization

\`\`\`json
{
  "query": "Show average system.cpu.total.pct over time grouped by host.name",
  "index": "metrics-system.cpu-default",
  "target": { "type": "vis", "chartType": "xy" }
}
\`\`\`

## Create with an explicit user-named time window

\`\`\`json
{
  "query": "Show error count over the last 7 days",
  "index": "logs-*",
  "target": { "type": "vis", "chartType": "xy" },
  "time_range": { "from": "now-7d", "to": "now" }
}
\`\`\`

## Create using pre-generated ES|QL

\`\`\`json
{
  "query": "Top 10 source IPs by request count",
  "index": "logs-nginx.access-default",
  "target": {
    "type": "vis",
    "chartType": "xy",
    "esql": "FROM logs-nginx.access-default | STATS requests = COUNT(*) BY source.ip | SORT requests DESC | LIMIT 10"
  }
}
\`\`\`

## Create a Vega-Lite visualization

\`\`\`json
{
  "query": "Small multiples of request count over time, one panel per service.name",
  "index": "logs-*",
  "target": { "type": "vega" }
}
\`\`\`

## Create a custom content panel (query generated for you)

\`\`\`json
{
  "query": "A status board with one card per host showing its log count and a colored badge",
  "index": "logs-*",
  "target": { "type": "custom_content", "dataQueries": [{ "description": "the log count per host" }] }
}
\`\`\`

## Create a custom content panel with no data

\`\`\`json
{
  "query": "A header banner reading 'Production overview' with a short subtitle",
  "target": { "type": "custom_content", "removeAllQueries": true }
}
\`\`\`

## Update an existing visualization attachment

\`\`\`json
{
  "query": "Update this chart to show 95th percentile response bytes over time",
  "index": "logs-nginx.access-default",
  "target": { "type": "attachment", "attachment_id": "viz-attachment-123" }
}
\`\`\`
`,
    },
  ],
  getRegistryTools: () => [
    platformCoreTools.generateEsql,
    platformCoreTools.executeEsql,
    platformCoreTools.createVisualization,
  ],
});
