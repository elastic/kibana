/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findReferencedSecretNames, usesSecretsAsTheyAre } from './find_referenced_secret_names';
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
});

describe('usesSecretsAsTheyAre', () => {
  it.each([
    'plain text',
    '{{ secrets.token }}',
    '{{- secrets.token -}}',
    'Bearer {{ secrets.token }} and {{ secrets.other }}',
    '${{ secrets.token }}',
    '{{ consts.value }}',
  ])('accepts %s', (template) => {
    expect(usesSecretsAsTheyAre({ a: template })).toBe(true);
  });

  it.each([
    '{{ secrets.token | upcase }}',
    '{{ secrets.token | append: "x" | size }}',
    '{{ secrets.token == "a" }}',
    '{{ secrets }}',
    '{{ secrets | json }}',
    '{{ secrets["token"] }}',
    '{% if secrets.token %}yes{% endif %}',
    '{% assign copy = secrets.token %}{{ copy }}',
    'before {{ secrets.token }} {{ secrets.token | upcase }}',
  ])('refuses %s', (template) => {
    expect(usesSecretsAsTheyAre({ a: template })).toBe(false);
  });

  it('looks at every string of the value', () => {
    expect(
      usesSecretsAsTheyAre({ a: ['{{ secrets.token }}', { b: '{{ secrets.t | upcase }}' }] })
    ).toBe(false);
  });
});
