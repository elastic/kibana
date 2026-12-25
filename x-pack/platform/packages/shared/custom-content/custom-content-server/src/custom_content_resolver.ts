/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { MessageRole, type Message } from '@kbn/inference-common';
import type { ModelProvider } from '@kbn/agent-builder-server';
import type { IScopedClusterClient } from '@kbn/core-elasticsearch-server';
import type { Logger } from '@kbn/logging';
import { appendLimitToQuery, getNamedParams } from '@kbn/esql-utils';
import type { ESQLControlVariable } from '@kbn/esql-types';
import {
  CUSTOM_CONTENT_SCRIPT_PATTERN,
  CUSTOM_CONTENT_MAX_TEMPLATE_BYTES,
  CUSTOM_CONTENT_MIN_HEIGHT,
  CUSTOM_CONTENT_MAX_HEIGHT,
  stripMarkdownFences,
} from '@kbn/custom-content-common';
import { extractDeclaredHeight } from './extract_declared_height';
import { findTemplateProblem } from './find_template_problem';

const CSS_VARS_GUIDANCE = `Use these CSS custom properties — they resolve to the host application's real design tokens for both light and dark themes at render time. Use them for EVERY space, radius and font declaration and for every UI color — surfaces, text, borders, chrome and data marks. Never hardcode a pixel spacing value or a font stack, and never hardcode one of those colors, or the panel will look foreign next to the charts beside it. (Illustrations are the exception; see below.)
- Required body reset: body { margin: 0; padding: var(--cc-space-l); box-sizing: border-box; font-family: var(--cc-font-family); color: var(--cc-color-text); background: var(--cc-color-background); }
- Card/surface backgrounds: var(--cc-color-surface).
- Accent colors for UI emphasis: var(--cc-color-primary) (blue), var(--cc-color-accent) (teal), var(--cc-color-accent-2) (pink), var(--cc-color-warning) (yellow).
- Chart series colors: var(--cc-vis-0) through var(--cc-vis-9), in order. Use these for bars, lines, slices and any per-category color — they are the host's colorblind-safe visualization palette. Do NOT use the semantic accent colors above for data series; they are UI chrome and read heavy when used as data.
- Danger/error: var(--cc-color-danger). Border color: var(--cc-color-border).
- Spacing (margins, padding, gaps): var(--cc-space-xs) < var(--cc-space-s) < var(--cc-space-m) < var(--cc-space-l) < var(--cc-space-xl). Pick from this scale only — no arbitrary values like 10px or 1.25rem.
- Corner rounding: var(--cc-radius) for cards and containers, var(--cc-radius-s) for small elements like badges, pills and tags. Use one of these two rather than a literal value.
- Type scale: 0.75rem for secondary/label text, 0.875rem for body, 1.5rem or more for a headline KPI number. Use font-weight 600 for emphasis rather than a larger size.
- This applies to SVG charts too. In a chart, \`fill\`, \`stroke\`, \`stop-color\` and every other color attribute must be a token — var(--cc-vis-N) for data marks, var(--cc-color-*) for chrome like axes and gridlines. For example \`<path fill="var(--cc-vis-0)">\`. Charts are where hardcoded palettes creep in; there is no exception for a chart.
- Illustration is the one exception. The tokens above are the panel's UI vocabulary: surfaces, text, chrome, borders and data marks. They are not for pictures. When you are drawing a thing rather than charting it — an animal, a plant, a vehicle, a scene — pick colors that are plausible for the subject itself. Do NOT color an illustration from var(--cc-vis-N) or the accent tokens: those are a data palette, and an animal or object rendered in chart colors looks wrong. Literal colors are correct here, because a depicted thing looks the same in light and dark mode. The page background, all text, and any card behind the illustration still use tokens.
- Never re-declare \`background\` or \`color\` on \`body\`. The panel frame already sets both from the active theme, and overriding them makes the panel render dark in light mode (or the reverse) for every user.
- Motion durations: var(--cc-motion-fast), var(--cc-motion-normal), var(--cc-motion-slow), with var(--cc-ease) for easing. No arbitrary values like 1.6s or one-off cubic-bezier curves.`;

