/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { analyzeSecretsInText, findSecretExpressionsInText } from './secret_templates';

describe('analyzeSecretsInText', () => {
  it.each([
    'plain text',
    'see secrets.yaml',
    '{{ inputs.secrets.token }}',
    '{{ my_secrets.token }}',
    '{{ steps[inputs.which].output.secrets }}',
  ])('finds no secret in %s', (text) => {
    expect(analyzeSecretsInText(text)).toBeUndefined();
  });

  it.each([
    { text: '{{ secrets.token }}', names: ['token'] },
    { text: '${{ secrets.token }}', names: ['token'] },
    { text: 'Bearer {{ secrets.token }} and {{-secrets.other-}}', names: ['token', 'other'] },
    { text: '{{ secrets.token }}:{{ secrets.token }}', names: ['token'] },
    { text: '{{ inputs.user | upcase }}:{{ secrets.token }}', names: ['token'] },
    { text: '{{ steps[inputs.which].output }}:{{ secrets.token }}', names: ['token'] },
    // A quoted `{%` is not a tag.
    { text: '{{ "{%" }}{{ secrets.token }}', names: ['token'] },
  ])('finds the secrets used as they are in $text', ({ text, names }) => {
    expect(analyzeSecretsInText(text)).toEqual({ names, transformsSecrets: false });
  });

  it.each([
    { text: '{{ secrets.token | upcase }}', names: ['token'] },
    { text: '{% if secrets.token == "a" %}yes{% endif %}', names: ['token'] },
    { text: '{% capture kept %}{{ secrets.token }}{% endcapture %}{{ kept }}', names: ['token'] },
    // Liquid reads `secrets` after the `.` of a range or of a spaced path.
    { text: '{{ (0..secrets.token) | size }}', names: ['token'] },
    { text: '{% for i in (0...secrets.token) %}{{ i }}{% endfor %}', names: ['token'] },
    { text: '{{ inputs .secrets.token }}', names: ['token'] },
    // A computed name or the whole `secrets` names no secret.
    { text: '{{ secrets[inputs.name] }}', names: [] },
    { text: '{{ secrets }}', names: [] },
    // A text that does not parse names no secret.
    { text: '{{ secrets.token ', names: [] },
    // A quoted `}}`, or a whole expression in quotes, does not end the expression around it.
    { text: '{{ "}}" | append: secrets.token | upcase }}', names: ['token'] },
    { text: '{{ "}}{{ secrets.token }}" | append: secrets.token | upcase }}', names: ['token'] },
  ])('reports the secrets not used as they are in $text', ({ text, names }) => {
    expect(analyzeSecretsInText(text)).toEqual({ names, transformsSecrets: true });
  });
});

describe('findSecretExpressionsInText', () => {
  const find = (text: string) =>
    findSecretExpressionsInText(text).map(({ names, transformsSecrets, range }) => ({
      source: text.slice(range.start, range.end),
      names,
      transformsSecrets,
    }));

  it('finds each Liquid output reading secrets with its exact slice, including trim tags, filter args, and quoted braces', () => {
    const text =
      '{{- secrets.one -}} {{ inputs.secrets.x }} {{ secrets.my-key }} {{ "}}" | append: secrets.two }}';

    expect(find(text)).toEqual([
      { source: '{{- secrets.one -}}', names: ['one'], transformsSecrets: false },
      { source: '{{ secrets.my-key }}', names: ['my-key'], transformsSecrets: false },
      { source: '{{ "}}" | append: secrets.two }}', names: ['two'], transformsSecrets: true },
    ]);
    expect(find('${{ secrets.one }}')).toEqual([
      { source: '{{ secrets.one }}', names: ['one'], transformsSecrets: false },
    ]);
    expect(find('{% if inputs.id %}{{ secrets.one }}{% endif %}')).toEqual([]);
    expect(find('{{ secrets.one ')).toEqual([]);
  });
});
