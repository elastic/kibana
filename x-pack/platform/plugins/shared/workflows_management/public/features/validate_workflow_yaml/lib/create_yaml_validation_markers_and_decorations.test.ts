/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { YamlValidationResult } from '@kbn/workflows-yaml';
import { createMarkersAndDecorations } from './create_yaml_validation_markers_and_decorations';

const position = { startLineNumber: 5, startColumn: 14, endLineNumber: 5, endColumn: 33 };

describe('createMarkersAndDecorations', () => {
  it('highlights a valid secret as a valid variable, without a marker', () => {
    const { markers, decorations } = createMarkersAndDecorations([
      {
        ...position,
        id: 'valid',
        owner: 'secret-validation',
        severity: null,
        message: null,
        hoverMessage: null,
      },
    ]);

    expect(markers).toEqual([]);
    expect(decorations).toEqual([
      expect.objectContaining({
        range: expect.objectContaining(position),
        options: expect.objectContaining({ inlineClassName: 'template-variable-valid' }),
      }),
    ]);
  });

  it.each<{ result: YamlValidationResult; className: string }>([
    {
      result: {
        ...position,
        id: 'misplaced',
        owner: 'secret-validation',
        ruleId: 'secretMisplaced',
        severity: 'error',
        message: 'Misplaced',
        hoverMessage: null,
      },
      className: 'template-variable-error',
    },
    {
      result: {
        ...position,
        id: 'unknown',
        owner: 'secret-validation',
        ruleId: 'unknownSecret',
        severity: 'warning',
        message: 'Unknown',
        hoverMessage: null,
      },
      className: 'template-variable-warning',
    },
  ])('marks a secret with a problem as $className', ({ result, className }) => {
    const { markers, decorations } = createMarkersAndDecorations([result]);

    expect(markers).toEqual([
      expect.objectContaining({
        ...position,
        message: result.message,
        source: 'secret-validation',
      }),
    ]);
    expect(decorations).toEqual([
      expect.objectContaining({
        options: expect.objectContaining({ inlineClassName: className }),
      }),
    ]);
  });
});
