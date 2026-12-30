/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isSeq, parseDocument } from 'yaml';
import type { Node, YAMLSeq } from 'yaml';
import { detectYamlFormat } from './yaml_format';
import { applyTextEdit, planListEdit } from './yaml_text_edit';

const run = (
  source: string,
  index: number,
  deleteCount: 0 | 1,
  fragment?: string
): string | undefined => {
  const doc = parseDocument(source);
  const format = detectYamlFormat(source, doc);
  const list = (doc.contents as { get: (key: string) => unknown }).get('steps');
  if (!isSeq(list)) throw new Error('no steps');
  const node = fragment ? (parseDocument(fragment).contents as Node) : undefined;
  const edit = planListEdit(source, list as YAMLSeq, index, deleteCount, node, format);
  return edit && applyTextEdit(source, edit);
};

const base = `name: demo
steps:
  # first
  - name: a
    type: console
    with:
      message: hi # trailing

  # second
  - name: b
    type: console
`;

const NEW_STEP = 'name: new\ntype: console\n';

describe('planListEdit', () => {
  it('inserts an item before another without touching the lines around it', () => {
    expect(run(base, 1, 0, NEW_STEP)).toBe(`name: demo
steps:
  # first
  - name: a
    type: console
    with:
      message: hi # trailing
  - name: new
    type: console

  # second
  - name: b
    type: console
`);
  });

  it('appends an item after the last one', () => {
    expect(run(base, 2, 0, NEW_STEP)).toBe(`${base}  - name: new\n    type: console\n`);
  });

  it('removes an item with the comment and the blank line above it, and nothing else', () => {
    expect(run(base, 1, 1)).toBe(`name: demo
steps:
  # first
  - name: a
    type: console
    with:
      message: hi # trailing
`);
  });

  it('replaces an item, leaving the comment of the one before it', () => {
    expect(run(base, 1, 1, 'name: r\ntype: console\n')).toBe(`name: demo
steps:
  # first
  - name: a
    type: console
    with:
      message: hi # trailing
  - name: r
    type: console
`);
  });

  it('writes an item at the column of the list it joins', () => {
    const nested =
      'steps:\n  - name: if\n    type: if\n    steps:\n      - name: x\n        type: console\n';
    const doc = parseDocument(nested);
    const inner = doc.getIn(['steps', 0, 'steps']) as YAMLSeq;
    const edit = planListEdit(
      nested,
      inner,
      1,
      0,
      parseDocument(NEW_STEP).contents as Node,
      detectYamlFormat(nested, doc)
    );
    expect(edit && applyTextEdit(nested, edit)).toBe(
      `${nested}      - name: new\n        type: console\n`
    );
  });

  it('keeps a list that is not indented under its key as it is', () => {
    const flat = 'steps:\n- name: a\n  type: console\n';
    expect(run(flat, 1, 0, NEW_STEP)).toBe(`${flat}- name: new\n  type: console\n`);
  });

  it('starts a new line when the text does not end with one', () => {
    const noNewline = 'steps:\n  - name: a\n    type: console';
    expect(run(noNewline, 1, 0, NEW_STEP)).toBe(
      'steps:\n  - name: a\n    type: console\n  - name: new\n    type: console'
    );
    expect(run(`${noNewline}\n  - name: b\n    type: console`, 1, 1)).toBe(noNewline);
  });

  it('writes line endings as the text has them', () => {
    const crlf = 'steps:\r\n  - name: a\r\n    type: console\r\n';
    expect(run(crlf, 1, 0, NEW_STEP)).toBe(`${crlf}  - name: new\r\n    type: console\r\n`);
  });

  it('leaves the change to the caller when it is not local to the items', () => {
    expect(run('steps: [a, b]\n', 1, 0, NEW_STEP)).toBeUndefined();
    expect(run('steps: []\n', 0, 0, NEW_STEP)).toBeUndefined();
  });
});
