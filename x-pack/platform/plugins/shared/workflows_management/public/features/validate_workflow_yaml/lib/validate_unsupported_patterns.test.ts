/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LineCounter, parseDocument } from 'yaml';
import { monaco } from '@kbn/code-editor';
import { createMarkersAndDecorations } from './create_yaml_validation_markers_and_decorations';
import { validateUnsupportedPatterns } from './validate_unsupported_patterns';

const LOOKAHEAD = "'^(?=.*[0-9])[a-z0-9]+$'";

const run = (lines: string[]) => {
  const lineCounter = new LineCounter();
  const yamlDocument = parseDocument(lines.join('\n'), { lineCounter });
  return validateUnsupportedPatterns(yamlDocument, lineCounter);
};

const STEPS = ['steps:', '  - name: hello', '    type: console', '    with:', '      message: hi'];

describe('validateUnsupportedPatterns', () => {
  it('warns about a lookahead pattern on a form trigger input', () => {
    const results = run([
      'name: form-pattern',
      'triggers:',
      '  - type: form',
      '    inputs:',
      '      properties:',
      '        code:',
      '          type: string',
      `          pattern: ${LOOKAHEAD}`,
      ...STEPS,
    ]);

    expect(results).toEqual([
      expect.objectContaining({
        owner: 'json-schema-pattern-validation',
        ruleId: 'unsupportedPattern',
        severity: 'warning',
        startLineNumber: 8,
        startColumn: 20,
        endLineNumber: 8,
        endColumn: 20 + LOOKAHEAD.length,
      }),
    ]);
    expect(results[0].message).toContain('A public form rejects every value for this field');
    expect(results[0].message).toContain('(?=');
  });

  it('becomes a warning marker in the editor, not an error', () => {
    const { markers } = createMarkersAndDecorations(
      run([
        'name: form-pattern',
        'triggers:',
        '  - type: form',
        '    inputs:',
        '      properties:',
        '        code:',
        '          type: string',
        `          pattern: ${LOOKAHEAD}`,
        ...STEPS,
      ])
    );

    expect(markers).toEqual([
      expect.objectContaining({
        severity: monaco.MarkerSeverity.Warning,
        source: 'json-schema-pattern-validation',
        startLineNumber: 8,
      }),
    ]);
  });

  it('warns about a pattern that compiles to an RE2 program over the size limit', () => {
    const results = run([
      'name: large-pattern',
      'triggers:',
      '  - type: form',
      '    inputs:',
      '      properties:',
      '        code:',
      '          type: string',
      "          pattern: '^[a-z]{1,1000}[a-z]{1,1000}$'",
      '        name:',
      '          type: string',
      "          pattern: '^[a-z]{1,1000}$'",
      ...STEPS,
    ]);

    expect(results).toEqual([
      expect.objectContaining({
        ruleId: 'unsupportedPattern',
        severity: 'warning',
        startLineNumber: 8,
      }),
    ]);
    expect(results[0].message).toContain('A public form rejects every value for this field');
    expect(results[0].message).toContain('is over the limit of 2500');
    expect(results[0].message).not.toContain('syntax that RE2 supports');
  });

  it('returns no warnings for a pattern that RE2 can compile', () => {
    expect(
      run([
        'name: plain-pattern',
        'triggers:',
        '  - type: form',
        '    inputs:',
        '      properties:',
        '        code:',
        '          type: string',
        "          pattern: '^[a-z0-9]+$'",
        ...STEPS,
      ])
    ).toEqual([]);
  });

  it('warns about a nested item of a form trigger input', () => {
    const results = run([
      'name: nested-item',
      'triggers:',
      '  - type: form',
      '    inputs:',
      '      properties:',
      '        tags:',
      '          type: array',
      '          items:',
      '            type: string',
      `            pattern: ${LOOKAHEAD}`,
      ...STEPS,
    ]);

    expect(results.map(({ startLineNumber }) => startLineNumber)).toEqual([10]);
  });

  it.each([
    ['a workflow input', ['inputs:', '  properties:', '    code:', `      pattern: ${LOOKAHEAD}`]],
    ['a legacy workflow input', ['inputs:', '  - name: code', `    pattern: ${LOOKAHEAD}`]],
  ])('does not warn about %s, which no public form reads', (_name, inputs) => {
    expect(
      run(['name: workflow-inputs', ...inputs, 'triggers:', '  - type: manual', ...STEPS])
    ).toEqual([]);
  });

  it('warns about a waitForInput schema, also in a nested step', () => {
    const results = run([
      'name: wait-for-input',
      'triggers:',
      '  - type: manual',
      'steps:',
      '  - name: each',
      '    type: foreach',
      '    foreach: "{{ [1] }}"',
      '    steps:',
      '      - name: ask',
      '        type: waitForInput',
      '        with:',
      '          schema:',
      '            properties:',
      '              code:',
      '                type: string',
      '                pattern: "(a)\\\\1"',
    ]);

    expect(results.map(({ ruleId, startLineNumber }) => [ruleId, startLineNumber])).toEqual([
      ['unsupportedPattern', 16],
    ]);
  });

  it.each([
    ['an unresolved alias', ['    inputs:', '      properties:', '        code: *missing']],
    ['a cyclic alias', ['    inputs: &loop', '      properties:', '        code: *loop']],
  ])('skips a schema with %s', (_name, inputs) => {
    expect(() =>
      run(['name: alias', 'triggers:', '  - type: form', ...inputs, ...STEPS])
    ).not.toThrow();
  });

  it('ignores a pattern outside the field schemas and a field named "pattern"', () => {
    expect(
      run([
        'name: other-patterns',
        'triggers:',
        '  - type: form',
        '    inputs:',
        '      properties:',
        '        pattern:',
        '          type: string',
        'steps:',
        '  - name: hello',
        '    type: console',
        '    with:',
        `      pattern: ${LOOKAHEAD}`,
      ])
    ).toEqual([]);
  });
});
