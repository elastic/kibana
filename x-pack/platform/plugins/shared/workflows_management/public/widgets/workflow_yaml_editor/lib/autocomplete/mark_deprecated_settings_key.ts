/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { monaco } from '@kbn/monaco';
import { DEPRECATED_WORKFLOW_SETTINGS_KEYS } from '@kbn/workflows';

const ROOT_SETTINGS_KEY = /^settings:\s*(#.*)?$/;

const getIndent = (text: string): number => text.length - text.trimStart().length;

/**
 * Whether the cursor is on a line of keys directly under the root `settings:`, found from the
 * indentation. The cursor path can't tell: it is empty on a blank line, and on a key typed
 * inside `concurrency:` it is the same as on one typed directly under `settings:`.
 */
export function isCursorDirectlyUnderSettings(
  model: Pick<monaco.editor.ITextModel, 'getLineContent'>,
  position: Pick<monaco.Position, 'lineNumber' | 'column'>
): boolean {
  const cursorLine = model.getLineContent(position.lineNumber);
  const cursorIndent = getIndent(cursorLine.slice(0, position.column - 1));
  if (cursorIndent === 0) {
    return false;
  }

  for (let lineNumber = position.lineNumber - 1; lineNumber >= 1; lineNumber--) {
    const line = model.getLineContent(lineNumber);
    const text = line.trim();
    const isBlankOrComment = text === '' || text.startsWith('#');
    if (!isBlankOrComment && getIndent(line) < cursorIndent) {
      // The nearest less-indented line is the parent of the line being typed.
      return getIndent(line) === 0 && ROOT_SETTINGS_KEY.test(text);
    }
  }
  return false;
}

/**
 * Tags a `settings` key that still validates but has no effect as deprecated, so the editor
 * strikes it through. monaco-yaml doesn't: it ignores the schema's `deprecated` flag.
 * Only call it for suggestions made directly under `settings`.
 */
export function markDeprecatedSettingsKey(
  suggestion: monaco.languages.CompletionItem
): monaco.languages.CompletionItem {
  const label = typeof suggestion.label === 'string' ? suggestion.label : suggestion.label.label;
  if (!DEPRECATED_WORKFLOW_SETTINGS_KEYS.has(label)) {
    return suggestion;
  }
  return {
    ...suggestion,
    tags: [...(suggestion.tags ?? []), monaco.languages.CompletionItemTag.Deprecated],
  };
}
