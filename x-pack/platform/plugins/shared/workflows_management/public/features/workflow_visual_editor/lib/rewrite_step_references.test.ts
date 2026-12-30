/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { rewriteStepReferences } from './rewrite_step_references';

const workflow = (...steps: string[]) => `name: demo\nsteps:\n${steps.join('')}`;

describe('rewriteStepReferences', () => {
  it('follows a renamed step in templates and bare expressions', () => {
    const yaml = workflow(
      '  - name: c\n    type: console\n',
      '  - name: b\n    type: console\n    if: steps.a.output.ok\n    with:\n      message: "{{ steps.a.output.x }} and {{ steps.a.error }}"\n'
    );

    expect(rewriteStepReferences(yaml, 'a', 'c')).toBe(
      workflow(
        '  - name: c\n    type: console\n',
        '  - name: b\n    type: console\n    if: steps.c.output.ok\n    with:\n      message: "{{ steps.c.output.x }} and {{ steps.c.error }}"\n'
      )
    );
  });

  it('leaves other steps whose names only start the same', () => {
    const yaml = workflow(
      '  - name: b\n    type: console\n    with:\n      message: "{{ steps.ab.output }} {{ steps.a_b.output }} {{ steps.a-b.output }} {{ mysteps.a.output }}"\n'
    );

    expect(rewriteStepReferences(yaml, 'a', 'c')).toBe(yaml);
  });

  it('follows bracket references and writes a name that needs it as one', () => {
    const yaml = workflow(
      '  - name: b\n    type: console\n    with:\n      message: \'{{ steps["Fetch user"].output.id }} {{ steps.a.output }}\'\n'
    );

    expect(rewriteStepReferences(yaml, 'Fetch user', 'Load user')).toContain(
      '{{ steps["Load user"].output.id }}'
    );
    expect(rewriteStepReferences(yaml, 'a', 'New name')).toContain(
      '{{ steps["New name"].output }}'
    );
  });

  it('leaves a bracket reference whose root is not the steps context', () => {
    const yaml = workflow(
      "  - name: b\n    type: console\n    with:\n      message: '{{ variables.steps[\"a\"] }} {{ mysteps[\"a\"].output }} {{ variables.steps[''a''] }}'\n"
    );

    expect(rewriteStepReferences(yaml, 'a', 'c')).toBe(yaml);
  });

  it('follows a bracket reference at the start of a value or after a space or a brace', () => {
    const yaml = workflow(
      '  - name: b\n    type: console\n    if: steps["a"].output.ok\n    with:\n      message: \'{{steps["a"].output}} {{ steps["a"].error }}\'\n'
    );

    expect(rewriteStepReferences(yaml, 'a', 'c')).toBe(
      workflow(
        "  - name: b\n    type: console\n    if: steps.c.output.ok\n    with:\n      message: '{{steps.c.output}} {{ steps.c.error }}'\n"
      )
    );
  });

  describe('workflow.awaitExecutions', () => {
    const awaiting = (fromSteps: readonly string[], type = 'workflow.awaitExecutions') =>
      workflow(
        '  - name: start_child\n    type: workflow.executeAsync\n',
        `  - name: join\n    type: ${type}\n    with:\n      from-steps:\n${fromSteps
          .map((name) => `        - ${name}\n`)
          .join('')}`
      );

    it('follows a renamed step listed in from-steps', () => {
      expect(
        rewriteStepReferences(awaiting(['start_child', 'other']), 'start_child', 'spawn')
      ).toBe(awaiting(['spawn', 'other']));
    });

    it('follows a block list and a name that is not a plain identifier', () => {
      const yaml = workflow(
        '  - name: join\n    type: workflow.awaitExecutions\n    with:\n      from-steps:\n        - Start child # keep\n        - other\n'
      );

      expect(rewriteStepReferences(yaml, 'Start child', 'Spawn child')).toBe(
        workflow(
          '  - name: join\n    type: workflow.awaitExecutions\n    with:\n      from-steps:\n        - Spawn child # keep\n        - other\n'
        )
      );
    });

    it('only matches the whole name', () => {
      const yaml = awaiting(['start_child_2', 'my_start_child']);

      expect(rewriteStepReferences(yaml, 'start_child', 'spawn')).toBe(yaml);
    });

    it('leaves a from-steps key under another step type', () => {
      const yaml = awaiting(['start_child'], 'console');

      expect(rewriteStepReferences(yaml, 'start_child', 'spawn')).toBe(yaml);
    });

    it('leaves execution-ids alone', () => {
      const yaml = workflow(
        '  - name: join\n    type: workflow.awaitExecutions\n    with:\n      execution-ids: [start_child]\n'
      );

      expect(rewriteStepReferences(yaml, 'start_child', 'spawn')).toBe(yaml);
    });

    it('also follows steps references written next to from-steps', () => {
      const yaml = workflow(
        '  - name: join\n    type: workflow.awaitExecutions\n    if: steps.a.output.ok\n    with:\n      from-steps:\n        - a\n'
      );

      expect(rewriteStepReferences(yaml, 'a', 'c')).toBe(
        workflow(
          '  - name: join\n    type: workflow.awaitExecutions\n    if: steps.c.output.ok\n    with:\n      from-steps:\n        - c\n'
        )
      );
    });
  });

  it('keeps comments and returns the very same text when nothing refers to the step', () => {
    const yaml = workflow(
      '  # note\n  - name: b\n    type: console\n    with:\n      message: hi\n'
    );

    expect(rewriteStepReferences(yaml, 'a', 'c')).toBe(yaml);
  });

  it('does not touch mapping keys', () => {
    const yaml = workflow('  - name: b\n    type: console\n    with:\n      steps.a: 1\n');

    expect(rewriteStepReferences(yaml, 'a', 'c')).toBe(yaml);
  });

  it('writes the file back in the list indentation and flow spacing it was written in', () => {
    const yaml = [
      'steps:',
      '- name: a',
      '  type: console',
      '  with:',
      '    tags: [x, y]',
      '- name: b',
      '  type: console',
      '  with:',
      '    message: "{{ steps.a.output }}"',
      '',
    ].join('\n');

    expect(rewriteStepReferences(yaml, 'a', 'c')).toBe(
      yaml.replace('steps.a.output', 'steps.c.output')
    );
  });

  it('returns the input when the YAML cannot be read', () => {
    expect(rewriteStepReferences('steps: [', 'a', 'c')).toBe('steps: [');
  });

  describe('the rest of the file', () => {
    const source = `name: demo
tags: [a, b]
description: >
  A folded
  description
steps:
- name: fetch
  type: console
  with:
    message: hi
- name: use
  type: console
  with:
    plain: steps.fetch.output
    quoted: "{{ steps.fetch.output }}" # keep this comment
    other: 'steps.fetch.output and more'
    block: |
      first {{ steps.fetch.output }}
      second
`;

    it('is written back as it was, with only the values that mention the step changed', () => {
      expect(rewriteStepReferences(source, 'fetch', 'load')).toBe(
        source
          .replace('plain: steps.fetch.output', 'plain: steps.load.output')
          .replace('"{{ steps.fetch.output }}"', '"{{ steps.load.output }}"')
          .replace("'steps.fetch.output and more'", "'steps.load.output and more'")
          .replace('first {{ steps.fetch.output }}', 'first {{ steps.load.output }}')
      );
    });

    it('keeps CRLF line endings', () => {
      const crlf = source.replace(/\n/g, '\r\n');
      expect(rewriteStepReferences(crlf, 'fetch', 'load')).toBe(
        crlf
          .replace('plain: steps.fetch.output', 'plain: steps.load.output')
          .replace('"{{ steps.fetch.output }}"', '"{{ steps.load.output }}"')
          .replace("'steps.fetch.output and more'", "'steps.load.output and more'")
          .replace('first {{ steps.fetch.output }}', 'first {{ steps.load.output }}')
      );
    });

    it('writes a reference to a step with a space in its name in brackets', () => {
      const spaced = 'steps:\n  - name: a\n    with:\n      v: "{{ steps.fetch.output }}"\n';
      expect(rewriteStepReferences(spaced, 'fetch', 'load data')).toBe(
        'steps:\n  - name: a\n    with:\n      v: "{{ steps[\\"load data\\"].output }}"\n'
      );
    });
  });
});
