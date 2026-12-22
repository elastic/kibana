/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getQuerySteps } from '@kbn/esql-utils';
import { buildFakeEditor } from './fake_editor.mock';
import { createPreviewTargetReader, findStepIndexAt } from './preview_target';

const findStepAt = (text: string, offset: number) => {
  const steps = getQuerySteps(text);
  return steps[findStepIndexAt(text, steps, offset)]?.name;
};

describe('findStepIndexAt', () => {
  it('finds the step on its own line, from the indentation to the end', () => {
    const text = 'FROM logs\n  | WHERE a > 1\n  | LIMIT 5';
    const lineStart = text.indexOf('  | WHERE');

    expect(findStepAt(text, 0)).toBe('FROM');
    expect(findStepAt(text, lineStart - 1)).toBe('FROM');
    expect(findStepAt(text, lineStart)).toBe('WHERE');
    expect(findStepAt(text, text.indexOf('> 1') + 3)).toBe('WHERE');
    expect(findStepAt(text, text.length)).toBe('LIMIT');
  });

  it('splits a query on one line at its pipes', () => {
    const text = 'FROM logs | WHERE a > 1 | LIMIT 5';

    expect(findStepAt(text, text.indexOf('|') - 1)).toBe('FROM');
    expect(findStepAt(text, text.indexOf('|'))).toBe('WHERE');
    expect(findStepAt(text, text.lastIndexOf('|'))).toBe('LIMIT');
  });

  it('is -1 without steps', () => {
    expect(findStepIndexAt('', [], 0)).toBe(-1);
  });
});

describe('createPreviewTargetReader', () => {
  const text = 'FROM logs\n// only the slow ones\n| WHERE a > 1\n\n| LIMIT 5';

  const readAt = (target: string) => {
    const { editor, moveCursorTo } = buildFakeEditor(text);
    moveCursorTo(target, 0);
    return createPreviewTargetReader()(editor);
  };

  it('reads the step under the cursor', () => {
    expect(readAt('| WHERE')).toMatchObject({ query: text, index: 1, lineNumber: 3 });
    expect(readAt('| LIMIT')).toMatchObject({ query: text, index: 2, lineNumber: 5 });
  });

  it('has no target on a comment or on an empty line', () => {
    expect(readAt('// only')).toBeUndefined();
    expect(readAt('\n| LIMIT')).toBeUndefined();
  });
});