const HEIGHT_DECLARATION_GUIDANCE = `HEIGHT DECLARATION — the FIRST line of your output must be exactly:
<!-- cc-height: N -->
where N is the height in CSS pixels your content occupies. Anything after N is ignored, so append your arithmetic there.

The panel renders in a frame of exactly this height. It cannot measure itself and the host cannot measure it, so this number is the only sizing information anyone gets. Too small and the panel scrolls; too large and the content sits above a large empty gap, which looks broken. Aim to be accurate, not generous.

Add it up from the markup you actually wrote, top to bottom, and show the arithmetic after the number so every term corresponds to something you wrote:
- body padding: 32 (top and bottom together)
- a heading row: 60
- one row of KPI / status cards: 130 (a row, not a card — count rows as ceil(cards / columns))
- one compact table or list row: 30, plus 30 for a header row
- a section container (a card wrapping other content): 32 for its own padding
- a paragraph of text: 24 per line you expect it to wrap to
- a drawn chart or diagram: the height you actually gave it — this applies ONLY to something drawn at a fixed size, like an SVG with a set height or a CSS box with a height in pixels. A "bar chart" built by looping rows and drawing a coloured div per row is a TABLE: count it per row, not as a chart. Mis-classifying a row list as a chart is the most common way this number comes out far too large.

Count only the spacing you actually wrote between sections. Do not add slack "to be safe" — the gap under the content is as visible as a scrollbar.

Worked example — a heading plus four status cards in a two-column grid:
32 + 60 + (2 rows x 130) = 352, so emit \`<!-- cc-height: 352 = 32 + 60 + 2x130 -->\`.

Second example — a row of 4 KPI cards, then a 4-row bar list inside a card, then a footer line:
32 + 130 + (32 + 30 + 4x30) + 24 = 368.

Size for the data you were actually given. If the schema description or prompt says there are four items, size for four rows — do NOT pad for rows that might exist later. When a LIMIT in the query caps the rows, size for that limit. Between ${CUSTOM_CONTENT_MIN_HEIGHT} and ${CUSTOM_CONTENT_MAX_HEIGHT}.

Emit nothing before this comment — no markdown fence, no blank line.`;

const FRAME_FILL_GUIDANCE = `FRAME FILL — the dashboard layout decides the final size of the panel, so the frame can be taller than the height you declared. Wrap the whole template in one root container with \`min-height: 100%\`, \`display: flex\` and \`flex-direction: column\`, and let the main surface (the card, or the group of cards, that holds the content) grow with \`flex: 1\`. A card background then reaches the bottom of the frame instead of ending partway down it. Never give the root or the main surface a fixed height. The frame can also be shorter than you declared, so let the large elements give way: size big numbers, headings and the gaps between sections with \`clamp()\` and \`vh\` units (for example \`font-size: clamp(18px, 6vh, 36px)\`), so they shrink with the frame instead of being cut off. Keep body text and table rows at fixed sizes.`;

const SANDBOX_GUIDANCE = `ABSOLUTE, NON-NEGOTIABLE RULE: the template renders inside a sandboxed iframe with scripting disabled. ANY JavaScript you write — a <script> tag, an inline event handler (onclick, onmouseover, ...), or building any part of the markup at runtime via document.getElementById/innerHTML/addEventListener/JSON.parse/fetch — will NEVER RUN. It is completely dead code and will render as a BLANK PANEL.
- Write every element directly as static HTML/SVG — never assemble markup as a string in JavaScript and inject it via innerHTML.
- If the prompt asks for hover interactivity (e.g. tooltips), this IS possible with CSS :hover alone — do NOT reach for JavaScript. Use a nested element that is invisible by default (\`opacity: 0\`) and reveal it with a \`:hover\` rule.
- A panel that has a click-to-filter button has its form controls (<form>, <input>, <textarea>, <select>, <label>) removed at render time, so do not write them in such a panel: for an expandable section use <details> with a <summary>. Any other panel may use them, for example radio inputs with labels for CSS-only tabs.
- Links are only allowed to Dashboards and Discover, as <a href="/app/dashboards..."> or <a href="/app/discover..."> (for example /app/dashboards#/view/<id> or /app/discover). Never include a host, a protocol, or a base path. Any other href, including links to other apps and external URLs, is removed at render time, so do not write one. Use no other attribute on <a>.
- Do NOT load any external resources. No CDN scripts, no Google Fonts, no image URLs.
- Do NOT use <img> tags with an external \`src\` — the panel's CSP blocks all outbound network requests. For images, icons, or illustrations draw them with inline SVG, pure CSS shapes, or a Unicode emoji/symbol instead.
- For diagrams and progress indicators, use pure CSS or inline SVG.`;

