/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { load } from 'cheerio';
import type { EvaluationResult } from '@kbn/evals';
import { fillTemplateDatasets } from '@kbn/custom-content-renderer';
import { buildRenameSourceFieldMap, getQuerySummary, resolveSourceField } from '@kbn/esql-utils';
import type { EsqlQueryResult, EsqlQueryRunner } from '../../evaluators/esql_query_runner';
import { skippedResult } from '../../evaluator_utils';
import { getQueries, type CustomContentTaskOutput } from '../custom_content_output';
import type { CustomContentEvaluator } from '../types';

export const CUSTOM_CONTENT_CLICK_TO_FILTER_EVALUATOR_NAME = 'Custom Content Click To Filter';
export const CUSTOM_CONTENT_FILTER_BUTTON_LABEL_EVALUATOR_NAME =
  'Custom Content Filter Button Label';

// The longest value the panel's click reader accepts: `MAX_INTERACTION_VALUE_LENGTH` in the
// renderer.
const MAX_VALUE_LENGTH = 1024;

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

/** The stored panel rendered as the panel renders it, with the rows of its queries, or why not. */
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
    const html = await fillTemplateDatasets(
      template,
      results.map(({ columns = [], values = [] }) => ({ columns, rows: values }))
    );
    return { html, results };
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

/** What a column is in a query that returned it, told apart as the panel's click handler does. */
type ColumnKind =
  | { kind: 'field'; sourceField: string }
  | { kind: 'computed' }
  | { kind: 'measure' };

/** What a column is in each query that returned it. */
const resolveColumn = (
  column: string,
  queries: string[],
  results: EsqlQueryResult[]
): ColumnKind[] =>
  queries.flatMap((query, index): ColumnKind[] => {
    if (!results[index]?.columns?.some(({ name }) => name === column)) {
      return [];
    }
    const summary = getQuerySummary(query);
    if ([...(summary.aggregates ?? [])].some(({ field }) => field === column)) {
      return [{ kind: 'measure' }];
    }
    const { isSourceFieldFilterable, sourceField } = resolveSourceField(
      column,
      summary,
      buildRenameSourceFieldMap(query)
    );
    return [isSourceFieldFilterable ? { kind: 'field', sourceField } : { kind: 'computed' }];
  });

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
    const onComputed = expected?.filtersOnComputed === true;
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
    if (fields.length === 0 && !onComputed) {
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

    const queries = getQueries(output.after);
    const kindsOf = (column: string | undefined): ColumnKind[] =>
      column === undefined ? [] : resolveColumn(column, queries, results);
    // A column is the field when any query returns it as the field: the click handler then
    // filters on the field, for the whole dashboard.
    const fieldOf = (column: string | undefined): string | undefined =>
      kindsOf(column).flatMap((kind) => (kind.kind === 'field' ? [kind.sourceField] : []))[0];
    const valuesComeFromRows = (column: string, filtering: FilterButton[]): boolean => {
      // Every value is one of the column's, and the buttons do not all carry one typed-in value
      // while the column has several.
      const known = valuesOf(results, column);
      const shown = new Set(filtering.map(({ value }) => value));
      return (
        filtering.every(({ value }) => value !== undefined && known.has(value)) &&
        shown.size >= Math.min(2, known.size)
      );
    };

    // Three checks per field: a button filters by a column of it, a query returns that column as the
    // field (under its own name, renamed, or computed under its name), and the values come from the
    // rows. A field without such a button fails all three.
    const problems: string[] = [];
    let passed = 0;
    for (const field of fields) {
      const ofField = buttons.filter(
        ({ field: column }) => isColumnOf(column, field) || isColumnOf(fieldOf(column), field)
      );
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

      // A column computed under the field's name is filtered on the field too, as the panel does. A
      // measure under that name holds results, not values of the field.
      const onField = filtering.filter(
        ({ field: column }) =>
          isColumnOf(fieldOf(column), field) ||
          (isColumnOf(column, field) && kindsOf(column).some(({ kind }) => kind === 'computed'))
      );
      const column = (onField[0] ?? filtering[0]).field ?? field;
      if (onField.length > 0) {
        passed += 1;
      } else {
        problems.push(
          kindsOf(column).length === 0
            ? `${column} is not a column that the queries return.`
            : `${column} holds a measure, not values of the ${field} field.`
        );
      }

      if (valuesComeFromRows(column, onField.length > 0 ? onField : filtering)) {
        passed += 1;
      } else {
        problems.push(
          `The values of the ${column} buttons are not read from the rows of that column.`
        );
      }
    }

    // Two checks for a computed column: a button filters by a column the query computes (not a
    // measure), and the values come from the rows.
    if (onComputed) {
      const computed = buttons.filter(filtersByValue).filter(({ field: column }) => {
        const kinds = kindsOf(column);
        return kinds.length > 0 && kinds.every(({ kind }) => kind === 'computed');
      });
      if (computed.length === 0) {
        problems.push(
          `No filter button is on a column that the query computes (found: ${distinct(
            buttons.map(({ field: column }) =>
              column === undefined
                ? undefined
                : `${column} (${distinct(kindsOf(column).map(({ kind }) => kind)).join(', ')})`
            )
          ).join(', ')}).`
        );
      } else {
        passed += 1;
        const column = computed[0].field ?? '';
        const ofColumn = computed.filter(({ field: named }) => named === column);
        if (valuesComeFromRows(column, ofColumn)) {
          passed += 1;
        } else {
          problems.push(
            `The values of the ${column} buttons are not read from the rows of that column.`
          );
        }
      }
    }

    return {
      score: passed / (fields.length * 3 + (onComputed ? 2 : 0)),
      label: problems.length === 0 ? 'click-to-filter-works' : 'click-to-filter-broken',
      explanation:
        problems.length === 0
          ? 'Each expected filter has a button on the right column, with values read from the rows.'
          : problems.join(' '),
      metadata: { buttons },
    };
  },
});

