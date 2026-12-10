/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  findReferencedSecretNames,
  mentionsSecrets,
  usesSecrets,
  usesSecretsAsTheyAre,
} from './find_referenced_secret_names';
import { WorkflowTemplatingEngine } from '../templating_engine';

const findNames = (template: unknown) =>
  findReferencedSecretNames({ template, templatingEngine: new WorkflowTemplatingEngine() });

describe('findReferencedSecretNames', () => {
  it('finds each name once, at any depth', () => {
    expect(
      findNames({
        url: 'https://x/{{ secrets.token }}',
        headers: [{ a: '{{ secrets.token }}', b: '{{ secrets.other_key }}' }],
      })
    ).toEqual(['token', 'other_key']);
  });

  it('finds the name written as a literal in brackets', () => {
    expect(findNames({ a: '{{ secrets["token"] }}' })).toEqual(['token']);
  });

  it('finds the name in a whole-value expression', () => {
    expect(findNames({ a: '${{ secrets.token }}' })).toEqual(['token']);
  });

  it.each(['{{ secrets }}', '{{ secrets[consts.name] }}', '{{ steps.secrets.output }}', 'plain'])(
    'finds no name in %s',
    (template) => {
      expect(findNames({ a: template })).toEqual([]);
    }
  );

  it('does not take another variable for a secret', () => {
    expect(findNames({ a: '{{ consts.secrets.token }}' })).toEqual([]);
  });

  it('searches the text when the template cannot be analyzed', () => {
    expect(findNames({ a: '{{ secrets.token | }}' })).toEqual(['token']);
  });

  it('searches only the strings that cannot be analyzed', () => {
    expect(
      findNames({
        a: '{{ steps[inputs.which].output }}',
        b: '{{ inputs.secrets.token }} see secrets.yaml',
      })
    ).toEqual([]);
  });

  it('does not take another variable for a secret in a text that cannot be analyzed', () => {
    expect(findNames({ a: '{{ broken | }} {{ inputs.secrets.a }} {{ my_secrets.b }}' })).toEqual(
      []
    );
  });

  it('ignores prose containing "secrets" alongside dynamic bracket templates', () => {
    const templatingEngine = new WorkflowTemplatingEngine();
    const template = {
      a: 'Rotating secrets for {{ inputs.users[foreach.index] }}',
      b: 'Rotating secrets.yaml for {{ inputs.users[foreach.index] }}',
    };

    expect(usesSecrets({ template, templatingEngine })).toBe(false);
    expect(findNames(template)).toEqual([]);
    expect(usesSecrets({ template: '{{ inputs.users[secrets.index] }}', templatingEngine })).toBe(
      true
    );
    expect(usesSecrets({ template: '{{ secrets[consts.name] }}', templatingEngine })).toBe(true);
  });
});

describe('a use of secrets right after a dot', () => {
  const templatingEngine = new WorkflowTemplatingEngine();

  // The templating engine reads `secrets` in each of these, after the `.` of a range or of a space.
  it.each([
    '{{ (0..secrets.token) | size }}',
    '{{ (1 ..secrets.token) | size }}',
    '{{ (0...secrets.token) | size }}',
    '{% for i in (0..secrets.token) %}{{ i }}{% endfor %}',
    '{{ inputs .secrets.token }}',
    '{{ secrets.token }} {{ (0..secrets.token) | size }}',
  ])('is found and refused in %s', (text) => {
    const template = { a: text };

    expect(mentionsSecrets(template)).toBe(true);
    expect(usesSecrets({ template, templatingEngine })).toBe(true);
    expect(usesSecretsAsTheyAre({ template, templatingEngine })).toBe(false);
  });

  it('is not taken for a property named secrets', () => {
    const template = { a: '{{ inputs.secrets.token }}' };

    expect(mentionsSecrets(template)).toBe(true);
    expect(usesSecrets({ template, templatingEngine })).toBe(false);
    expect(findNames(template)).toEqual([]);
  });
});

describe('usesSecretsAsTheyAre', () => {
  const usesAsTheyAre = (template: unknown) =>
    usesSecretsAsTheyAre({ template, templatingEngine: new WorkflowTemplatingEngine() });

  it.each([
    'plain text',
    '{{ secrets.token }}',
    '{{- secrets.token -}}',
    'Bearer {{ secrets.token }} and {{ secrets.other }}',
    '${{ secrets.token }}',
    '{{ consts.value }}',
    '{{ secrets.token }} {{ steps.secrets.output | json }}',
    '{{ consts.secrets }}',
    '{{ "no secrets here" }}',
    '{{ steps[inputs.which].output }} {{ inputs.secrets.token }}',
  ])('accepts %s', (template) => {
    expect(usesAsTheyAre({ a: template })).toBe(true);
  });

  it.each([
    '{{ secrets.token | upcase }}',
    '{{ secrets.token | append: "x" | size }}',
    '{{ secrets.token == "a" }}',
    '{{ secrets }}',
    '{{ secrets | json }}',
    '{{ secrets["token"] }}',
    '{{ secrets[consts.name] }}',
    '{% if secrets.token %}yes{% endif %}',
    '{% assign copy = secrets.token %}{{ copy }}',
    'before {{ secrets.token }} {{ secrets.token | upcase }}',
    '{% capture x %}{{ secrets.token }}{% endcapture %}{{ x | split: "" | reverse | join: "" }}',
    '{% capture x %}{{ secrets.token }}{% endcapture %}{% if x contains "a" %}yes{% endif %}',
    '{{ "}}" | append: secrets.token | split: "" | reverse | join: "" }}',
    '{{ "}}" | append: secrets.token | slice: 2, 4 }}',
    '{{ "}}{{ secrets.token }}" | append: secrets.token | upcase }}',
  ])('refuses %s', (template) => {
    expect(usesAsTheyAre({ a: template })).toBe(false);
  });

  it('accepts a tag in a string that uses no secret', () => {
    expect(usesAsTheyAre({ a: '{{ secrets.token }}', b: '{% if consts.go %}yes{% endif %}' })).toBe(
      true
    );
  });

  it('looks at every string of the value', () => {
    expect(usesAsTheyAre({ a: ['{{ secrets.token }}', { b: '{{ secrets.t | upcase }}' }] })).toBe(
      false
    );
  });
});
