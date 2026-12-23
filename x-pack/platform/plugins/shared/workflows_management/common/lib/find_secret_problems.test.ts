/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseDocument } from 'yaml';
import { SECRETS_MAX_PER_RESOLVE } from '@kbn/secrets';
import { findSecretUses } from '@kbn/workflows-yaml';
import { findSecretProblems } from './find_secret_problems';

/** A workflow with one step per entry, each step sending its texts in its inputs. */
const workflow = (steps: Array<{ type: string; texts: string[] }>) =>
  [
    'steps:',
    ...steps.flatMap(({ type, texts }, index) => [
      `  - name: step_${index}`,
      `    type: ${type}`,
      '    with:',
      ...texts.map((text, textIndex) => `      text_${textIndex}: "${text}"`),
    ]),
  ].join('\n');

const findProblems = (yaml: string) => findSecretProblems(findSecretUses(parseDocument(yaml)));

const uses = (names: string[]) => names.map((name) => `{{ secrets.${name} }}`);

describe('findSecretProblems', () => {
  it('reports a use in the wrong place, saying where', () => {
    expect(findProblems(workflow([{ type: 'console', texts: uses(['token']) }]))).toEqual([
      {
        ruleId: 'secretMisplaced',
        message:
          'Secrets can only be used in the inputs of http steps. Found in step "step_0" (console).',
        use: expect.objectContaining({ path: ['steps', 0, 'with', 'text_0'] }),
      },
    ]);
  });

  it('reports a secret that is not used as it is', () => {
    expect(
      findProblems(workflow([{ type: 'http', texts: ['{{ secrets.token | upcase }}'] }]))
    ).toEqual([expect.objectContaining({ ruleId: 'secretTransformed' })]);
  });

  it('reports each name that cannot be a secret name', () => {
    expect(
      findProblems(workflow([{ type: 'http', texts: uses(['Token', 'valid_name']) }]))
    ).toEqual([
      expect.objectContaining({
        ruleId: 'invalidSecretName',
        message: expect.stringContaining('"Token" is not a valid secret name.'),
      }),
    ]);
  });

  it('reports too many secrets once, at the use that goes past the limit', () => {
    const names = Array.from({ length: SECRETS_MAX_PER_RESOLVE + 2 }, (_, i) => `name_${i}`);
    const yaml = workflow([
      { type: 'http', texts: uses(names.slice(0, SECRETS_MAX_PER_RESOLVE)) },
      { type: 'http', texts: uses(names.slice(SECRETS_MAX_PER_RESOLVE)) },
    ]);

    expect(findProblems(yaml)).toEqual([
      {
        ruleId: 'tooManySecrets',
        message: `This workflow uses ${SECRETS_MAX_PER_RESOLVE + 2} secrets. A workflow can use at most ${SECRETS_MAX_PER_RESOLVE}.`,
        use: expect.objectContaining({ path: ['steps', 1, 'with', 'text_0'] }),
        name: names[SECRETS_MAX_PER_RESOLVE],
      },
    ]);
  });

  it('counts a name used twice once', () => {
    const names = Array.from({ length: SECRETS_MAX_PER_RESOLVE }, (_, i) => `name_${i}`);

    expect(findProblems(workflow([{ type: 'http', texts: uses([...names, names[0]]) }]))).toEqual(
      []
    );
  });
});