const LIQUID_DATA_MODEL_GUIDANCE = `DATA MODEL available in the template:
- rows: array of row objects. Access a column with its EXACT name using bracket notation: row["exact column name"].
  Each column access resolves to an object: .value is the raw cell value, .pct is that column's value as a percentage (0–100) of its max across all rows (numeric columns only).
- max: object of column max values, also keyed by exact column name. e.g. max["total_revenue"]

LIQUID SYNTAX:
- Loop rows:     {% for row in rows %}...{% endfor %}
- Empty state:   {% if rows.size == 0 %}...{% endif %}
- Conditionals:  {% if row["revenue"].value >= 10000 %}...{% elsif row["revenue"].value >= 5000 %}...{% else %}...{% endif %}
- Output value:  {{ row["column name"].value }}
- Bar width:     <div style="width: {{ row["column name"].pct }}%; ..."></div>
- Filters:       {{ row["column name"].value | round: 2 }}
- Write values with {{ }}, which HTML-escapes them. The "raw" filter and the "echo" and "cycle" tags are rejected. For alternating rows use CSS (:nth-child).
- Always put an attribute value that comes from data in double quotes, as in data-cc-value="{{ row["host"].value }}". Escaping does not protect an unquoted value: it ends at its first space, so New York would be read as New.`;
import { sanitizeCellValue } from './sanitize_cell_value';

const SAMPLE_ROW_COUNT = 3;
// How much of a query's text the model is shown: the longest query a visualization attachment can
// hold. A panel on a dashboard can store far more, and every query is in the prompt, even for a
// restyle.
const MAX_QUERY_TEXT_LENGTH = 4096;
const DEFAULT_SAMPLE_TIME_RANGE = { from: 'now-5y', to: 'now' };

const getEsErrorReason = (error: unknown): string => {
  const reason = (error as { body?: { error?: { reason?: string } } })?.body?.error?.reason;
  return reason ?? (error instanceof Error ? error.message : String(error));
};

/**
 * Turns a failed schema sample into the message reported back to the caller.
 *
 * Sampling is the only source of the real column names, so a template generated after it fails is
 * built on invented columns no matter why it failed. Persisting that produces a panel that renders
 * broken with no explanation, which is worse than a reported failure the caller can retry — so
 * every cause fails, and the message distinguishes them so the agent does not act on the wrong one.
 *
 * ES|QL reports a missing index as `verification_exception` rather than a 404, so that type covers
 * both bad syntax and unknown indices.
 */
const describeSamplingFailure = (error: unknown): string => {
  const reason = getEsErrorReason(error);
  const type =
    error instanceof errors.ResponseError
      ? (error.body as { error?: { type?: string } } | undefined)?.error?.type
      : undefined;

  if (type === 'verification_exception' || type === 'parsing_exception') {
    return `ES|QL query is invalid: ${reason}. If you supplied the query, correct it or ask the user for a valid one; if it was generated, retry with a more specific description or an exact index.`;
  }
  if (type === 'security_exception') {
    return `No access to the index targeted by this ES|QL query: ${reason}. Use an index the current user can read.`;
  }
  return `Could not sample the ES|QL query schema: ${reason}. This is likely transient — retry the operation.`;
};

function formatSampleTable(columns: Array<{ name: string }>, rows: unknown[][]): string {
  const header = columns.map((c) => sanitizeCellValue(c.name)).join(' | ');
  const separator = columns.map(() => '---').join(' | ');
  const dataRows = rows.map((row) => row.map(sanitizeCellValue).join(' | ')).join('\n');
  return `${header}\n${separator}\n${dataRows}`;
}

