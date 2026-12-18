/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SECURITY_ALERT_ANALYSIS_WORKFLOW } from '.';
import { compareWorkflowSteps, formatStepParityReport } from './workflow_step_parity.test_helpers';

const ORIGINAL = `
name: original
steps:
  - name: first
    type: console
    with:
      message: one
  - name: gate
    type: if
    condition: "\${{ true }}"
    steps:
      - name: inside
        type: console
        with:
          message: inside
    else:
      - name: otherwise
        type: console
        with:
          message: otherwise
  - name: last
    type: console
    with:
      message: last
`;

describe('compareWorkflowSteps', () => {
  it('reports a copy that is identical to the original as having no differences', () => {
    expect(compareWorkflowSteps(ORIGINAL, ORIGINAL)).toEqual({
      removed: [],
      rewritten: [],
      added: [],
      moved: [],
      reordered: [],
      identicalCount: 5,
    });
  });

  it('ignores everything outside `steps`', () => {
    const copy = ORIGINAL.replace('name: original', 'name: copy\ndescription: other');
    expect(compareWorkflowSteps(ORIGINAL, copy).rewritten).toEqual([]);
  });

  it('lists a removed nested step without touching its parent', () => {
    const copy = ORIGINAL.replace(
      /\n    else:\n      - name: otherwise\n        type: console\n        with:\n          message: otherwise/,
      ''
    );
    const report = compareWorkflowSteps(ORIGINAL, copy);
    expect(report.removed).toEqual(['otherwise']);
    expect(report.rewritten).toEqual([{ name: 'gate', changedFields: ['nested step lists'] }]);
    expect(report.added).toEqual([]);
  });

  it('lists a step that was edited as rewritten, with the changed fields', () => {
    const copy = ORIGINAL.replace('message: last', 'message: changed');
    const report = compareWorkflowSteps(ORIGINAL, copy);
    expect(report.removed).toEqual([]);
    expect(report.rewritten).toEqual([{ name: 'last', changedFields: ['with'] }]);
  });

  it('lists a step that only the copy has as added', () => {
    const copy = `${ORIGINAL}  - name: extra\n    type: console\n    with:\n      message: extra\n`;
    expect(compareWorkflowSteps(ORIGINAL, copy).added).toEqual(['extra']);
  });

  it('lists a step that changed parent as moved', () => {
    const copy = `
name: copy
steps:
  - name: first
    type: console
    with:
      message: one
  - name: gate
    type: if
    condition: "\${{ true }}"
    steps:
      - name: inside
        type: console
        with:
          message: inside
      - name: last
        type: console
        with:
          message: last
    else:
      - name: otherwise
        type: console
        with:
          message: otherwise
`;
    expect(compareWorkflowSteps(ORIGINAL, copy).moved).toEqual(['last']);
  });

  it('lists a step that moved to another list of the same parent as moved', () => {
    const copy = ORIGINAL.replace(
      /      - name: inside\n        type: console\n        with:\n          message: inside\n    else:\n/,
      '    else:\n      - name: inside\n        type: console\n        with:\n          message: inside\n'
    );
    const report = compareWorkflowSteps(ORIGINAL, copy);
    expect(report.moved).toEqual(['inside']);
    expect(report.removed).toEqual([]);
  });

  // The Worker-only copies unwrap `calledByWorker` gates: the gate goes and its children stay,
  // one level up. The reviewer approves the gate as removed; the children are not a move.
  it('lists an unwrapped gate as removed, and its children as neither moved nor rewritten', () => {
    const copy = `
name: copy
steps:
  - name: first
    type: console
    with:
      message: one
  - name: inside
    type: console
    with:
      message: inside
  - name: last
    type: console
    with:
      message: last
`;
    const report = compareWorkflowSteps(ORIGINAL, copy);
    expect(report.removed).toEqual(['gate', 'otherwise']);
    expect(report.moved).toEqual([]);
    expect(report.rewritten).toEqual([]);
    expect(report.added).toEqual([]);
  });

  it('lists a step moved under a parent the copy kept as moved', () => {
    const copy = ORIGINAL.replace(
      /\n  - name: last\n    type: console\n    with:\n      message: last\n/,
      '\n'
    ).replace(
      '    else:',
      '      - name: last\n        type: console\n        with:\n          message: last\n    else:'
    );
    const report = compareWorkflowSteps(ORIGINAL, copy);
    expect(report.moved).toEqual(['last']);
    expect(report.removed).toEqual([]);
  });

  it('lists kept steps that swapped order as reordered', () => {
    const copy = `
name: copy
steps:
  - name: last
    type: console
    with:
      message: last
  - name: first
    type: console
    with:
      message: one
`;
    const report = compareWorkflowSteps(ORIGINAL, copy);
    expect(report.reordered).toEqual(['first']);
    expect(report.removed).toEqual(['gate', 'inside', 'otherwise']);
  });

  it('throws when a step name is used twice', () => {
    const copy = ORIGINAL.replace('name: last', 'name: first');
    expect(() => compareWorkflowSteps(ORIGINAL, copy)).toThrow(/not unique/);
  });

  it('formats every section of the report', () => {
    const report = compareWorkflowSteps(ORIGINAL, ORIGINAL.replace('message: last', 'message: x'));
    expect(formatStepParityReport(report)).toContain('Rewritten steps (1)\n  - last: with');
  });
});

describe('alert analysis workflow YAML', () => {
  it('has unique step names, so that a copy can be compared step by step', () => {
    const { yaml } = SECURITY_ALERT_ANALYSIS_WORKFLOW;
    expect(() => compareWorkflowSteps(yaml, yaml)).not.toThrow();
    expect(compareWorkflowSteps(yaml, yaml).identicalCount).toBeGreaterThan(100);
  });
});
