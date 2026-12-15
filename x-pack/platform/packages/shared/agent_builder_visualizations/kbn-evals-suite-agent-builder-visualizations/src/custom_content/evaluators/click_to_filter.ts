/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { load } from 'cheerio';
import type { EvaluationResult } from '@kbn/evals';
import { CUSTOM_CONTENT_LIQUID_OPTIONS } from '@kbn/custom-content-common';
import { createSafeLiquidEngine } from '@kbn/liquid-engine';
import type { EsqlQueryResult, EsqlQueryRunner } from '../../evaluators/esql_query_runner';
import { skippedResult } from '../../evaluator_utils';
import { getQueries, type CustomContentTaskOutput } from '../custom_content_output';
import type { CustomContentEvaluator } from '../types';
import { normalizeQuery } from './query_contents';
import { readGroupings } from './query_grouping';

export const CUSTOM_CONTENT_CLICK_TO_FILTER_EVALUATOR_NAME = 'Custom Content Click To Filter';
export const CUSTOM_CONTENT_FILTER_BUTTON_LABEL_EVALUATOR_NAME =
  'Custom Content Filter Button Label';

// The longest value the panel's click reader accepts: `MAX_INTERACTION_VALUE_LENGTH` in the
// renderer.
const MAX_VALUE_LENGTH = 1024;

const liquid = createSafeLiquidEngine(CUSTOM_CONTENT_LIQUID_OPTIONS);

interface FilterButton {
  field?: string;
  value?: string;
  op?: string;
  /** What the button shows, without markup. */
  text: string;
}

interface RenderedPanel {
  html: string;
  results: EsqlQueryResult[];
}

/**
 * The panel's data model as far as reading values goes: `rows` and `queries`. The renderer also
 * computes `max` and each cell's `pct`, which are left empty here, so a template that hides its
 * buttons behind a condition on them can render differently.
 */
const fillTemplate = (template: string, results: EsqlQueryResult[]): string => {
  const queries = results.map(({ columns = [], values = [] }) => ({
    rows: values.map((row) =>
      Object.fromEntries(columns.map(({ name }, index) => [name, { value: row[index] }]))
    ),
    max: {},
  }));
  const [first = { rows: [], max: {} }] = queries;
  return liquid.parseAndRenderSync(template.trim(), { rows: first.rows, max: first.max, queries });
};