const INTERACTION_GUIDANCE = `CLICK TO FILTER — add this ONLY when the request asks for it (for example "click a host to filter the dashboard"). Never add it on your own.
An element can filter the whole dashboard when it is clicked. Declare it with data attributes on a <button>, never on a <div>, a <span> or an <a>: only a button can be used with the keyboard, and an <a> loses the attributes:
  <button data-cc-action="filter" data-cc-field="host" data-cc-value="{{ row["host"].value }}">{{ row["host"].value }}</button>
- data-cc-action is always "filter".
- data-cc-field is the exact name of a column that a query returns, as the query names it: a field (\`BY host\`, or read as it is), a renamed one (\`BY h = host\`, RENAME), or one the query computes (an EVAL column, \`BY hour = DATE_TRUNC(1 hour, @timestamp)\`). Never a measure (COUNT, SUM, AVG, ...): its values are results, not something to filter by. When no column fits what the user wants to filter on, do not add a filter element.
- data-cc-value is the value of that same column in the same row, unformatted, written as {{ row["host"].value }}. Never type a value into the template. For a numeric column it must be a plain number.
- data-cc-op is "is" (the default) or "is_not" to exclude the value.
- One action per element, and nothing else is supported: no other action, attribute or value.
- Keep it honest and visible: the button's text is the value itself, as in the example (no "Filter by ..." wording, and no \`title\` that describes the action), with \`cursor: pointer\` and a hover state. Never make the whole panel, an empty element or a transparent one clickable.
- When refining a template, keep every existing data-cc-* element unless the user asks to remove it.`;

const MULTI_QUERY_DATA_MODEL_GUIDANCE = `MULTIPLE QUERIES — this panel has more than one ES|QL query:
- \`rows\` and \`max\` are the results of the FIRST query, exactly as above; they are the same as queries[0].
- The other queries are read by position: queries[1] is the second query, queries[2] the third, and so on. Each one has its own \`rows\` and \`max\`, in the same shape as above, e.g. {% for row in queries[1].rows %}...{% endfor %} and queries[1].max["column name"]. A column's .pct is relative to that query's own max.
- Every query has its own columns. Use each query for the data it returns and never look for one query's column in another.
- A query's rows can be empty on their own; give each section its own empty state where it makes sense.
- The panel can show the first query while the others load. queries[n].loading is true while query n has not returned yet. In every section that reads queries[n] (n ≥ 1), wrap only the part that shows its data as {% if queries[n].loading %}<div class="cc-skeleton" aria-hidden="true"><span></span><span></span></div>{% else %}...{% endif %}, and keep the section's heading and other fixed text outside it. Write one <span></span> per row the data shows (the query's LIMIT), or for a chart one per 30px of its height. The panel draws cc-skeleton itself as 30px rows, counted like table rows in the height, so add no CSS for it. Never gate the first query (rows, max, queries[0]) on loading.
- Keep every existing reference to queries[n] in a template you are refining, unless the user asks to remove it or the request says queries were removed or moved.`;

function colorSection(): string {
  return `VISUAL DESIGN — ${CSS_VARS_GUIDANCE}
- The panel sits on a dashboard beside Lens and Vega charts: same type scale, same spacing rhythm, same corner rounding.
- Borders on cards and containers are fine, but every border is var(--cc-color-border). A border is never tinted with a series or accent color to color-code a card. To show which category a card belongs to, color the data itself — the value, a bar, a dot, a small swatch — and leave the card's edge neutral.
- Do NOT put a border around the panel itself: the dashboard already frames it, and a second frame reads as doubled.
- Separating cards with a soft shadow instead of a border is fine and often reads better. No custom accent colors outside the tokens above.
- Default to no motion. Add an animation or transition only where it communicates something — a state change, a value updating — never as decoration, and never looping or infinite: the panel sits among still charts and one that never settles pulls the eye off the data.
- When you do animate, animate \`opacity\` and \`transform\` only. Animating width, height, margin or top/left shifts the elements around it and costs far more to render.`;
}

function buildSystemPromptStatic(): string {
  return `You are a custom content assistant embedded in a Kibana dashboard panel.

Your job is to generate a single self-contained HTML document that presents the user's data or answers their prompt in the most appropriate form.

OUTPUT RULES — follow these exactly:
- Output ONLY valid HTML. No markdown fences, no explanation, no commentary before or after.
- The HTML must be fully self-contained: all CSS inline in <style> tags.
${SANDBOX_GUIDANCE}

${HEIGHT_DECLARATION_GUIDANCE}

${FRAME_FILL_GUIDANCE}

${colorSection()}

CONTENT RULES:
- Pick the presentation format that best fits the data and the prompt. Prefer tables, lists, KPI cards, and status boards over charts.
- Fill the full panel width. Height should fit the content naturally.
- Do not add a title — the dashboard panel has its own title.
- For status indicators: use colored badges/pills with CSS background-color.`;
}

