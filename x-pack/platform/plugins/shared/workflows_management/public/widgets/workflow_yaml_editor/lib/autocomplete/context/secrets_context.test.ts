/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SecretMetadata } from '@kbn/secrets';
import { parseLineForCompletion } from '@kbn/workflows-yaml';
import { getSecretsContextSchemaAtCursor } from './secrets_context';
import { createSecretMetadataMock } from '../../../../../entities/secrets/model/secret_metadata.mock';

const SECRETS = [
  createSecretMetadataMock('token', { description: 'Token of the example API' }),
  createSecretMetadataMock('other'),
];

const CURSOR = '|';

/** The schema at the cursor, written `|` in the YAML, as completion gets it. */
const schemaAtCursor = ({ yaml, secrets }: { yaml: string; secrets?: SecretMetadata[] }) => {
  const offset = yaml.indexOf(CURSOR);
  const yamlSource = yaml.replace(CURSOR, '');
  const lineUpToCursor = yamlSource.slice(yamlSource.lastIndexOf('\n', offset - 1) + 1, offset);
  return getSecretsContextSchemaAtCursor({
    secrets,
    lineParseResult: parseLineForCompletion(lineUpToCursor),
    yamlSource,
    offset,
  });
};

const workflow = ({ stepType, line }: { stepType: string; line: string }) => `steps:
  - name: call
    type: ${stepType}
    with:
      ${line}
`;

describe('getSecretsContextSchemaAtCursor', () => {
  it('gives the secrets, with their descriptions, in the inputs of an http step', () => {
    const schema = schemaAtCursor({
      yaml: workflow({ stepType: 'http', line: 'url: "{{ secrets.|' }),
      secrets: SECRETS,
    });

    expect(Object.keys(schema?.shape ?? {})).toEqual(['token', 'other']);
    expect(schema?.shape.token.description).toBe('Token of the example API');
  });

  it('gives the secrets in a text that does not parse yet, as when `{{` was just typed', () => {
    const schema = schemaAtCursor({
      yaml: workflow({ stepType: 'http', line: 'url: ${{ |' }),
      secrets: SECRETS,
    });

    expect(schema).toBeDefined();
  });

  it.each([
    {
      where: 'in the inputs of a step that cannot use secrets',
      yaml: workflow({ stepType: 'console', line: 'message: "{{ secrets.|' }),
      secrets: SECRETS,
    },
    {
      where: 'outside the inputs of a step',
      yaml: 'consts:\n  token: "{{ secrets.|"\n',
      secrets: SECRETS,
    },
    {
      where: 'where no variable is written',
      yaml: workflow({ stepType: 'http', line: 'url: https://|' }),
      secrets: SECRETS,
    },
    {
      where: 'while secrets are disabled or not loaded',
      yaml: workflow({ stepType: 'http', line: 'url: "{{ secrets.|' }),
      secrets: undefined,
    },
  ])('gives nothing $where', ({ yaml, secrets }) => {
    expect(schemaAtCursor({ yaml, secrets })).toBeUndefined();
  });
});