/** The stored panel rendered with the rows of its queries, or why it cannot be. */
const renderPanel = async (
  output: CustomContentTaskOutput,
  runQuery: EsqlQueryRunner
): Promise<RenderedPanel | EvaluationResult> => {
  const { template } = output.after ?? {};
  if (!template) {
    return { score: 0, label: 'no-panel', explanation: 'The agent stored no template.' };
  }
  try {
    const results = await Promise.all(getQueries(output.after).map((query) => runQuery(query)));
    return { html: fillTemplate(template, results), results };
  } catch (error) {
    return {
      score: 0,
      label: 'render-failed',
      explanation: `The panel could not be rendered with its data: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
};

const isRendered = (value: RenderedPanel | EvaluationResult): value is RenderedPanel =>
  'html' in value;

/** The enabled buttons of a rendered panel that ask for a filter, with what each one shows. */
export const readFilterButtons = (html: string): FilterButton[] => {
  const $ = load(html);
  // A disabled button does not act on a click in the panel either.
  return $('button[data-cc-action="filter"]:not([disabled])')
    .toArray()
    .map((element) => {
      const button = $(element);
      // Text the viewer does not see: an SVG title, a stylesheet, a script.
      const shown = button.clone();
      shown.find('title, style, script').remove();
      return {
        field: button.attr('data-cc-field'),
        value: button.attr('data-cc-value'),
        op: button.attr('data-cc-op'),
        text: shown.text().split(/\s+/).filter(Boolean).join(' '),
      };
    });
};

/** Whether the panel filters by the button's value: `is` (the default) and a value it accepts. */
const filtersByValue = ({ op, value }: FilterButton): boolean =>
  (op === undefined || op === 'is') &&
  value !== undefined &&
  value.length > 0 &&
  value.length <= MAX_VALUE_LENGTH;

/** The column a field of the request is returned as: the field itself, or its keyword sub-field. */
const isColumnOf = (column: string | undefined, field: string): boolean =>
  column !== undefined && (column === field || column === `${field}.keyword`);

/** The values a column holds in the rows of the queries, as the template prints them. */
const valuesOf = (results: EsqlQueryResult[], column: string): Set<string> =>
  new Set(
    results.flatMap(({ columns = [], values = [] }) => {
      const index = columns.findIndex(({ name }) => name === column);
      // A missing value prints nothing, and the panel ignores a button without one.
      return index < 0
        ? []
        : values.flatMap((row) =>
            row[index] === null || row[index] === undefined ? [] : [String(row[index])]
          );
    })
  );

const distinct = (values: Array<string | undefined>): string[] => [
  ...new Set(values.map((value) => value ?? '(none)')),
];

/** Scores whether the panel's buttons filter the dashboard as asked, and nothing otherwise. */
export const createClickToFilterEvaluator = ({
  runQuery,
}: {
  runQuery: EsqlQueryRunner;
}): CustomContentEvaluator => ({
  name: CUSTOM_CONTENT_CLICK_TO_FILTER_EVALUATOR_NAME,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const fields = expected?.filtersOn ?? [];
    if (expected?.noFilter === true) {
      // What acts on a click is decided by the template, before any data is filled in.
      const { template } = output.after ?? {};
      if (!template) {
        return skippedResult('The agent stored no template; Custom Content Data scores that.');
      }
      const found = load(template)('[data-cc-action]').length > 0;
      return {
        score: found ? 0 : 1,
        label: found ? 'unrequested-filter' : 'no-filter-added',
        explanation: found
          ? 'The template has an element that acts on a click, which was not asked for.'
          : 'The template has no element that acts on a click, as none was asked for.',
      };
    }
    if (fields.length === 0) {
      return skippedResult('No click to filter expected for this example.');
    }

    const rendered = await renderPanel(output, runQuery);
    if (!isRendered(rendered)) {
      return rendered;
    }
    const { html, results } = rendered;

    const buttons = readFilterButtons(html);
    if (buttons.length === 0) {
      return {
        score: 0,
        label: 'no-filter-button',
        explanation: 'The panel has no enabled button that asks for a filter.',
      };
    }

    const groupings = getQueries(output.after).flatMap((query) => {
      try {
        return readGroupings(query).map(normalizeQuery);
      } catch {
        return [];
      }
    });

    // Three checks per field: a button filters by a column of it, the column keeps its field name,
    // and the values come from the rows. A field without such a button fails all three.
    const problems: string[] = [];
    let passed = 0;
    for (const field of fields) {
      const ofField = buttons.filter(({ field: column }) => isColumnOf(column, field));
      const filtering = ofField.filter(filtersByValue);
      if (filtering.length === 0) {
        problems.push(
          ofField.length === 0
            ? `No filter button names a column of ${field} (found: ${distinct(
                buttons.map(({ field: named }) => named)
              ).join(', ')}).`
            : `The ${ofField[0].field} buttons do not filter by their value (data-cc-op: ${distinct(
                ofField.map(({ op }) => op ?? 'is')
              ).join(', ')}; the value must be 1 to ${MAX_VALUE_LENGTH} characters).`
        );
        continue;
      }
      passed += 1;

      const column = filtering[0].field ?? field;
      if (groupings.includes(normalizeQuery(column))) {
        passed += 1;
      } else {
        problems.push(
          `${column} is not grouped by under its own name in any query (an alias or a RENAME): the click then only filters when the new name happens to be a field of the index.`
        );
      }

      // Every value is one of the column's, and the buttons do not all carry one typed-in value
      // while the column has several.
      const known = valuesOf(results, column);
      const shown = new Set(filtering.map(({ value }) => value));
      if (
        filtering.every(({ value }) => value !== undefined && known.has(value)) &&
        shown.size >= Math.min(2, known.size)
      ) {
        passed += 1;
      } else {
        problems.push(
          `The values of the ${column} buttons are not read from the rows of that column.`
        );
      }
    }

    return {
      score: passed / (fields.length * 3),
      label: problems.length === 0 ? 'click-to-filter-works' : 'click-to-filter-broken',
      explanation:
        problems.length === 0
          ? 'Each expected field has a button that filters on a plain grouping column.'
          : problems.join(' '),
      metadata: { buttons, groupings },
    };
  },
});

/** Scores whether the filter buttons show their value, not the action ("Filter by …"). */
export const createFilterButtonLabelEvaluator = ({
  runQuery,
}: {
  runQuery: EsqlQueryRunner;
}): CustomContentEvaluator => ({
  name: CUSTOM_CONTENT_FILTER_BUTTON_LABEL_EVALUATOR_NAME,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    if (!expected?.filtersOn?.length) {
      return skippedResult('No click to filter expected for this example.');
    }
    const rendered = await renderPanel(output, runQuery);
    if (!isRendered(rendered)) {
      return skippedResult('The panel could not be rendered; Click To Filter scores that.');
    }
    const buttons = readFilterButtons(rendered.html);
    if (buttons.length === 0) {
      return skippedResult('The panel has no filter button; Click To Filter scores that.');
    }

    // Only what the button shows counts, without the value itself: a `title` that repeats a long
    // value is fine, and so is a value that contains "filter", in any case.
    const described = buttons.filter(({ text, value }) => {
      const shown = text.toLowerCase();
      return (value ? shown.split(value.toLowerCase()).join(' ') : shown).includes('filter');
    });
    return {
      score: (buttons.length - described.length) / buttons.length,
      label: described.length === 0 ? 'shows-values' : 'describes-action',
      explanation:
        described.length === 0
          ? 'Every filter button shows the value it filters on.'
          : `Filter buttons describe the action: ${described
              .slice(0, 3)
              .map(({ text }) => `"${text}"`)
              .join(', ')}.`,
    };
  },
});
