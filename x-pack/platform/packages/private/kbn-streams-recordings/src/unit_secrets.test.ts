/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { RECORDINGS_DIR } from './distributor/load_recording';
import { findSealedValues, SEALED_PLACEHOLDER } from './distributor/recording';
import { loadRecordingFiles } from './recordings';
import { credentialNamesOf, dummySecretsFor } from './unit_secrets';

describe('credentialNamesOf', () => {
  it.each([
    { unit: {}, names: [] },
    { unit: { config: [{ name: 'index', value: 'logs' }] }, names: [] },
    {
      unit: {
        destinations: [
          { config: [{ name: 'api_key', value: { credential: 'key-a' } }] },
          { config: [{ name: 'api_key', value: { credential: 'key-b' } }] },
          { config: [{ name: 'api_key', value: { credential: 'key-a' } }] },
        ],
      },
      names: ['key-a', 'key-b'],
    },
  ])('finds $names', ({ unit, names }) => {
    expect(credentialNamesOf(unit)).toStrictEqual(names);
  });
});

describe('dummySecretsFor', () => {
  it('gives every credential name one value', () => {
    expect(dummySecretsFor({ value: { credential: 'key-a' } })).toStrictEqual({
      'key-a': 'replayed-test-secret',
    });
  });
});

describe('recorded units', () => {
  it.each(readdirSync(RECORDINGS_DIR))('%s holds no long key-like value', (name) => {
    const { unit } = loadRecordingFiles(name);

    expect(JSON.stringify(unit)).not.toMatch(/"[A-Za-z0-9+/=_-]{40,}"/);
  });

  it.each(readdirSync(RECORDINGS_DIR))('%s holds no sealed credential', (name) => {
    const text = readFileSync(join(RECORDINGS_DIR, name, 'distributor.json'), 'utf8');

    expect(findSealedValues(text).filter((value) => value !== SEALED_PLACEHOLDER)).toStrictEqual(
      []
    );
  });
});