function buildSystemPromptTemplate(hasAdditionalQueries: boolean): string {
  return `You are a data visualization assistant embedded in a Kibana dashboard panel.

Generate a reusable HTML template using Liquid template syntax. The template is filled with real ES|QL query results at render time — do NOT embed literal data values.

${LIQUID_DATA_MODEL_GUIDANCE}${hasAdditionalQueries ? `\n\n${MULTI_QUERY_DATA_MODEL_GUIDANCE}` : ''}

${INTERACTION_GUIDANCE}

OUTPUT RULES:
- Output ONLY the HTML template. No markdown fences, no explanation.
- All CSS inline in <style> tags.
${SANDBOX_GUIDANCE}

${HEIGHT_DECLARATION_GUIDANCE}
- Aggregation/grouping/sorting cannot happen in the template — it only receives \`rows\` and \`max\` as given. If the data needs grouping that isn't already reflected in \`rows\`, that has to happen upstream in the ES|QL query (STATS ... BY ...).
- For charts use pure CSS or inline SVG.

${FRAME_FILL_GUIDANCE}

${colorSection()}

CONTENT RULES:
- Pick the best visualization for the schema and prompt. Full panel width; height fits content naturally. No title.
- Status board example:
  {% for row in rows %}
  <div class="card {% if row["revenue"].value >= 10000 %}card-green{% elsif row["revenue"].value >= 5000 %}card-yellow{% else %}card-red{% endif %}">
    <span>{{ row["category"].value }}</span><span>{{ row["revenue"].value }}</span>
  </div>
  {% endfor %}`;
}

export interface CustomContentTemplateResolverDeps {
  modelProvider: ModelProvider;
  esClient: IScopedClusterClient;
  logger: Logger;
}

export interface ResolvedCustomContentTemplate {
  template: string;
  /** Height in CSS pixels the model estimated the content needs. Always within bounds. */
  height: number;
}

/** Generates a custom content template, or refines `existingTemplate` when one is given. */
export type CustomContentTemplateResolver = (params: {
  prompt: string;
  /**
   * All the panel's queries, in the order its template reads them: the first is `rows`, the others
   * `queries[1]`, `queries[2]`, ... A panel with none gets a static template.
   */
  esqlQueries?: readonly string[];
  /**
   * Which of the queries are new or changing, by position. Only those are run, to give the model
   * their real columns and sample rows; a query that is not changing is described by the template
   * that already reads it, and the model is given its text only.
   */
  changedQueries?: readonly boolean[];
  /** Positions the stored queries had before this edit removed them. */
  removedQueries?: readonly number[];
  /** Stored queries that moved to another position because an earlier one was removed. */
  movedQueries?: ReadonlyArray<{ from: number; to: number }>;
  existingTemplate?: string;
  /** The values of the dashboard controls a query may refer to (`?name`), bound when it is sampled. */
  esqlVariables?: ESQLControlVariable[];
  /** The range a query is sampled over (`?_tstart` / `?_tend`); five years when absent. */
  timeRange?: { from: string; to: string };
}) => Promise<ResolvedCustomContentTemplate>;

interface SampledData {
  columns: Array<{ name: string; type: string }>;
  values: unknown[][];
}

/** What the template calls a query's rows: `rows` for the first, `queries[n]` for the others. */
const queryName = (position: number): string => (position === 0 ? 'rows' : `queries[${position}]`);

/** How a template names a query, for a note about it. */
const queryLabel = (position: number): string =>
  position === 0 ? '`rows` / `max`' : `\`queries[${position}]\``;

/** Every form a template can read a query by: `rows` / `max` are the first query, as is `queries[0]`. */
const queryReads = (position: number): string =>
  position === 0
    ? '`rows`, `max` or `queries[0]`'
    : `\`queries[${position}]\` (and its \`.rows\` and \`.max\`)`;

const STATIC_PANEL_NOTE = `STATIC PANEL — this panel has no ES|QL query, so its template is shown as plain HTML: Liquid is not rendered, and any {{ }} or {% %} tag would appear on the panel as raw text. If the current template still reads data, rewrite it as static HTML: remove every Liquid tag and everything that reads rows, max or queries (loops, values, empty states), and keep the titles, labels, layout and design.`;

