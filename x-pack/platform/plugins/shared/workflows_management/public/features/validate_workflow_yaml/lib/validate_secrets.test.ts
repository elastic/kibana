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
  return validateSecrets({ yamlDocument, lineCounter, secrets: { list } });
};

describe('validateSecrets', () => {
  it('marks a broken rule as an error over the text, without warning about the name', () => {
    expect(validate(workflow({ stepType: 'console', text: '{{ secrets.token }}' }), [])).toEqual([
      expect.objectContaining({
        owner: 'secret-validation',
        ruleId: 'secretMisplaced',
        severity: 'error',
        message:
          'Secrets can only be used in the inputs of http steps. Found in step "call" (console).',
        startLineNumber: 5,
        startColumn: 13,
        endLineNumber: 5,
        endColumn: 34,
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
    ]);
  });

  it('does not warn about names while the secrets are not loaded', () => {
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
