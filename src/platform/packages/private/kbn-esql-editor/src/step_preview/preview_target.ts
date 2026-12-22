/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { monaco } from '@kbn/code-editor';
import { canPreviewStep } from '@kbn/esql-browser';
import { getQuerySteps, type QueryStep } from '@kbn/esql-utils';

/** The step under the cursor, when it can be previewed. */
export interface PreviewTarget {
  query: string;
  steps: QueryStep[];
  index: number;
  lineNumber: number;
}

/** Where a step begins for the cursor: at its pipe, or at the start of the line when that comes first. */
const getStepBoundary = (text: string, steps: readonly QueryStep[], index: number): number => {
  if (index === 0) {
    return 0;
  }
  const { start } = steps[index];
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  if (/^\s*\|?\s*$/.test(text.slice(lineStart, start))) {
    return lineStart;
  }
  return Math.max(text.lastIndexOf('|', start - 1), steps[index - 1].end);
};

/**
 * Finds the step that a position in the query belongs to. The pipe before a command, and the
 * indentation of its line, belong to that command.
 */
export const findStepIndexAt = (
  text: string,
  steps: readonly QueryStep[],
  offset: number
): number => {
  for (let index = steps.length - 1; index >= 0; index--) {
    if (offset >= getStepBoundary(text, steps, index)) {
      return index;
    }
  }
  return -1;
};

const isBlankOrComment = (line: string): boolean => {
  const trimmed = line.trim();
  return trimmed === '' || trimmed.startsWith('//');
};

/** Creates a reader of the step under the cursor. It only parses the query again when it changed. */
export const createPreviewTargetReader = () => {
  let parsed: { text: string; steps: QueryStep[] } | undefined;

  return (editor: monaco.editor.IStandaloneCodeEditor): PreviewTarget | undefined => {
    const model = editor.getModel();
    const position = editor.getPosition();
    if (!model || !position || isBlankOrComment(model.getLineContent(position.lineNumber))) {
      return undefined;
    }

    const text = model.getValue();
    if (parsed?.text !== text) {
      parsed = { text, steps: getQuerySteps(text) };
    }
    const { steps } = parsed;
    const index = findStepIndexAt(text, steps, model.getOffsetAt(position));
    return canPreviewStep(steps, index)
      ? { query: text, steps, index, lineNumber: position.lineNumber }
      : undefined;
  };
};