const normalize = (text: string): string =>
  text.toLowerCase().split(/\s+/).filter(Boolean).join(' ');

/** What is wrong with what a filter button shows, if anything. */
const labelProblem = ({
  text,
  value = '',
}: FilterButton): 'hides-value' | 'describes-action' | undefined => {
  const shown = normalize(text);
  const shownValue = normalize(value);
  if (!shownValue || !shown.includes(shownValue)) {
    return 'hides-value';
  }
  // Without the value itself, so that a value that contains "filter" passes.
  return shown.split(shownValue).join(' ').includes('filter') ? 'describes-action' : undefined;
};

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
    if (!expected?.filtersOn?.length && expected?.filtersOnComputed !== true) {
      return skippedResult('No click to filter expected for this example.');
    }
    const rendered = await renderPanel(output, runQuery);
    if (!isRendered(rendered)) {
      return skippedResult('The panel could not be rendered; Click To Filter scores that.');
    }
    const buttons = readFilterButtons(rendered.html).filter(filtersByValue);
    if (buttons.length === 0) {
      return skippedResult(
        'The panel has no button that filters by a value; Click To Filter scores that.'
      );
    }

    // Only what the button shows counts: a `title` that repeats the value is not seen.
    const hidden = buttons.filter((button) => labelProblem(button) === 'hides-value');
    const described = buttons.filter((button) => labelProblem(button) === 'describes-action');
    if (hidden.length === 0 && described.length === 0) {
      return {
        score: 1,
        label: 'shows-values',
        explanation: 'Every filter button shows the value it filters on.',
      };
    }
    const problems: string[] = [];
    if (hidden.length > 0) {
      problems.push(
        `Filter buttons do not show the value they filter on: ${hidden
          .slice(0, 3)
          .map(({ text, value }) => `"${text}" for ${value}`)
          .join(', ')}.`
      );
    }
    if (described.length > 0) {
      problems.push(
        `Filter buttons describe the action: ${described
          .slice(0, 3)
          .map(({ text }) => `"${text}"`)
          .join(', ')}.`
      );
    }
    return {
      score: (buttons.length - hidden.length - described.length) / buttons.length,
      label: hidden.length > 0 ? 'hides-values' : 'describes-action',
      explanation: problems.join(' '),
    };
  },
});