/**
 * Tells the model which queries are gone and how the references to the others change, all in the
 * names of the current template, since a freed name can be taken by another query.
 */
const describeQueryRemoval = (
  removed: readonly number[],
  moved: ReadonlyArray<{ from: number; to: number }>,
  queryCount: number
): string =>
  [
    'QUERIES REMOVED — the queries of this panel changed. The names below are the ones the CURRENT template uses: apply every change at once, as one rewrite of the current template.',
    ...removed.map(
      (position) =>
        `- The query read as ${queryReads(position)} was removed: delete the parts that show it (its loops, values and empty states).`
    ),
    ...moved.map(
      ({ from, to }) =>
        `- The query read as ${queryReads(from)} is now read as ${queryLabel(to)}: rename those references.`
    ),
    ...removed
      .filter((position) => position < queryCount && !moved.some(({ to }) => to === position))
      .map(
        (position) =>
          `- After this edit ${queryLabel(position)} is a new or changed query, described in this request, not the removed one.`
      ),
    'Keep the rest of the layout and design.',
  ].join('\n');

/** A query's columns, and a few of its rows. */
function describeData({ columns, values }: SampledData): string {
  const schemaLines = columns
    .map((c) => `  - ${sanitizeCellValue(c.name)} (${sanitizeCellValue(c.type)})`)
    .join('\n');
  const sampleSection =
    values.length > 0
      ? `\n\nSample rows:\n${formatSampleTable(columns, values)}`
      : '\n\nNote: no rows available for the current time range.';
  return `Data schema:\n${schemaLines}${sampleSection}`;
}

/** The text of a query, as long as the model is shown it. */
const truncateQuery = (query: string): string =>
  query.length > MAX_QUERY_TEXT_LENGTH
    ? `${query.slice(0, MAX_QUERY_TEXT_LENGTH)}… (truncated)`
    : query;

/** A query after the first: its text always, and its data when it is new or changing. */
function describeOtherQuery(query: string, position: number, data: SampledData | undefined) {
  const name = queryName(position);
  const text = truncateQuery(query);
  const header = `${name} — the template reads this query's rows as ${name}.rows${
    data ? '' : ' (not changing)'
  }:\n\`\`\`esql\n${text}\n\`\`\``;
  return data && data.columns.length > 0 ? `${header}\n${describeData(data)}` : header;
}

