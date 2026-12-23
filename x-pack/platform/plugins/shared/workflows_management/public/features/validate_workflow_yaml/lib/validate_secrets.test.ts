/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LineCounter, parseDocument } from 'yaml';
import type { SecretMetadata } from '@kbn/secrets';
import { validateSecrets } from './validate_secrets';
import { createSecretMetadataMock } from '../../../entities/secrets/model/secret_metadata.mock';

const workflow = ({ stepType, text }: { stepType: string; text: string }) => `steps:
  - name: call
    type: ${stepType}
    with:
      text: "${text}"
`;

const validate = (yaml: string, list?: SecretMetadata[]) => {
  const lineCounter = new LineCounter();
  const yamlDocument = parseDocument(yaml, { lineCounter });
  return validateSecrets({ yamlString: yaml, yamlDocument, lineCounter, secrets: { list } });
};

/** The source each result covers, with its severity: null for a valid secret. */
const getMarkedSource = (yaml: string, list?: SecretMetadata[]) => {
  const lines = yaml.split('\n');
  return validate(yaml, list).map(({ severity, startLineNumber, startColumn, endColumn }) => ({
    severity,
    source: lines[startLineNumber - 1].slice(startColumn - 1, endColumn - 1),
  }));
};

describe('validateSecrets', () => {
  it('marks a broken rule as an error over the expression, without warning about the name', () => {
    expect(validate(workflow({ stepType: 'console', text: '{{ secrets.token }}' }), [])).toEqual([
      expect.objectContaining({
        owner: 'secret-validation',
        ruleId: 'secretMisplaced',
        severity: 'error',
        message:
          'Secrets can only be used in the inputs of http steps. Found in step "call" (console).',
        startLineNumber: 5,
        startColumn: 14,
        endLineNumber: 5,
        endColumn: 33,
      }),
    ]);
  });

  it('warns about each name that matches no secret of the space', () => {
    const yaml = workflow({ stepType: 'http', text: '{{ secrets.one }}{{ secrets.two }}' });

    expect(validate(yaml, [createSecretMetadataMock('one')])).toEqual([
      expect.objectContaining({
        ruleId: 'unknownSecret',
        severity: 'warning',
        message: 'No secret named "two" exists in this space. The run fails unless it is created.',
      }),
      expect.objectContaining({ severity: null }),
    ]);
  });

  it('marks a secret that exists as valid, over its expression only', () => {
    const yaml = workflow({ stepType: 'http', text: 'Bearer {{ secrets.token }}' });

    expect(validate(yaml, [createSecretMetadataMock('token')])).toEqual([
      expect.objectContaining({
        owner: 'secret-validation',
        severity: null,
        message: null,
        hoverMessage: null,
      }),
    ]);
    expect(getMarkedSource(yaml, [createSecretMetadataMock('token')])).toEqual([
      { severity: null, source: '{{ secrets.token }}' },
    ]);
  });

  it('marks each expression of a text on its own, and leaves other variables alone', () => {
    const yaml = workflow({
      stepType: 'http',
      text: '{{ secrets.one }} {{ inputs.id }} {{ secrets.two }} {{ secrets.two }}',
    });

    expect(getMarkedSource(yaml, [createSecretMetadataMock('one')])).toEqual([
      { severity: 'warning', source: '{{ secrets.two }}' },
      { severity: 'warning', source: '{{ secrets.two }}' },
      { severity: null, source: '{{ secrets.one }}' },
    ]);
  });

  it('marks no secret as valid in a text that breaks a rule', () => {
    const list = [createSecretMetadataMock('one'), createSecretMetadataMock('two')];

    expect(
      getMarkedSource(
        workflow({ stepType: 'http', text: '{{ secrets.one }} {{ secrets.two | upcase }}' }),
        list
      )
    ).toEqual([{ severity: 'error', source: '{{ secrets.two | upcase }}' }]);
  });

  it('marks the whole text when no expression breaks the rule by itself', () => {
    const text = '{% if inputs.id %}{{ secrets.one }}{% endif %}';

    expect(
      getMarkedSource(workflow({ stepType: 'http', text }), [createSecretMetadataMock('one')])
    ).toEqual([{ severity: 'error', source: `"${text}"` }]);
  });

  it('marks trimmed outputs, hyphenated names, and filter arguments over their own expressions', () => {
    const list = [createSecretMetadataMock('one'), createSecretMetadataMock('two')];

    expect(
      getMarkedSource(
        workflow({ stepType: 'http', text: '{{- secrets.one -}} {{ secrets.my-key }}' }),
        list
      )
    ).toEqual([
      { severity: 'error', source: '{{ secrets.my-key }}' },
      { severity: null, source: '{{- secrets.one -}}' },
    ]);

    expect(
      getMarkedSource(
        workflow({
          stepType: 'http',
          text: "{{ secrets.one }} {{ secrets.two | append: 'x' }}",
        }),
        list
      )
    ).toEqual([{ severity: 'error', source: "{{ secrets.two | append: 'x' }}" }]);
  });

  it('marks a secret at its place in a block of several lines, whatever the comment on the first', () => {
    const yaml = `steps:
  - name: call
    type: http
    with:
      body: | # {{ inputs.id }}
        first line
        token={{
          secrets.token
        }}
`;

    expect(validate(yaml, [createSecretMetadataMock('token')])).toEqual([
      expect.objectContaining({
        severity: null,
        startLineNumber: 7,
        startColumn: 15,
        endLineNumber: 9,
        endColumn: 11,
      }),
    ]);
  });

  it.each([
    {
      text: String.raw`"{{ inputs.id | default: \"x\" }} {{ secrets.token | append: \"x\" }}"`,
      source: String.raw`{{ secrets.token | append: \"x\" }}`,
    },
    {
      text: `'{{ inputs.id | default: ''x'' }} {{ secrets.token | append: ''x'' }}'`,
      source: `{{ secrets.token | append: ''x'' }}`,
    },
  ])('marks only the expression in a text with escaped quotes: $text', ({ text, source }) => {
    const yaml = `steps:
  - name: call
    type: http
    with:
      text: ${text}
`;

    expect(getMarkedSource(yaml, [])).toEqual([{ severity: 'error', source }]);
  });

  it('shows the description of a valid secret on hover, as plain text', () => {
    const yaml = workflow({ stepType: 'http', text: '{{ secrets.token }}' });
    const description = 'Prod <img src=x> [key](command:run)';

    expect(validate(yaml, [createSecretMetadataMock('token', { description })])).toEqual([
      expect.objectContaining({
        hoverMessage: String.raw`Prod \<img src\=x\> \[key\]\(command\:run\)`,
      }),
    ]);
  });

  it('neither warns about a name nor marks it as valid while the secrets are not loaded', () => {
    expect(validate(workflow({ stepType: 'http', text: '{{ secrets.token }}' }))).toEqual([]);
  });

  it('gives each marker its own id', () => {
    const results = validate(
      workflow({
        stepType: 'http',
        text: '{{ secrets.Bad }}{{ secrets.Worse }}{{ secrets.one }}{{ secrets.two }}',
      }),
      []
    );

    expect(results.map(({ ruleId }) => ruleId)).toEqual([
      'invalidSecretName',
      'invalidSecretName',
      'unknownSecret',
      'unknownSecret',
    ]);
    expect(new Set(results.map(({ id }) => id)).size).toBe(results.length);
  });
});
