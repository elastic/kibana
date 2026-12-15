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

const liquid = createSafeLiquidEngine(CUSTOM_CONTENT_LIQUID_OPTIONS);

interface FilterButton {
  field?: string;
  value?: string;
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

/** The buttons of the rendered panel that ask for a filter, as the renderer reads them. */
export const readFilterButtons = (html: string): FilterButton[] => {
  const $ = load(html);
  return $('button[data-cc-action="filter"]')
    .toArray()
    .map((element) => {
      const button = $(element);
      return {
        field: button.attr('data-cc-field'),
        value: button.attr('data-cc-value'),
        text: button.text().split(/\s+/).filter(Boolean).join(' '),
      };
    });
};

const hasAnyAction = (html: string): boolean => load(html)('[data-cc-action]').length > 0;

/** The column a field of the request is returned as: the field itself, or its keyword sub-field. */
const isColumnOf = (column: string | undefined, field: string): boolean =>
  column !== undefined && (column === field || column === `${field}.keyword`);

/** The values a column holds in the rows of the queries, as the template prints them. */
const valuesOf = (results: EsqlQueryResult[], column: string): Set<string> =>
  new Set(
    results.flatMap(({ columns = [], values = [] }) => {
      const index = columns.findIndex(({ name }) => name === column);
      return index < 0 ? [] : values.map((row) => String(row[index]));
    })
  );

/**
 * A panel asked to filter on click does it. The panel is rendered with the rows of its queries, and
 * for each expected field a button asks for a filter on a column that a query groups by as it is (an
 * alias or a rename makes the click do nothing), with values read from that column's rows. A field
 * read as it is without a `STATS`, which the product also accepts, is not recognised: every example
 * groups. A panel that was not asked for it has no element that acts on a click.
 */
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
    const mustHaveNone = expected?.noFilter === true;
    if (fields.length === 0 && !mustHaveNone) {
      return skippedResult('No click to filter expected for this example.');
    }

    const rendered = await renderPanel(output, runQuery);
    if (!isRendered(rendered)) {
      return rendered;
    }
    const { html, results } = rendered;

    if (mustHaveNone) {
      const found = hasAnyAction(html);
      return {
        score: found ? 0 : 1,
        label: found ? 'unrequested-filter' : 'no-filter-added',
        explanation: found
          ? 'The panel has an element that acts on a click, which was not asked for.'
          : 'The panel has no element that acts on a click, as none was asked for.',
      };
    }

    const buttons = readFilterButtons(html);
    if (buttons.length === 0) {
      return {
        score: 0,
        label: 'no-filter-button',
        explanation: 'The panel has no button that asks for a filter.',
      };
    }

    const groupings = getQueries(output.after).flatMap((query) => {
      try {
        return readGroupings(query).map(normalizeQuery);
      } catch {
        return [];
      }
    });

    const problems: string[] = [];
    let passed = 0;
    const check = (condition: boolean, problem: string) => {
      if (condition) {
        passed += 1;
      } else {
        problems.push(problem);
      }
    };

    for (const field of fields) {
      const ofField = buttons.filter(({ field: column }) => isColumnOf(column, field));
      const column = ofField[0]?.field;
      check(
        column !== undefined,
        `No filter button names a column of ${field} (found: ${buttons
          .map(({ field: named }) => named ?? '(none)')
          .join(', ')}).`
      );
      check(
        column !== undefined && groupings.includes(normalizeQuery(column)),
        `${column ?? field} is not a grouping column of a query as it is: an alias or a rename means the click does nothing.`
      );
      // Read from the rows: every value is one of the column's, and the buttons do not all carry one
      // value that was typed in while the column has several.
      const known = column === undefined ? new Set<string>() : valuesOf(results, column);
      const shown = new Set(ofField.map(({ value }) => value));
      check(
        ofField.length > 0 &&
          ofField.every(({ value }) => value !== undefined && known.has(value)) &&
          shown.size >= Math.min(2, known.size),
        `The values of the ${column ?? field} buttons are not read from the rows of that column.`
      );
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

/**
 * The filter buttons show the value they filter on, not a description of the action such as
 * "Filter by artifacts.elastic.co". Only what the button shows counts: a `title` that repeats the
 * value is a good way to show a long one, and a value that starts with "filter" is still a value.
 * Scored apart from Click To Filter, which says whether the click works.
 */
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

    const described = buttons.filter(({ text, value }) =>
      (value ? text.split(value).join(' ') : text).toLowerCase().includes('filter')
    );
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
