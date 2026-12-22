/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { monaco } from '@kbn/code-editor';
import type { StepColumnChanges } from '@kbn/esql-browser';
import type { QueryStep } from '@kbn/esql-utils';
import { i18n } from '@kbn/i18n';
import { PREVIEW_SHORTCUT_LABEL } from './preview_shortcut';

export const PREVIEW_BUTTON_CLASS = 'esqlStepPreviewButton';
export const PREVIEWED_STEP_CLASS = 'esqlPreviewedStep';
export const STEP_AFTER_PREVIEW_CLASS = 'esqlStepAfterPreview';

const MAX_NAMED_COLUMNS = 5;

/** Column names as code, safe inside a markdown code span. */
const nameColumns = (names: string[]): string =>
  names
    .slice(0, MAX_NAMED_COLUMNS)
    .map((name) => `\`${name.replace(/`/g, "'")}\``)
    .join(', ') + (names.length > MAX_NAMED_COLUMNS ? ', …' : '');

const describeColumnChanges = ({ added, removed }: StepColumnChanges): string[] => [
  ...(added.length > 0
    ? [
        i18n.translate('esqlEditor.stepPreview.addedColumns', {
          defaultMessage:
            'Adds {count, plural, one {# column} other {# columns}}: {names}',
          values: { count: added.length, names: nameColumns(added) },
        }),
      ]
    : []),
  ...(removed.length > 0
    ? [
        i18n.translate('esqlEditor.stepPreview.removedColumns', {
          defaultMessage:
            'Removes {count, plural, one {# column} other {# columns}}: {names}',
          values: { count: removed.length, names: nameColumns(removed) },
        }),
      ]
    : []),
];

/** The preview button in the gutter of a line, with what the step does to the columns in its tooltip. */
export const buildPreviewButtonDecoration = (
  lineNumber: number,
  columnChanges?: StepColumnChanges
): monaco.editor.IModelDeltaDecoration => ({
  range: { startLineNumber: lineNumber, startColumn: 1, endLineNumber: lineNumber, endColumn: 1 },
  options: {
    glyphMarginClassName: PREVIEW_BUTTON_CLASS,
    glyphMarginHoverMessage: [
      i18n.translate('esqlEditor.stepPreview.buttonTooltip', {
        defaultMessage: 'Preview the rows after this step ({shortcut})',
        values: { shortcut: PREVIEW_SHORTCUT_LABEL },
      }),
      ...(columnChanges ? describeColumnChanges(columnChanges) : []),
    ].map((value) => ({ value })),
  },
});

/** Highlights the previewed step, and dims what comes after it because the preview does not run it. */
export const buildPreviewedStepDecorations = ({
  step,
  text,
  positionAt,
}: {
  step: QueryStep;
  text: string;
  positionAt: (offset: number) => monaco.IPosition;
}): monaco.editor.IModelDeltaDecoration[] => {
  const rangeOf = (start: number, end: number): monaco.IRange => {
    const from = positionAt(start);
    const to = positionAt(end);
    return {
      startLineNumber: from.lineNumber,
      startColumn: from.column,
      endLineNumber: to.lineNumber,
      endColumn: to.column,
    };
  };
  return [
    { range: rangeOf(step.start, step.end), options: { className: PREVIEWED_STEP_CLASS } },
    {
      range: rangeOf(step.end, text.length),
      options: { inlineClassName: STEP_AFTER_PREVIEW_CLASS },
    },
  ];
};
