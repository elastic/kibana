/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parseDocument } from 'yaml';
import { findSecretUses } from './secret_uses';

const findUses = (yaml: string) => findSecretUses(parseDocument(yaml));

describe('findSecretUses', () => {
  it('finds a secret in the inputs of an http step, with its place in the source', () => {
    const yaml = `steps:
  - name: call
    type: http
    with:
      headers:
        Authorization: "Bearer {{ secrets.token }}"
`;

    const [use, ...others] = findUses(yaml);

    expect(others).toEqual([]);
    expect(use).toEqual({
      path: ['steps', 0, 'with', 'headers', 'Authorization'],
      range: expect.any(Object),
      text: 'Bearer {{ secrets.token }}',
      names: ['token'],
      place: { kind: 'step-input', stepName: 'call', stepType: 'http' },
    });
    expect(yaml.slice(use.range.start, use.range.end)).toBe('"Bearer {{ secrets.token }}"');
  });

  it('finds a secret in an http step nested in another step', () => {
    const uses = findUses(`steps:
  - name: loop
    type: foreach
    foreach: '["a"]'
    steps:
      - name: call
        type: http
        with:
          url: "{{ secrets.token }}"
`);

    expect(uses).toEqual([
      expect.objectContaining({
        place: { kind: 'step-input', stepName: 'call', stepType: 'http' },
      }),
    ]);
    expect(uses[0].problem).toBeUndefined();
  });

  it('finds the fallback steps of the workflow as steps, and the rest of its settings as a section', () => {
    const uses = findUses(`settings:
  on-failure:
    retry:
      delay: "{{ secrets.token }}"
    fallback:
      - name: alert
        type: http
        with:
          url: "{{ secrets.token }}"
`);

    expect(uses).toEqual([
      expect.objectContaining({
        place: { kind: 'section', section: 'settings' },
        problem: 'misplaced',
      }),
      expect.objectContaining({
        place: { kind: 'step-input', stepName: 'alert', stepType: 'http' },
      }),
    ]);
    expect(uses[1].problem).toBeUndefined();
  });

  it.each([
    {
      where: 'the inputs of a step that cannot use secrets',
      yaml: `steps:
  - name: log
    type: console
    with:
      message: "{{ secrets.token }}"
`,
      path: ['steps', 0, 'with', 'message'],
      place: { kind: 'step-input', stepName: 'log', stepType: 'console' },
    },
    {
      where: 'a step field other than its inputs',
      yaml: `steps:
  - name: call
    type: http
    if: "\${{ secrets.token == 'a' }}"
`,
      path: ['steps', 0, 'if'],
      place: { kind: 'step-field', stepName: 'call', stepType: 'http' },
    },
    {
      where: 'a workflow section',
      yaml: `consts:
  token: "{{ secrets.token }}"
`,
      path: ['consts', 'token'],
      place: { kind: 'section', section: 'consts' },
    },
  ])('refuses a secret in $where', ({ yaml, path, place }) => {
    expect(findUses(yaml)).toEqual([
      expect.objectContaining({ path, place, problem: 'misplaced' }),
    ]);
  });

  it.each([
    {
      where: 'a value',
      yaml: `steps:
  - name: call
    type: http
    with:
      headers: &auth
        Authorization: "{{ secrets.token }}"
`,
    },
    {
      where: 'a key, which an alias makes a value',
      yaml: `steps:
  - name: call
    type: http
    with:
      headers:
        &derived "{{ secrets.token | upcase }}": unused
        X-Derived: *derived
`,
    },
  ])('refuses a secret under a YAML anchor on $where', ({ yaml }) => {
    expect(findUses(yaml)).toEqual([expect.objectContaining({ problem: 'anchored' })]);
  });

  it('refuses a secret that is not used as it is', () => {
    const uses = findUses(`steps:
  - name: call
    type: http
    with:
      url: "{{ secrets.token | upcase }}"
`);

    expect(uses).toEqual([expect.objectContaining({ names: ['token'], problem: 'transformed' })]);
  });

  it('reports the place before the way a secret is used', () => {
    const uses = findUses(`steps:
  - name: log
    type: console
    with:
      message: "{{ secrets.token | upcase }}"
`);

    expect(uses).toEqual([expect.objectContaining({ problem: 'misplaced' })]);
  });

  it('ignores a text that only mentions the word, even next to a text that does not parse', () => {
    const uses = findUses(`steps:
  - name: log
    type: console
    with:
      message: "{{ broken | }}"
      note: "{{ inputs.secrets.token }} see secrets.yaml"
`);

    expect(uses).toEqual([]);
  });

  it('ignores keys, which are not rendered', () => {
    const uses = findUses(`steps:
  - name: call
    type: http
    with:
      headers:
        "{{ secrets.token }}": value
`);

    expect(uses).toEqual([]);
  });

  it('reads a workflow while it is written', () => {
    const uses = findUses(`steps:
  - name: call
    type: http
    with:
      url: "{{ secrets.token }}"
  - name: next
    type:
`);

    expect(uses).toEqual([expect.objectContaining({ names: ['token'] })]);
  });
});
