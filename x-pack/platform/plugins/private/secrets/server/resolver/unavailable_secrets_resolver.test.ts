/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SecretsUnavailableError } from '@kbn/secrets';
import { createUnavailableSecretsResolver } from './unavailable_secrets_resolver';

describe('createUnavailableSecretsResolver', () => {
  it('says why secrets cannot be read', async () => {
    const resolver = createUnavailableSecretsResolver({ reason: 'No encryption key.' });

    const attempt = resolver.resolve({ names: ['a'] });

    await expect(attempt).rejects.toThrow(SecretsUnavailableError);
    await expect(attempt).rejects.toThrow('No encryption key.');
  });
});