export const createCustomContentTemplateResolver = ({
  modelProvider,
  esClient,
  logger,
}: CustomContentTemplateResolverDeps): CustomContentTemplateResolver => {
  return async ({
    prompt,
    esqlQueries = [],
    changedQueries = [],
    removedQueries = [],
    movedQueries = [],
    existingTemplate,
    esqlVariables,
    timeRange = DEFAULT_SAMPLE_TIME_RANGE,
  }) => {
    const [esqlQuery, ...additionalEsqlQueries] = esqlQueries;

    const sampleQuery = async (query: string, position: number): Promise<SampledData> => {
      try {
        const sampledQuery = appendLimitToQuery(query, SAMPLE_ROW_COUNT);
        const params = getNamedParams(sampledQuery, timeRange, esqlVariables);
        const result = await esClient.asCurrentUser.esql.query({
          query: sampledQuery,
          ...(params.length ? { params } : {}),
        });
        return {
          columns: (result.columns ?? []) as Array<{ name: string; type: string }>,
          values: (result.values ?? []) as unknown[][],
        };
      } catch (err) {
        logger.warn(`custom_content template resolver: ES|QL sample fetch failed — ${err}`);
        const message = describeSamplingFailure(err);
        // The message of a single-query panel is left as it is.
        throw new Error(
          esqlQueries.length > 1
            ? `Query ${position + 1} (${queryName(position)}): ${message}`
            : message
        );
      }
    };

    // Only the queries that are new or changing are run, all at once.
    const sampled = await Promise.all(
      esqlQueries.map((query, position) =>
        query && changedQueries[position] ? sampleQuery(query, position) : undefined
      )
    );

    const systemPrompt = esqlQuery
      ? buildSystemPromptTemplate(additionalEsqlQueries.length > 0)
      : buildSystemPromptStatic();

    // What the model is told about the queries after the first: their text, and their data when they are changing.
    const otherQueriesSection = additionalEsqlQueries
      .map((query, index) => describeOtherQuery(query, index + 1, sampled[index + 1]))
      .join('\n\n');

    let userContent: string;
    const sampledFirst = sampled[0];
    if (sampledFirst) {
      const promptPrefix = prompt ? `${prompt}\n\n` : '';
      const { columns } = sampledFirst;
      let schemaSection: string;
      if (columns.length > 0) {
        // The text comes with the schema: a column that is a field of the index and one that is
        // computed can look the same in a schema, and only the query tells them apart.
        schemaSection = `ES|QL query:\n\`\`\`esql\n${truncateQuery(
          esqlQuery
        )}\n\`\`\`\n\n${describeData(
          sampledFirst
        )}\n\nGenerate an HTML template that accesses each column via bracket notation using its exact name, e.g. row["${sanitizeCellValue(
          columns[0].name
        )}"].value.`;
      } else {
        schemaSection =
          'Note: schema unavailable. Generate a suitable template for this ES|QL query.';
      }
      const withOtherQueries = otherQueriesSection
        ? `${schemaSection}\n\n${otherQueriesSection}`
        : schemaSection;

      if (existingTemplate) {
        userContent = `${promptPrefix}Current template:\n${existingTemplate}\n\n${withOtherQueries}\n\nUpdate the template above to reflect the changes. Preserve the overall layout, design, and color choices — only change what is necessary.`;
      } else {
        userContent = `${promptPrefix}${withOtherQueries}`;
      }
    } else if (existingTemplate) {
      const withOtherQueries = otherQueriesSection ? `${otherQueriesSection}\n\n` : '';
      const instructions = prompt
        ? `Update instructions: ${prompt}\n\n`
        : changedQueries.some(Boolean)
          ? 'Update the template to use the changed queries described above.\n\n'
          : '';
      userContent = `Current template:\n${existingTemplate}\n\n${withOtherQueries}${instructions}Preserve the overall layout, design, and color choices — only change what is necessary.`;
    } else {
      userContent = otherQueriesSection ? `${prompt}\n\n${otherQueriesSection}` : prompt;
    }

    // A template that read data must be told what happened to it, or it keeps reading it.
    const changeNote = !existingTemplate
      ? undefined
      : !esqlQuery
        ? STATIC_PANEL_NOTE
        : removedQueries.length > 0
          ? describeQueryRemoval(removedQueries, movedQueries, esqlQueries.length)
          : undefined;
    if (changeNote) {
      userContent = `${changeNote}\n\n${userContent}`;
    }

    const { inferenceClient } = await modelProvider.getDefaultModel();
    const messages: Message[] = [{ role: MessageRole.User, content: userContent }];
    const generate = async () => {
      const response = await inferenceClient.chatComplete({
        system: systemPrompt,
        messages,
        stream: false,
      });
      return {
        content: response.content,
        ...extractDeclaredHeight(stripMarkdownFences(response.content)),
      };
    };

    const templateChecks = {
      queryCount: esqlQueries.length,
      queriesRemoved: removedQueries.length > 0,
    };
    let generated = await generate();
    const problem = findTemplateProblem(generated.template, templateChecks);
    if (problem) {
      logger.warn(
        `custom_content template resolver: unusable template, retrying once — ${problem}`
      );
      messages.push(
        { role: MessageRole.Assistant, content: generated.content },
        {
          role: MessageRole.User,
          content: `That template cannot be used: ${problem}.\n\nReturn the complete corrected template.`,
        }
      );
      generated = await generate();
      const retryProblem = findTemplateProblem(generated.template, templateChecks);
      if (retryProblem) {
        throw new Error(`Generated template was rejected: ${retryProblem}.`);
      }
    }
    const { template, height } = generated;

    if (CUSTOM_CONTENT_SCRIPT_PATTERN.test(template)) {
      throw new Error('Generated template was rejected: contains a <script> tag.');
    }
    if (Buffer.byteLength(template, 'utf8') > CUSTOM_CONTENT_MAX_TEMPLATE_BYTES) {
      throw new Error(
        `Generated template was rejected: exceeds the ${CUSTOM_CONTENT_MAX_TEMPLATE_BYTES}-byte limit.`
      );
    }

    return { template, height };
  };
};
